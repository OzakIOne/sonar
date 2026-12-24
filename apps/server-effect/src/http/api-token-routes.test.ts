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
import {
  asRecord,
  asStrictRecordArray,
  csrfOf,
  jsonRequest,
  readJsonObject,
  sessionCookie,
} from "./test-helpers.ts";

const TOKENS = "/api/v1/settings/api-tokens";

interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

describe("personal API tokens", () => {
  let filename: string;
  let web: ReturnType<typeof createWebHandler>;
  let owner: Session;

  const runSql = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    Effect.runPromise(Effect.provide(effect, databaseLayer({ filename })));

  const sessionOf = async (response: Response): Promise<Session> => ({
    cookie: sessionCookie(response),
    csrf: csrfOf(await readJsonObject(response)),
  });

  const login = async (username: string, password: string) =>
    sessionOf(
      await web.handler(
        jsonRequest("POST", "/api/v1/auth/login", { body: { username, password } }),
      ),
    );

  const create = (session: Session, body: unknown = {}) =>
    web.handler(
      jsonRequest("POST", TOKENS, {
        ...session,
        body: { name: "script", scope: "read", expiresInDays: 30, ...asRecord(body) },
      }),
    );

  const createToken = async (session: Session, body: unknown = {}) => {
    const created = await readJsonObject(await create(session, body));
    return { token: String(created["token"]), apiToken: asRecord(created["apiToken"]) };
  };

  const withToken = (method: string, path: string, token: string, body?: unknown) =>
    web.handler(jsonRequest(method, path, { headers: { authorization: `Bearer ${token}` }, body }));

  const addMember = async () => {
    const response = await web.handler(
      jsonRequest("POST", "/api/v1/users", {
        ...owner,
        body: { username: "lea", password: "first password" },
      }),
    );
    return String((await readJsonObject(response))["id"]);
  };

  beforeEach(async () => {
    filename = join(tmpdir(), `sonar-api-tokens-${randomUUID()}.db`);
    await runSql(runMigrations);
    web = createWebHandler({ filename, secret: "test-secret" });
    owner = await sessionOf(
      await web.handler(
        jsonRequest("POST", "/api/v1/auth/setup", {
          body: { username: "owner", password: "correct horse" },
        }),
      ),
    );
  });

  afterEach(async () => {
    await web.dispose();
    await rm(filename, { force: true });
  });

  test("shows the value once and stores only its hash", async () => {
    const response = await create(owner, { name: "  tableau  " });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const created = await readJsonObject(response);
    const token = String(created["token"]);
    expect(token).toMatch(/^sonar_pat_[\w-]{43}$/);
    expect(created["apiToken"]).toMatchObject({
      name: "tableau",
      scope: "read",
      expiresAt: expect.any(String),
      lastUsedAt: null,
    });

    expect((await withToken("GET", "/api/v1/tracks", token)).status).toBe(200);

    const listed = await web.handler(jsonRequest("GET", TOKENS, owner));
    const text = await listed.text();
    expect(text).not.toContain(token);
    expect(asStrictRecordArray(asRecord(JSON.parse(text))["items"])).toEqual([
      { ...asRecord(created["apiToken"]), lastUsedAt: expect.any(String) },
    ]);
    const stored = await runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql`SELECT * FROM api_tokens`;
      }),
    );
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  test("rejects invalid bodies, a missing CSRF header and a write token managing tokens", async () => {
    for (const body of [
      { name: "  " },
      { name: "x".repeat(81) },
      { scope: "admin" },
      { expiresInDays: 0 },
      { expiresInDays: 366 },
      { expiresInDays: 1.5 },
      { extra: true },
    ]) {
      expect({ body, status: (await create(owner, body)).status }).toEqual({ body, status: 422 });
    }
    const missingExpiry = await web.handler(
      jsonRequest("POST", TOKENS, { ...owner, body: { name: "script", scope: "read" } }),
    );
    expect(missingExpiry.status).toBe(422);
    const noCsrf = await web.handler(
      jsonRequest("POST", TOKENS, {
        cookie: owner.cookie,
        body: { name: "script", scope: "read", expiresInDays: null },
      }),
    );
    expect(noCsrf.status).toBe(403);

    const { token } = await createToken(owner, { scope: "write" });
    const escalation = await withToken("POST", TOKENS, token, {
      name: "second",
      scope: "write",
      expiresInDays: null,
    });
    expect(escalation.status).toBe(403);
    expect(await readJsonObject(escalation)).toMatchObject({ code: "insufficient_scope" });
  });

  test("an expired token stops working, one without expiry keeps working", async () => {
    const forever = await createToken(owner, { expiresInDays: null });
    expect(forever.apiToken["expiresAt"]).toBeNull();
    const limited = await createToken(owner);
    await runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE api_tokens SET expires_at = '2020-01-01T00:00:00Z'
          WHERE id = ${String(limited.apiToken["id"])}`;
      }),
    );
    const expired = await withToken("GET", "/api/v1/tracks", limited.token);
    expect(expired.status).toBe(401);
    expect(await readJsonObject(expired)).toMatchObject({ code: "invalid_api_token" });
    expect((await withToken("GET", "/api/v1/tracks", forever.token)).status).toBe(200);
  });

  test("a revoked token stops at once and nobody else can revoke it", async () => {
    await addMember();
    const member = await login("lea", "first password");
    const { token, apiToken } = await createToken(owner);
    const path = `${TOKENS}/${String(apiToken["id"])}`;

    expect((await web.handler(jsonRequest("DELETE", path, member))).status).toBe(404);
    expect((await withToken("GET", "/api/v1/tracks", token)).status).toBe(200);

    expect((await web.handler(jsonRequest("DELETE", path, owner))).status).toBe(204);
    expect((await withToken("GET", "/api/v1/tracks", token)).status).toBe(401);
    expect((await web.handler(jsonRequest("DELETE", path, owner))).status).toBe(404);
  });

  test("a member token acts for that member and never as an owner", async () => {
    await addMember();
    const member = await login("lea", "first password");
    const { token } = await createToken(member, { scope: "write" });

    const created = await withToken("POST", "/api/v1/playlists", token, {
      name: "Depuis un script",
      mode: "manual",
    });
    expect(created.status).toBe(201);
    const names = async (session: Session) => {
      const response = await web.handler(jsonRequest("GET", "/api/v1/playlists", session));
      return asStrictRecordArray((await readJsonObject(response))["items"]).map(
        (item) => item["name"],
      );
    };
    expect(await names(member)).toEqual(["Depuis un script"]);
    expect(await names(owner)).toEqual([]);

    const tag = await withToken("POST", "/api/v1/tags", token, { facet: "genre", name: "Rock" });
    expect(tag.status).toBe(403);
    expect(await readJsonObject(tag)).toMatchObject({ code: "forbidden" });
  });

  test("changing or resetting a password revokes the tokens of that account only", async () => {
    const memberId = await addMember();
    const member = await login("lea", "first password");
    const ownerToken = (await createToken(owner)).token;
    const memberToken = (await createToken(member)).token;

    const reset = await web.handler(
      jsonRequest("PATCH", `/api/v1/users/${memberId}`, {
        ...owner,
        body: { password: "second password" },
      }),
    );
    expect(reset.status).toBe(200);
    expect((await withToken("GET", "/api/v1/tracks", memberToken)).status).toBe(401);
    expect((await withToken("GET", "/api/v1/tracks", ownerToken)).status).toBe(200);

    const changed = await web.handler(
      jsonRequest("PATCH", "/api/v1/auth/me", {
        ...owner,
        body: { currentPassword: "correct horse", newPassword: "battery staple" },
      }),
    );
    expect(changed.status).toBe(200);
    expect((await withToken("GET", "/api/v1/tracks", ownerToken)).status).toBe(401);
  });

  test("a full token manages tokens and changes the password, which revokes it", async () => {
    const { token } = await createToken(owner, {
      scope: "full",
      currentPassword: "correct horse",
    });
    const second = await withToken("POST", TOKENS, token, {
      name: "second",
      scope: "read",
      expiresInDays: null,
    });
    expect(second.status).toBe(201);
    const secondToken = String((await readJsonObject(second))["token"]);

    const wrongPassword = await withToken("PATCH", "/api/v1/auth/me", token, {
      currentPassword: "not the password",
      newPassword: "battery staple",
    });
    expect(wrongPassword.status).not.toBe(200);
    const changed = await withToken("PATCH", "/api/v1/auth/me", token, {
      currentPassword: "correct horse",
      newPassword: "battery staple",
    });
    expect(changed.status).toBe(200);
    expect(await readJsonObject(changed)).toMatchObject({ csrfToken: null });

    expect((await withToken("GET", "/api/v1/tracks", token)).status).toBe(401);
    expect((await withToken("GET", "/api/v1/tracks", secondToken)).status).toBe(401);
    expect((await web.handler(jsonRequest("GET", "/api/v1/auth/me", owner))).status).toBe(401);
  });

  test("a full member token never acts as an owner", async () => {
    await addMember();
    const { token } = await createToken(await login("lea", "first password"), {
      scope: "full",
      currentPassword: "first password",
    });
    expect((await withToken("GET", "/api/v1/auth/me", token)).status).toBe(200);
    for (const [method, path] of [
      ["GET", "/api/v1/users"],
      ["GET", "/api/v1/jobs"],
      ["POST", "/api/v1/library/scan"],
      ["DELETE", "/api/v1/cache"],
    ] as const) {
      const refused = await withToken(method, path, token);
      expect({ path, status: refused.status }).toEqual({ path, status: 403 });
      expect(await readJsonObject(refused)).toMatchObject({ code: "forbidden" });
    }
  });

  test("revoking a full token closes its playback stream and its player", async () => {
    const { token, apiToken } = await createToken(owner, {
      scope: "full",
      currentPassword: "correct horse",
    });
    const registered = await withToken("POST", "/api/v1/playback/players", token, {
      name: "Robot",
    });
    expect(registered.status).toBe(201);
    const proof = String((await readJsonObject(registered))["proof"]);
    const players = (headers: Record<string, string>) =>
      web.handler(
        jsonRequest("GET", "/api/v1/playback/events", {
          headers: { "x-sonar-playback-player": proof, ...headers },
        }),
      );
    expect((await players({ cookie: owner.cookie })).status).toBe(403);
    const stream = await players({ authorization: `Bearer ${token}` });
    expect(stream.status).toBe(200);

    const path = `${TOKENS}/${String(apiToken["id"])}`;
    expect((await web.handler(jsonRequest("DELETE", path, owner))).status).toBe(204);
    expect(await stream.text()).toContain(": connected");
    expect((await players({ authorization: `Bearer ${token}` })).status).toBe(401);
    const left = await runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql`SELECT id FROM playback_players`;
      }),
    );
    expect(left).toEqual([]);
  });

  test("an account stops at 50 tokens", async () => {
    await runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 49)
          INSERT INTO api_tokens (id, user_id, name, token_hash, scope, created_at)
          SELECT 'token-' || n, (SELECT id FROM users), 'script', 'hash-' || n, 'read',
            '2026-01-01T00:00:00Z' FROM numbers`;
      }),
    );
    expect((await create(owner)).status).toBe(201);
    const refused = await create(owner);
    expect(refused.status).toBe(409);
    expect(await readJsonObject(refused)).toMatchObject({ code: "api_token_limit" });
  });
});
