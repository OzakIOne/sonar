import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApiTokenScope } from "@sonar/contract/domain";
import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect, test } from "vitest";
import { resolveServerKeyAccess } from "../auth/server-key.ts";
import { serverKeyFingerprint } from "../auth/tokens.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { readServerKeyAccessSetting } from "../repositories/server-settings.ts";
import { createWebHandler } from "./app.ts";
import {
  asRecordOrEmpty,
  csrfOf,
  jsonRequest,
  readJsonObject,
  sessionCookie,
} from "./test-helpers.ts";

const SERVER_TOKEN = "server-key-routes-token-0123456789abcdef";
const SERVER_KEY = "/api/v1/settings/server-key";
const SECRET = "test-secret";

interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

interface Fixture {
  readonly web: ReturnType<typeof createWebHandler>;
  readonly filename: string;
  readonly dispose: () => Promise<void>;
}

interface FixtureInput {
  readonly apiToken?: string;
  readonly apiTokenScope?: ApiTokenScope;
  readonly seed?: (filename: string) => Promise<void>;
}

const runSql = <A, E>(filename: string, effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.runPromise(Effect.provide(effect, databaseLayer({ filename })));

const createFixture = async (input: FixtureInput): Promise<Fixture> => {
  const directory = await mkdtemp(join(tmpdir(), "sonar-server-key-"));
  await Promise.all(
    ["library", "inbox", "cache"].map((name) => mkdir(join(directory, name), { recursive: true })),
  );
  const filename = join(directory, "sonar.db");
  await runSql(filename, runMigrations);
  if (input.seed !== undefined) await input.seed(filename);
  const web = createWebHandler({
    filename,
    secret: SECRET,
    config: {
      apiToken: input.apiToken ?? "",
      apiTokenScope: input.apiTokenScope ?? "full",
      libraryDir: join(directory, "library"),
      inboxDir: join(directory, "inbox"),
      cacheDir: join(directory, "cache"),
    },
  });
  return {
    web,
    filename,
    dispose: async () => {
      await web.dispose();
      await rm(directory, { recursive: true, force: true });
    },
  };
};

const withFixture = async <A>(
  input: FixtureInput,
  body: (fixture: Fixture) => Promise<A>,
): Promise<A> => {
  const fixture = await createFixture(input);
  try {
    return await body(fixture);
  } finally {
    await fixture.dispose();
  }
};

const setupOwner = async (fixture: Fixture): Promise<Session & { readonly userId: string }> => {
  const response = await fixture.web.handler(
    jsonRequest("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  expect(response.status).toBe(201);
  const body = asRecordOrEmpty(await response.json());
  const user = asRecordOrEmpty(body["user"]);
  return {
    cookie: sessionCookie(response),
    csrf: csrfOf(body),
    userId: String(user["id"]),
  };
};

const getServerKey = (fixture: Fixture, session: Session) =>
  fixture.web.handler(jsonRequest("GET", SERVER_KEY, session));

const putServerKey = (fixture: Fixture, session: Session, body: unknown) =>
  fixture.web.handler(jsonRequest("PUT", SERVER_KEY, { ...session, body }));

const withBearer = (
  fixture: Fixture,
  input: { readonly token: string; readonly path?: string; readonly cookie?: string },
) =>
  fixture.web.handler(
    jsonRequest("GET", input.path ?? "/api/v1/tracks", {
      headers: { authorization: `Bearer ${input.token}` },
      ...(input.cookie === undefined ? {} : { cookie: input.cookie }),
    }),
  );

const insertTokens = (filename: string, userId: string) =>
  runSql(
    filename,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-01-01T00:00:00Z";
      yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
        VALUES (${userId}, 'owner', 'Owner', 'hash', 'owner', ${now})`;
      const current = serverKeyFingerprint({ secret: SECRET, apiToken: SERVER_TOKEN });
      yield* sql`
        INSERT INTO api_tokens
          (id, user_id, name, token_hash, scope, created_at, parent_id, server_key_fingerprint)
        VALUES
          ('stale-root', ${userId}, 'stale-root', 'hash-stale-root', 'full', ${now}, NULL, 'other-key'),
          ('stale-child', ${userId}, 'stale-child', 'hash-stale-child', 'read', ${now}, 'stale-root', NULL),
          ('stale-grandchild', ${userId}, 'stale-grandchild', 'hash-stale-grandchild', 'read', ${now}, 'stale-child', NULL),
          ('kept-root', ${userId}, 'kept-root', 'hash-kept-root', 'read', ${now}, NULL, ${current})`;
    }),
  );

describe("server key settings", () => {
  test("returns the ceiling and the effective access without ever returning the key", () =>
    withFixture(
      {
        apiToken: SERVER_TOKEN,
        apiTokenScope: "read",
        seed: (filename) =>
          runSql(
            filename,
            Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              yield* sql`INSERT INTO server_settings (key, value, updated_at)
                VALUES ('server-key-access', 'full', '2026-01-01T00:00:00Z')`;
            }),
          ),
      },
      async (fixture) => {
        const owner = await setupOwner(fixture);
        const response = await getServerKey(fixture, owner);
        expect(response.status).toBe(200);
        expect(await response.text()).not.toContain(SERVER_TOKEN);
        const body = await (await getServerKey(fixture, owner)).json();
        expect(body).toEqual({ configured: true, access: "read", maxAccess: "read" });
      },
    ));

  test("rejects invalid values and values above maxAccess", () =>
    withFixture({ apiToken: SERVER_TOKEN, apiTokenScope: "write" }, async (fixture) => {
      const owner = await setupOwner(fixture);
      for (const body of [{ access: "admin" }, { access: "write", extra: true }, {}]) {
        const response = await putServerKey(fixture, owner, body);
        expect(response.status).toBe(422);
        expect(await readJsonObject(response)).toMatchObject({ code: "invalid_body" });
      }
      const above = await putServerKey(fixture, owner, { access: "full" });
      expect(above.status).toBe(422);
      expect(await readJsonObject(above)).toMatchObject({ code: "invalid_body" });
      const badJson = await fixture.web.handler(
        jsonRequest("PUT", SERVER_KEY, { ...owner, body: undefined }),
      );
      expect(badJson.status).toBe(400);
      expect(await readJsonObject(badJson)).toMatchObject({ code: "invalid_body" });
    }));

  test("keeps an access chosen at the ceiling when the ceiling rises later", () =>
    withFixture({ apiToken: SERVER_TOKEN, apiTokenScope: "read" }, async (fixture) => {
      const owner = await setupOwner(fixture);
      const saved = await putServerKey(fixture, owner, { access: "read" });
      expect(saved.status).toBe(200);
      const stored = await runSql(fixture.filename, readServerKeyAccessSetting());
      expect(
        resolveServerKeyAccess({
          config: { apiToken: SERVER_TOKEN, apiTokenScope: "full" },
          stored: Option.getOrUndefined(stored),
        }),
      ).toBe("read");
      const changes = await runSql(
        fixture.filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql`SELECT id FROM security_events WHERE kind = 'server_key_changed'`;
        }),
      );
      expect(changes).toEqual([]);
    }));

  test("returns 409 without a configured key", () =>
    withFixture({ apiToken: "" }, async (fixture) => {
      const owner = await setupOwner(fixture);
      const read = await getServerKey(fixture, owner);
      expect(await read.json()).toEqual({ configured: false, access: "off", maxAccess: "off" });
      for (const access of ["off", "read", "full"]) {
        const response = await putServerKey(fixture, owner, { access });
        expect(response.status).toBe(409);
        expect(await readJsonObject(response)).toMatchObject({
          code: "server_key_not_configured",
        });
      }
    }));

  test("refuses a member session", () =>
    withFixture({ apiToken: SERVER_TOKEN }, async (fixture) => {
      const owner = await setupOwner(fixture);
      const created = await fixture.web.handler(
        jsonRequest("POST", "/api/v1/users", {
          ...owner,
          body: { username: "lea", password: "first password" },
        }),
      );
      expect(created.status).toBe(201);
      const login = await fixture.web.handler(
        jsonRequest("POST", "/api/v1/auth/login", {
          body: { username: "lea", password: "first password" },
        }),
      );
      const member = {
        cookie: sessionCookie(login),
        csrf: csrfOf(asRecordOrEmpty(await login.json())),
      };
      const read = await getServerKey(fixture, member);
      expect(read.status).toBe(403);
      expect(await readJsonObject(read)).toMatchObject({ code: "forbidden" });
      const write = await putServerKey(fixture, member, { access: "off" });
      expect(write.status).toBe(403);
    }));

  test("off applies to the next request, even beside a session cookie, and before setup", () =>
    withFixture({ apiToken: SERVER_TOKEN }, async (fixture) => {
      const owner = await setupOwner(fixture);
      expect(
        (await withBearer(fixture, { token: SERVER_TOKEN, path: "/api/v1/auth/me" })).status,
      ).toBe(200);
      const off = await putServerKey(fixture, owner, { access: "off" });
      expect(off.status).toBe(200);
      expect(await readJsonObject(off)).toEqual({
        configured: true,
        access: "off",
        maxAccess: "full",
      });

      const disabled = await withBearer(fixture, {
        token: SERVER_TOKEN,
        path: "/api/v1/auth/me",
      });
      expect(disabled.status).toBe(401);
      expect(await readJsonObject(disabled)).toMatchObject({ code: "invalid_api_token" });

      const besideSession = await withBearer(fixture, {
        token: SERVER_TOKEN,
        path: "/api/v1/auth/me",
        cookie: owner.cookie,
      });
      expect(besideSession.status).toBe(401);
      expect(await readJsonObject(besideSession)).toMatchObject({ code: "invalid_api_token" });

      const sessionOnly = await fixture.web.handler(
        jsonRequest("GET", "/api/v1/auth/me", { cookie: owner.cookie }),
      );
      expect(sessionOnly.status).toBe(200);

      const full = await putServerKey(fixture, owner, { access: "full" });
      expect(full.status).toBe(200);
      expect((await withBearer(fixture, { token: SERVER_TOKEN })).status).toBe(200);
    }));

  test("off before setup refuses the server key with invalid_api_token", () =>
    withFixture(
      {
        apiToken: SERVER_TOKEN,
        seed: (filename) =>
          runSql(
            filename,
            Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              const now = "2026-01-01T00:00:00Z";
              yield* sql`INSERT INTO server_settings (key, value, updated_at)
                VALUES ('server-key-access', 'off', ${now})`;
              yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
                VALUES ('owner-before', 'owner', 'Owner', 'hash', 'owner', ${now})`;
              yield* sql`INSERT INTO api_tokens
                (id, user_id, name, token_hash, scope, created_at, server_key_fingerprint)
                VALUES ('before-off', 'owner-before', 'before-off', 'hash-before-off', 'full',
                  ${now}, ${serverKeyFingerprint({ secret: SECRET, apiToken: SERVER_TOKEN })})`;
            }),
          ),
      },
      async (fixture) => {
        await fixture.web.ready();
        const tokens = await runSql(
          fixture.filename,
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            return yield* sql<{ id: string }>`SELECT id FROM api_tokens`;
          }),
        );
        expect(tokens).toEqual([]);
        const me = await withBearer(fixture, {
          token: SERVER_TOKEN,
          path: "/api/v1/auth/me",
        });
        expect(me.status).toBe(401);
        expect(await readJsonObject(me)).toMatchObject({ code: "invalid_api_token" });

        const scan = await fixture.web.handler(
          jsonRequest("POST", "/api/v1/library/scan", {
            headers: { authorization: `Bearer ${SERVER_TOKEN}` },
            body: {},
          }),
        );
        expect(scan.status).toBe(401);
        expect(await readJsonObject(scan)).toMatchObject({ code: "invalid_api_token" });
      },
    ));
});

