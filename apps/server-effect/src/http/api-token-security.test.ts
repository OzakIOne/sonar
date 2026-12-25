import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect, test } from "vitest";
import { asRecordOrEmpty, asStrictRecordArray } from "./test-helpers.ts";
import {
  SERVER_TOKEN,
  TOKENS,
  createWithSession,
  createWithToken,
  requestAt,
  runSql,
  sessionOf,
  setupOwner,
  tokenPath,
  withServer,
} from "./api-token-test-helpers.ts";

describe("API token hardening", () => {
  test("revoking a parent removes three levels of children with their players and sessions", async () => {
    await withServer(async ({ baseUrl, filename }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const parent = await createWithSession({
        request,
        session: owner,
        address: "192.0.2.40",
        body: {
          name: "parent",
          scope: "full",
          expiresInDays: null,
          currentPassword: "correct horse",
        },
      });
      expect(parent.response.status).toBe(201);
      const middle = await createWithToken({
        request,
        token: parent.token,
        address: "192.0.2.41",
        body: { name: "middle", scope: "full", expiresInDays: null },
      });
      expect(middle.response.status).toBe(201);
      expect(middle.apiToken["parentId"]).toBe(parent.apiToken["id"]);
      const leaf = await createWithToken({
        request,
        token: middle.token,
        address: "192.0.2.42",
        body: { name: "leaf", scope: "full", expiresInDays: null },
      });
      expect(leaf.response.status).toBe(201);
      expect(leaf.apiToken["parentId"]).toBe(middle.apiToken["id"]);

      for (const token of [parent.token, middle.token, leaf.token]) {
        const registered = await request({
          method: "POST",
          path: "/api/v1/playback/players",
          token,
          body: { name: "player" },
          address: "192.0.2.43",
        });
        expect(registered.status).toBe(201);
      }

      const ids = [
        String(parent.apiToken["id"]),
        String(middle.apiToken["id"]),
        String(leaf.apiToken["id"]),
      ] as const;
      const state = await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const tokens = yield* sql<{ id: string }>`
            SELECT id FROM api_tokens WHERE id IN (${ids[0]}, ${ids[1]}, ${ids[2]})`;
          const sessions = yield* sql<{ id: string }>`
            SELECT id FROM sessions WHERE id IN (${ids[0]}, ${ids[1]}, ${ids[2]})`;
          const players = yield* sql<{ id: string }>`
            SELECT id FROM playback_players
            WHERE session_id IN (${ids[0]}, ${ids[1]}, ${ids[2]})`;
          return { tokens: tokens.length, sessions: sessions.length, players: players.length };
        }),
      );
      expect(state).toEqual({ tokens: 3, sessions: 3, players: 3 });

      const created = await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql<{
            subject: string;
            actorKind: string;
            actorTokenId: string | null;
            actorName: string | null;
            address: string | null;
          }>`
            SELECT subject, actor_kind AS "actorKind", actor_token_id AS "actorTokenId",
              actor_name AS "actorName", address
            FROM security_events WHERE kind = 'token_created' ORDER BY subject`;
        }),
      );
      expect(created).toEqual([
        {
          subject: "leaf",
          actorKind: "api_token",
          actorTokenId: ids[1],
          actorName: "middle",
          address: "192.0.2.42",
        },
        {
          subject: "middle",
          actorKind: "api_token",
          actorTokenId: ids[0],
          actorName: "parent",
          address: "192.0.2.41",
        },
        {
          subject: "parent",
          actorKind: "session",
          actorTokenId: null,
          actorName: null,
          address: "192.0.2.40",
        },
      ]);

      const revoked = await request({
        method: "DELETE",
        path: tokenPath(parent.apiToken["id"]),
        cookie: owner.cookie,
        csrf: owner.csrf,
        address: "192.0.2.44",
      });
      expect(revoked.status).toBe(204);
      for (const token of [parent.token, middle.token, leaf.token]) {
        const refused = await request({
          method: "GET",
          path: "/api/v1/tracks",
          token,
          address: "192.0.2.45",
        });
        expect(refused.status).toBe(401);
        expect(await refused.json()).toMatchObject({ code: "invalid_api_token" });
      }
      const after = await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const tokens = yield* sql<{ id: string }>`
            SELECT id FROM api_tokens WHERE id IN (${ids[0]}, ${ids[1]}, ${ids[2]})`;
          const sessions = yield* sql<{ id: string }>`
            SELECT id FROM sessions WHERE id IN (${ids[0]}, ${ids[1]}, ${ids[2]})`;
          const players = yield* sql<{ id: string }>`
            SELECT id FROM playback_players
            WHERE session_id IN (${ids[0]}, ${ids[1]}, ${ids[2]})`;
          const revokedEvents = yield* sql<{ subject: string }>`
            SELECT subject FROM security_events WHERE kind = 'token_revoked' ORDER BY subject`;
          return {
            tokens: tokens.length,
            sessions: sessions.length,
            players: players.length,
            revoked: revokedEvents.map((event) => event.subject),
          };
        }),
      );
      expect(after).toEqual({
        tokens: 0,
        sessions: 0,
        players: 0,
        revoked: ["leaf", "middle", "parent"],
      });
    });
  });

  test("a child expires with its parent at the latest and the server key is recorded without its fingerprint", async () => {
    await withServer(async ({ baseUrl, filename }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const parent = await createWithSession({
        request,
        session: owner,
        body: {
          name: "parent",
          scope: "full",
          expiresInDays: 30,
          currentPassword: "correct horse",
        },
      });
      expect(parent.response.status).toBe(201);
      const long = await createWithToken({
        request,
        token: parent.token,
        body: { name: "long", expiresInDays: 365 },
      });
      expect(long.apiToken["expiresAt"]).toBe(parent.apiToken["expiresAt"]);
      const forever = await createWithToken({
        request,
        token: parent.token,
        body: { name: "forever", expiresInDays: null },
      });
      expect(forever.apiToken["expiresAt"]).toBe(parent.apiToken["expiresAt"]);
      const short = await createWithToken({
        request,
        token: parent.token,
        body: { name: "short", expiresInDays: 1 },
      });
      expect(Date.parse(String(short.apiToken["expiresAt"]))).toBeLessThan(
        Date.parse(String(parent.apiToken["expiresAt"])),
      );
      const parentForever = await createWithSession({
        request,
        session: owner,
        body: {
          name: "forever-parent",
          scope: "full",
          expiresInDays: null,
          currentPassword: "correct horse",
        },
      });
      const shortOfForever = await createWithToken({
        request,
        token: parentForever.token,
        body: { name: "short-of-forever", expiresInDays: 1 },
      });
      expect(shortOfForever.apiToken["expiresAt"]).toEqual(expect.any(String));

      const fromKey = await request({
        method: "POST",
        path: TOKENS,
        token: SERVER_TOKEN,
        address: "192.0.2.50",
        body: {
          name: "from-key",
          scope: "full",
          expiresInDays: null,
          currentPassword: "wrong password is ignored",
        },
      });
      expect(fromKey.status).toBe(201);
      const fromKeyBody = asRecordOrEmpty(await fromKey.json());
      const fromKeyToken = asRecordOrEmpty(fromKeyBody["apiToken"]);
      expect(fromKeyToken).toMatchObject({
        name: "from-key",
        allowedNetworks: [],
        parentId: null,
        fromServerKey: true,
      });
      expect(Object.keys(fromKeyToken)).not.toContain("serverKeyFingerprint");
      expect(JSON.stringify(fromKeyBody)).not.toContain("server_key_fingerprint");
      const stored = await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql<{ fingerprint: string | null }>`
            SELECT server_key_fingerprint AS fingerprint FROM api_tokens
            WHERE id = ${String(fromKeyToken["id"])}`;
        }),
      );
      expect(stored[0]?.fingerprint).toEqual(expect.any(String));
    });
  });

  test("a child inherits or stays inside its parent's networks", async () => {
    await withServer(async ({ baseUrl }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const parent = await createWithSession({
        request,
        session: owner,
        body: {
          name: "parent",
          scope: "full",
          expiresInDays: 30,
          currentPassword: "correct horse",
          allowedNetworks: ["10.1.2.3/8", "10.0.0.0/8", "192.168.4.5/16"],
        },
      });
      expect(parent.response.status).toBe(201);
      expect(parent.apiToken["allowedNetworks"]).toEqual(["10.0.0.0/8", "192.168.0.0/16"]);

      const inherited = await createWithToken({
        request,
        token: parent.token,
        address: "10.1.2.3",
        body: { name: "inherited" },
      });
      expect(inherited.response.status).toBe(201);
      expect(inherited.apiToken["allowedNetworks"]).toEqual(["10.0.0.0/8", "192.168.0.0/16"]);
      const inheritedEmpty = await createWithToken({
        request,
        token: parent.token,
        address: "10.1.2.3",
        body: { name: "inherited-empty", allowedNetworks: [] },
      });
      expect(inheritedEmpty.apiToken["allowedNetworks"]).toEqual(["10.0.0.0/8", "192.168.0.0/16"]);
      const contained = await createWithToken({
        request,
        token: parent.token,
        address: "10.1.2.3",
        body: { name: "contained", allowedNetworks: ["10.20.0.0/16"] },
      });
      expect(contained.response.status).toBe(201);
      expect(contained.apiToken["allowedNetworks"]).toEqual(["10.20.0.0/16"]);
      for (const allowedNetworks of [["172.16.0.0/12"], ["10.0.0.0/8", "172.16.0.0/12"]]) {
        const outside = await createWithToken({
          request,
          token: parent.token,
          address: "10.1.2.3",
          body: { name: "outside", allowedNetworks },
        });
        expect(outside.response.status).toBe(422);
        expect(outside.body["code"]).toBe("invalid_body");
      }
      for (const allowedNetworks of [
        ["not-an-ip"],
        ["x".repeat(65)],
        Array.from({ length: 21 }, (_, index) => `10.0.${index}.0/24`),
      ]) {
        const invalid = await createWithSession({
          request,
          session: owner,
          body: { name: "invalid", allowedNetworks },
        });
        expect(invalid.response.status).toBe(422);
        expect(invalid.body["code"]).toBe("invalid_body");
      }
      const openParent = await createWithSession({
        request,
        session: owner,
        body: {
          name: "open-parent",
          scope: "full",
          expiresInDays: 30,
          currentPassword: "correct horse",
          allowedNetworks: ["203.0.113.0/24"],
        },
      });
      const restrictedChild = await createWithToken({
        request,
        token: openParent.token,
        address: "203.0.113.5",
        body: { name: "restricted-child", allowedNetworks: ["203.0.113.128/25"] },
      });
      expect(restrictedChild.response.status).toBe(201);
      const freeParent = await createWithSession({
        request,
        session: owner,
        body: {
          name: "free-parent",
          scope: "full",
          expiresInDays: 30,
          currentPassword: "correct horse",
        },
      });
      const restrictedFreeChild = await createWithToken({
        request,
        token: freeParent.token,
        body: { name: "restricted-free-child", allowedNetworks: ["203.0.113.128/25"] },
      });
      expect(restrictedFreeChild.response.status).toBe(201);
    });
  });

  test("full token creation with a session checks the password and shares the login limit", async () => {
    await withServer(async ({ baseUrl }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const missing = await createWithSession({
        request,
        session: owner,
        address: "203.0.113.77",
        body: { name: "full", scope: "full", expiresInDays: 30 },
      });
      expect(missing.response.status).toBe(422);
      expect(missing.body["code"]).toBe("invalid_body");
      const wrong = await createWithSession({
        request,
        session: owner,
        address: "203.0.113.77",
        body: {
          name: "full",
          scope: "full",
          expiresInDays: 30,
          currentPassword: "not the password",
        },
      });
      expect(wrong.response.status).toBe(401);
      expect(wrong.body["code"]).toBe("invalid_credentials");
      const right = await createWithSession({
        request,
        session: owner,
        address: "203.0.113.77",
        body: {
          name: "full",
          scope: "full",
          expiresInDays: 30,
          currentPassword: "correct horse",
        },
      });
      expect(right.response.status).toBe(201);
      const readWithWrong = await createWithSession({
        request,
        session: owner,
        address: "203.0.113.77",
        body: {
          name: "read",
          scope: "read",
          expiresInDays: 30,
          currentPassword: "not the password",
        },
      });
      expect(readWithWrong.response.status).toBe(201);
      const tokenWithWrong = await createWithToken({
        request,
        token: right.token,
        body: {
          name: "child-full",
          scope: "full",
          expiresInDays: 30,
          currentPassword: "not the password",
        },
      });
      expect(tokenWithWrong.response.status).toBe(201);
      for (let index = 0; index < 10; index += 1) {
        const failed = await createWithSession({
          request,
          session: owner,
          address: "203.0.113.77",
          body: {
            name: `guess-${index}`,
            scope: "full",
            expiresInDays: 30,
            currentPassword: `guess-${index}`,
          },
        });
        expect(failed.response.status).toBe(401);
      }
      const blocked = await createWithSession({
        request,
        session: owner,
        address: "203.0.113.77",
        body: {
          name: "blocked",
          scope: "full",
          expiresInDays: 30,
          currentPassword: "correct horse",
        },
      });
      expect(blocked.response.status).toBe(429);
      expect(blocked.body["code"]).toBe("rate_limited");
    });
  });

  test("another account cannot see or revoke a token", async () => {
    await withServer(async ({ baseUrl }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const created = await createWithSession({
        request,
        session: owner,
        body: { name: "private", scope: "read", expiresInDays: 30 },
      });
      const tokenId = String(created.apiToken["id"]);
      const memberCreated = await request({
        method: "POST",
        path: "/api/v1/users",
        cookie: owner.cookie,
        csrf: owner.csrf,
        body: { username: "lea", password: "first password" },
        address: "192.0.2.20",
      });
      expect(memberCreated.status).toBe(201);
      const login = await request({
        method: "POST",
        path: "/api/v1/auth/login",
        body: { username: "lea", password: "first password" },
        address: "192.0.2.21",
      });
      const member = await sessionOf(login);
      const listed = await request({
        method: "GET",
        path: TOKENS,
        cookie: member.cookie,
        address: "192.0.2.21",
      });
      expect(listed.status).toBe(200);
      expect(asStrictRecordArray(asRecordOrEmpty(await listed.json())["items"])).toEqual([]);
      const revoked = await request({
        method: "DELETE",
        path: tokenPath(tokenId),
        cookie: member.cookie,
        csrf: member.csrf,
        address: "192.0.2.21",
      });
      expect(revoked.status).toBe(404);
      expect(await revoked.json()).toMatchObject({ code: "api_token_not_found" });
      const stillWorks = await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: created.token,
        address: "203.0.113.60",
      });
      expect(stillWorks.status).toBe(200);
      const ownerList = await request({
        method: "GET",
        path: TOKENS,
        cookie: owner.cookie,
        address: "192.0.2.1",
      });
      const items = asStrictRecordArray(asRecordOrEmpty(await ownerList.json())["items"]);
      expect(items).toHaveLength(1);
      expect(items[0]?.["id"]).toBe(tokenId);
    });
  });
  test("an unknown bearer token next to a valid session is counted by the limiter", async () => {
    await withServer(async ({ baseUrl }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const guesses = Array.from({ length: 21 }, (_, index) => `guess-${index}`);
      const statuses: number[] = [];
      for (const guess of guesses) {
        // oxlint-disable-next-line no-await-in-loop -- the limiter counts failures in order
        const response = await request({
          method: "GET",
          path: "/api/v1/tracks",
          cookie: owner.cookie,
          token: guess,
          address: "198.51.100.40",
        });
        statuses.push(response.status);
      }
      expect(statuses.slice(0, 20)).toEqual(Array.from({ length: 20 }, () => 200));
      expect(statuses[20]).toBe(429);
    });
  });
});
