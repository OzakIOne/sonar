import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { hashPassword } from "../auth/password.ts";

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
}

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-auth-${randomUUID()}.db`);
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({ filename, secret: "test-secret" });
  return { handle: web.handler, dispose: web.dispose, filename };
};

const readJsonObject = async (response: Response): Promise<Record<string, unknown>> => {
  const parsed: unknown = await response.json();
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("expected a JSON object");
  }
  return Object.fromEntries(Object.entries(parsed));
};

const jsonRequest = (
  method: string,
  path: string,
  options: { body?: unknown; cookie?: string; csrf?: string } = {},
): Request => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.csrf !== undefined) headers["x-sonar-csrf"] = options.csrf;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://localhost${path}`, init);
};

const sessionCookie = (response: Response): string => {
  const cookies = response.headers.getSetCookie();
  const session = cookies.find((cookie) => cookie.startsWith("sonar_session="));
  if (session === undefined) throw new Error("missing sonar_session cookie");
  return session.split(";")[0] ?? "";
};

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

const asRecordArray = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.map(asRecord) : [];

const csrfOf = (body: Record<string, unknown>): string => {
  const value = body["csrfToken"];
  if (typeof value !== "string") throw new Error("missing csrfToken");
  return value;
};

describe("auth", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    await rm(app.filename, { force: true });
    await rm(`${app.filename}-wal`, { force: true });
    await rm(`${app.filename}-shm`, { force: true });
  });

  test("reports setup required before the first owner", async () => {
    const response = await app.handle(jsonRequest("GET", "/api/v1/auth/status"));
    expect(response.status).toBe(200);
    expect(await readJsonObject(response)).toMatchObject({
      setupRequired: true,
      authenticated: false,
      user: null,
    });
  });

  test("creates the owner once and opens a session", async () => {
    const response = await app.handle(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: { username: "owner", password: "correct horse" },
      }),
    );
    expect(response.status).toBe(201);
    const body = await readJsonObject(response);
    expect(body["user"]).toMatchObject({
      username: "owner",
      role: "owner",
      displayName: "owner",
    });
    expect(body["csrfToken"]).toEqual(expect.any(String));
    const cookie = sessionCookie(response);

    const status = await app.handle(jsonRequest("GET", "/api/v1/auth/status", { cookie }));
    expect(await readJsonObject(status)).toMatchObject({
      setupRequired: false,
      authenticated: true,
    });

    const again = await app.handle(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: { username: "other", password: "another password" },
      }),
    );
    expect(again.status).toBe(409);
    expect(await readJsonObject(again)).toMatchObject({ code: "already_setup" });
  });

  test("rejects a bad password and accepts the right one", async () => {
    await app.handle(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: { username: "owner", password: "correct horse" },
      }),
    );

    const wrong = await app.handle(
      jsonRequest("POST", "/api/v1/auth/login", {
        body: { username: "owner", password: "wrong" },
      }),
    );
    expect(wrong.status).toBe(401);
    expect(await readJsonObject(wrong)).toMatchObject({ code: "invalid_credentials" });

    const right = await app.handle(
      jsonRequest("POST", "/api/v1/auth/login", {
        body: { username: "owner", password: "correct horse" },
      }),
    );
    expect(right.status).toBe(200);
    expect((await readJsonObject(right))["user"]).toMatchObject({ username: "owner" });
  });

  test("lists users for the owner", async () => {
    const setup = await app.handle(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: { username: "owner", password: "correct horse" },
      }),
    );
    const cookie = sessionCookie(setup);
    const response = await app.handle(jsonRequest("GET", "/api/v1/users", { cookie }));
    expect(response.status).toBe(200);
    const body = await readJsonObject(response);
    expect(body["total"]).toBe(1);
    const items = asRecordArray(body["items"]);
    expect(items[0]).toMatchObject({ username: "owner", role: "owner" });
    expect(asRecord(items[0]?.["scrobbling"])["listenbrainzConnected"]).toBe(false);
  });

  test("denies owner-only mutations to a member", async () => {
    const setup = await app.handle(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: { username: "owner", password: "correct horse" },
      }),
    );
    expect(setup.status).toBe(201);

    const hash = await Effect.runPromise(hashPassword("member-password"));
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
            VALUES ('00000000-0000-7000-8000-00000000aaaa', 'member', 'member', ${hash}, 'member', '2026-01-01T00:00:00Z')`;
        }),
        databaseLayer({ filename: app.filename }),
      ),
    );

    const login = await app.handle(
      jsonRequest("POST", "/api/v1/auth/login", {
        body: { username: "member", password: "member-password" },
      }),
    );
    expect(login.status).toBe(200);
    const cookie = sessionCookie(login);
    const csrf = csrfOf(await readJsonObject(login));

    const refused = await app.handle(
      jsonRequest("POST", "/api/v1/tags", {
        cookie,
        csrf,
        body: { facet: "custom", slug: "member-tag", name: "Member" },
      }),
    );
    expect(refused.status).toBe(403);
    expect(await readJsonObject(refused)).toMatchObject({ code: "forbidden" });

    const scan = await app.handle(
      jsonRequest("POST", "/api/v1/library/scan?wait=true", { cookie, csrf }),
    );
    expect(scan.status).toBe(403);

    const readable = await app.handle(jsonRequest("GET", "/api/v1/tags", { cookie }));
    expect(readable.status).toBe(200);
  });

  test("requires the session cookie for me", async () => {
    const response = await app.handle(jsonRequest("GET", "/api/v1/auth/me"));
    expect(response.status).toBe(401);
    expect(await readJsonObject(response)).toMatchObject({ code: "unauthenticated" });
  });

  test("enforces CSRF on logout and revokes the session", async () => {
    const setup = await app.handle(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: { username: "owner", password: "correct horse" },
      }),
    );
    const cookie = sessionCookie(setup);
    const csrfToken = csrfOf(await readJsonObject(setup));

    const denied = await app.handle(jsonRequest("POST", "/api/v1/auth/logout", { cookie }));
    expect(denied.status).toBe(403);
    expect(await readJsonObject(denied)).toMatchObject({ code: "csrf_missing" });

    const logout = await app.handle(
      jsonRequest("POST", "/api/v1/auth/logout", { cookie, csrf: csrfToken }),
    );
    expect(logout.status).toBe(204);

    const me = await app.handle(jsonRequest("GET", "/api/v1/auth/me", { cookie }));
    expect(me.status).toBe(401);
  });

  test("updates the profile only with a valid CSRF token", async () => {
    const setup = await app.handle(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: { username: "owner", password: "correct horse" },
      }),
    );
    const cookie = sessionCookie(setup);
    const csrfToken = csrfOf(await readJsonObject(setup));

    const denied = await app.handle(
      jsonRequest("PATCH", "/api/v1/auth/me", {
        cookie,
        body: { displayName: "Clément" },
      }),
    );
    expect(denied.status).toBe(403);

    const updated = await app.handle(
      jsonRequest("PATCH", "/api/v1/auth/me", {
        cookie,
        csrf: csrfToken,
        body: { displayName: "Clément" },
      }),
    );
    expect(updated.status).toBe(200);
    expect((await readJsonObject(updated))["user"]).toMatchObject({ displayName: "Clément" });
  });
});