describe("server key scope and reconciliation", () => {
  test("too low a scope returns insufficient_scope and changes apply on the next request", () =>
    withFixture({ apiToken: SERVER_TOKEN }, async (fixture) => {
      const owner = await setupOwner(fixture);
      const lowered = await putServerKey(fixture, owner, { access: "read" });
      expect(lowered.status).toBe(200);
      expect(await readJsonObject(lowered)).toMatchObject({ access: "read", maxAccess: "full" });

      expect((await withBearer(fixture, { token: SERVER_TOKEN })).status).toBe(200);
      const fullOnly = await withBearer(fixture, {
        token: SERVER_TOKEN,
        path: "/api/v1/auth/me",
      });
      expect(fullOnly.status).toBe(403);
      expect(await readJsonObject(fullOnly)).toMatchObject({
        code: "insufficient_scope",
        detail: "API token with the full scope required",
      });

      const write = await putServerKey(fixture, owner, { access: "write" });
      expect(write.status).toBe(200);
      const playlists = await fixture.web.handler(
        jsonRequest("POST", "/api/v1/playlists", {
          headers: { authorization: `Bearer ${SERVER_TOKEN}` },
          body: { name: "Depuis la clé", mode: "manual" },
        }),
      );
      expect(playlists.status).toBe(201);
    }));

  test("reconciles stale key tokens at startup with the server_key actor", () =>
    withFixture(
      { apiToken: SERVER_TOKEN, seed: (filename) => insertTokens(filename, "owner-startup") },
      async (fixture) => {
        await fixture.web.ready();
        const tokens = await runSql(
          fixture.filename,
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            return yield* sql<{ id: string }>`SELECT id FROM api_tokens ORDER BY id`;
          }),
        );
        expect(tokens.map((token) => token.id)).toEqual(["kept-root"]);
        const events = await runSql(
          fixture.filename,
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            return yield* sql<{
              kind: string;
              actor_kind: string;
              actor_token_id: string | null;
              actor_name: string | null;
              address: string | null;
              subject: string | null;
            }>`SELECT kind, actor_kind, actor_token_id, actor_name, address, subject
              FROM security_events ORDER BY subject`;
          }),
        );
        expect(events).toEqual([
          {
            kind: "token_revoked",
            actor_kind: "server_key",
            actor_token_id: null,
            actor_name: null,
            address: null,
            subject: "stale-child",
          },
          {
            kind: "token_revoked",
            actor_kind: "server_key",
            actor_token_id: null,
            actor_name: null,
            address: null,
            subject: "stale-grandchild",
          },
          {
            kind: "token_revoked",
            actor_kind: "server_key",
            actor_token_id: null,
            actor_name: null,
            address: null,
            subject: "stale-root",
          },
        ]);
      },
    ));

  test("reconciles all linked tokens at startup when the key is empty", () =>
    withFixture(
      {
        apiToken: "",
        seed: (filename) =>
          runSql(
            filename,
            Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              const now = "2026-01-01T00:00:00Z";
              yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
                VALUES ('owner-empty', 'owner', 'Owner', 'hash', 'owner', ${now})`;
              yield* sql`INSERT INTO api_tokens
                (id, user_id, name, token_hash, scope, created_at, server_key_fingerprint)
                VALUES ('empty-key', 'owner-empty', 'empty-key', 'hash-empty-key', 'read',
                  ${now}, 'some-fingerprint')`;
            }),
          ),
      },
      async (fixture) => {
        await fixture.web.ready();
        const tokens = await runSql(
          fixture.filename,
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            return yield* sql<{ id: string }>`SELECT id FROM api_tokens`;
          }),
        );
        expect(tokens).toEqual([]);
      },
    ));

  test("revokes over-scope and stale families with a grandchild on change, with one event", () =>
    withFixture({ apiToken: SERVER_TOKEN }, async (fixture) => {
      const owner = await setupOwner(fixture);
      const current = serverKeyFingerprint({ secret: SECRET, apiToken: SERVER_TOKEN });
      await runSql(
        fixture.filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const now = "2026-01-01T00:00:00Z";
          yield* sql`INSERT INTO api_tokens
            (id, user_id, name, token_hash, scope, created_at, parent_id, server_key_fingerprint)
          VALUES
            ('over-root', ${owner.userId}, 'over-root', 'hash-over-root', 'full', ${now}, NULL, ${current}),
            ('over-child', ${owner.userId}, 'over-child', 'hash-over-child', 'read', ${now}, 'over-root', NULL),
            ('over-grandchild', ${owner.userId}, 'over-grandchild', 'hash-over-grandchild', 'read', ${now}, 'over-child', NULL),
            ('stale-root', ${owner.userId}, 'stale-root', 'hash-stale-root', 'read', ${now}, NULL, 'other-key'),
            ('keep-read', ${owner.userId}, 'keep-read', 'hash-keep-read', 'read', ${now}, NULL, ${current})`;
        }),
      );
      const put = await putServerKey(fixture, owner, { access: "read" });
      expect(put.status).toBe(200);
      expect(await readJsonObject(put)).toEqual({
        configured: true,
        access: "read",
        maxAccess: "full",
      });
      const tokens = await runSql(
        fixture.filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql<{ id: string }>`SELECT id FROM api_tokens ORDER BY id`;
        }),
      );
      expect(tokens.map((token) => token.id)).toEqual(["keep-read"]);
      const events = await runSql(
        fixture.filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql<{
            kind: string;
            actor_kind: string;
            subject: string | null;
          }>`SELECT kind, actor_kind, subject FROM security_events
            ORDER BY kind, subject`;
        }),
      );
      expect(events).toEqual([
        { kind: "server_key_changed", actor_kind: "session", subject: "read" },
        { kind: "token_revoked", actor_kind: "session", subject: "over-child" },
        { kind: "token_revoked", actor_kind: "session", subject: "over-grandchild" },
        { kind: "token_revoked", actor_kind: "session", subject: "over-root" },
        { kind: "token_revoked", actor_kind: "session", subject: "stale-root" },
      ]);

      const again = await putServerKey(fixture, owner, { access: "read" });
      expect(again.status).toBe(200);
      const changedCount = await runSql(
        fixture.filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const rows = yield* sql<{ total: number }>`
            SELECT COUNT(*) AS total FROM security_events WHERE kind = 'server_key_changed'`;
          return rows[0]?.total ?? 0;
        }),
      );
      expect(changedCount).toBe(1);
    }));

  test("stops a playback stream opened with the server key when the key is lowered", () =>
    withFixture({ apiToken: SERVER_TOKEN }, async (fixture) => {
      const owner = await setupOwner(fixture);
      const registered = await fixture.web.handler(
        jsonRequest("POST", "/api/v1/playback/players", {
          headers: { authorization: `Bearer ${SERVER_TOKEN}` },
          body: { name: "Robot" },
        }),
      );
      expect(registered.status).toBe(201);
      const proof = String((await readJsonObject(registered))["proof"]);
      const stream = await fixture.web.handler(
        jsonRequest("GET", "/api/v1/playback/events", {
          headers: {
            authorization: `Bearer ${SERVER_TOKEN}`,
            "x-sonar-playback-player": proof,
          },
        }),
      );
      expect(stream.status).toBe(200);
      const lowered = await putServerKey(fixture, owner, { access: "off" });
      expect(lowered.status).toBe(200);
      expect(await stream.text()).toContain(": connected");
    }));
});
