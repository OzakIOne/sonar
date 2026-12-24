import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { parse } from "yaml";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { asRecordOrEmpty, csrfOf, jsonRequest, sessionCookie } from "./test-helpers.ts";

const METHODS = ["get", "post", "put", "patch", "delete"] as const;
const serverToken = "access-server-token-0123456789abcdef";
const unknownId = "00000000-0000-7000-8000-000000000999";

const Security = Schema.Array(Schema.Record(Schema.String, Schema.Array(Schema.String)));
const Operation = Schema.Struct({
  operationId: Schema.String,
  security: Schema.optional(Security),
});
const Contract = Schema.Struct({
  security: Security,
  paths: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
});

const contract = Schema.decodeUnknownSync(Contract)(
  parse(
    readFileSync(
      new URL("../../../../docs/spec/contract/openapi.yaml", import.meta.url).pathname,
      "utf8",
    ),
  ),
);

const operations = Object.entries(contract.paths).flatMap(([template, item]) =>
  METHODS.filter((method) => method in item).map((method) => {
    const operation = Schema.decodeUnknownSync(Operation)(item[method]);
    const security = operation.security ?? contract.security;
    return {
      name: `${method.toUpperCase()} ${template}`,
      method: method.toUpperCase(),
      path: template
        .replace("{targetType}", "track")
        .replace("{kind}", "album")
        .replaceAll(/\{[^}]+\}/g, unknownId),
      scope: security.flatMap((entry) => entry["personalToken"] ?? [])[0],
      acceptsServerToken: security.some((entry) => "serverToken" in entry),
      public: security.length === 0,
    };
  }),
);

describe("personal API tokens against the contract", () => {
  const base = join(tmpdir(), `sonar-api-token-access-${randomUUID()}`);
  const filename = join(base, "sonar.db");
  let web: ReturnType<typeof createWebHandler>;
  let cookie = "";
  let readToken = "";
  let writeToken = "";
  let fullToken = "";

  const createToken = async (input: { readonly csrf: string; readonly scope: string }) => {
    const response = await web.handler(
      jsonRequest("POST", "/api/v1/settings/api-tokens", {
        cookie,
        csrf: input.csrf,
        body: {
          name: input.scope,
          scope: input.scope,
          expiresInDays: 1,
          ...(input.scope === "full" ? { currentPassword: "correct horse" } : {}),
        },
      }),
    );
    return String(asRecordOrEmpty(await response.json())["token"]);
  };

  const outcome = async (input: {
    readonly method: string;
    readonly path: string;
    readonly token: string;
    readonly cookie?: string;
  }) => {
    const response = await web.handler(
      jsonRequest(input.method, input.path, {
        headers: { authorization: `Bearer ${input.token}` },
        ...(input.cookie === undefined ? {} : { cookie: input.cookie }),
      }),
    );
    const text = await response.text();
    const isJson = response.headers.get("content-type")?.includes("json") === true;
    return {
      status: response.status,
      code: isJson ? asRecordOrEmpty(JSON.parse(text))["code"] : undefined,
    };
  };

  beforeAll(async () => {
    await Promise.all(
      ["library", "inbox", "cache"].map((name) => mkdir(join(base, name), { recursive: true })),
    );
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    web = createWebHandler({
      filename,
      secret: "test-secret",
      config: {
        apiToken: serverToken,
        libraryDir: join(base, "library"),
        inboxDir: join(base, "inbox"),
        cacheDir: join(base, "cache"),
      },
    });
    const setup = await web.handler(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: { username: "owner", password: "correct horse" },
      }),
    );
    cookie = sessionCookie(setup);
    const csrf = csrfOf(asRecordOrEmpty(await setup.json()));
    readToken = await createToken({ csrf, scope: "read" });
    writeToken = await createToken({ csrf, scope: "write" });
    fullToken = await createToken({ csrf, scope: "full" });
  });

  afterAll(async () => {
    await web.dispose();
    await rm(base, { recursive: true, force: true });
  });

  test("the contract opens every operation to a token except public, federation and logout ones", () => {
    const scopes = new Map(operations.map((operation) => [operation.name, operation.scope]));
    expect(scopes.get("GET /api/v1/tracks")).toBe("read");
    expect(scopes.get("POST /api/v1/playlists")).toBe("write");
    expect(scopes.get("POST /api/v1/settings/api-tokens")).toBe("full");
    expect(scopes.get("GET /api/v1/users")).toBe("full");
    expect(closed.map((operation) => operation.name)).toEqual([
      "POST /api/v1/auth/logout",
      "GET /api/v1/federation/catalog",
      "GET /api/v1/federation/stream/{trackId}",
      "GET /api/v1/federation/covers/{coverId}",
      "POST /api/v1/settings/security-alerts/seen",
    ]);
    expect(opened.filter((operation) => !operation.acceptsServerToken)).toEqual([]);
  });

  const opened = operations.filter((operation) => operation.scope !== undefined);
  const closed = operations.filter(
    (operation) => operation.scope === undefined && !operation.public,
  );
  const writes = opened.filter((operation) => operation.scope === "write");
  const fulls = opened.filter((operation) => operation.scope === "full");
  const reads = opened.filter((operation) => operation.scope === "read");

  test.each(opened)("$name refuses an unknown token, even beside a session", async (operation) => {
    const refused = { status: 401, code: "invalid_api_token" };
    expect(await outcome({ ...operation, token: "sonar_pat_unknown" })).toEqual(refused);
    expect(await outcome({ ...operation, token: "sonar_pat_unknown", cookie })).toEqual(refused);
  });

  test.each(reads)("$name accepts a read token", async (operation) => {
    const { status } = await outcome({ ...operation, token: readToken });
    expect([401, 403, 500]).not.toContain(status);
  });

  test.each(writes)("$name needs the write scope and no CSRF header", async (operation) => {
    expect(await outcome({ ...operation, token: readToken })).toEqual({
      status: 403,
      code: "insufficient_scope",
    });
    const { status } = await outcome({ ...operation, token: writeToken });
    expect([401, 403, 500]).not.toContain(status);
  });

  test.each(fulls)("$name needs the full scope and no CSRF header", async (operation) => {
    const lowScope = { status: 403, code: "insufficient_scope" };
    expect(await outcome({ ...operation, token: readToken })).toEqual(lowScope);
    expect(await outcome({ ...operation, token: writeToken })).toEqual(lowScope);
    const { status, code } = await outcome({ ...operation, token: fullToken });
    expect([401, 500]).not.toContain(status);
    expect([undefined, "playback_player_forbidden"]).toContain(status === 403 ? code : undefined);
  });

  test.each(closed)("$name ignores personal tokens", async (operation) => {
    const { status, code } = await outcome({ ...operation, token: fullToken });
    expect(status).toBe(401);
    expect(code).not.toBe("invalid_api_token");
  });

  test.each(operations.filter((operation) => operation.acceptsServerToken))(
    "$name accepts the server token",
    async (operation) => {
      const { status, code } = await outcome({ ...operation, token: serverToken });
      expect([401, 500]).not.toContain(status);
      expect([undefined, "playback_player_forbidden"]).toContain(status === 403 ? code : undefined);
    },
  );

  test.each(operations.filter((operation) => !operation.acceptsServerToken && !operation.public))(
    "$name refuses the server token",
    async (operation) => {
      const { status } = await outcome({ ...operation, token: serverToken });
      expect(status).toBe(401);
    },
  );
});
