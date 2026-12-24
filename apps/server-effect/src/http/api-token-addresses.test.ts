import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { asRecordOrEmpty, jsonRequest } from "./test-helpers.ts";
import {
  TOKENS,
  createWithSession,
  requestAt,
  runSql,
  sessionOf,
  setupOwner,
  withServer,
} from "./api-token-test-helpers.ts";

describe("API token addresses", () => {
  test("tracks addresses, alerts on a new one at once and leaves the common case untouched", async () => {
    await withServer(async ({ baseUrl, filename }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const created = await createWithSession({
        request,
        session: owner,
        body: { name: "tracker", scope: "read", expiresInDays: 30 },
      });
      expect(created.response.status).toBe(201);
      const tokenId = String(created.apiToken["id"]);
      const first = await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: created.token,
        address: "203.0.113.10",
      });
      expect(first.status).toBe(200);
      const snapshot = () =>
        runSql(
          filename,
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const token = yield* sql<{
              lastUsedAt: string | null;
              lastUsedAddress: string | null;
            }>`
              SELECT last_used_at AS "lastUsedAt", last_used_address AS "lastUsedAddress"
              FROM api_tokens WHERE id = ${tokenId}`;
            const addresses = yield* sql<{ address: string; lastSeenAt: string }>`
              SELECT address, last_seen_at AS "lastSeenAt" FROM api_token_addresses
              WHERE token_id = ${tokenId} ORDER BY address`;
            const events = yield* sql<{
              kind: string;
              actorKind: string;
              actorTokenId: string | null;
              actorName: string | null;
              address: string | null;
              subject: string | null;
            }>`
              SELECT kind, actor_kind AS "actorKind", actor_token_id AS "actorTokenId",
                actor_name AS "actorName", address, subject
              FROM security_events
              WHERE actor_token_id = ${tokenId} AND kind = 'token_new_address'
              ORDER BY created_at, address`;
            return {
              lastUsedAt: token[0]?.lastUsedAt ?? null,
              lastUsedAddress: token[0]?.lastUsedAddress ?? null,
              addresses,
              newAddressEvents: events,
            };
          }),
        );
      const afterFirst = await snapshot();
      expect(afterFirst.lastUsedAt).toEqual(expect.any(String));
      expect(afterFirst.lastUsedAddress).toBe("203.0.113.10");
      expect(afterFirst.addresses.map((row) => row.address)).toEqual(["203.0.113.10"]);
      expect(afterFirst.newAddressEvents).toEqual([]);

      const oldAt = new Date(Date.now() - 5000).toISOString().replace(/\.\d{3}Z$/, "Z");
      await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`UPDATE api_tokens SET last_used_at = ${oldAt} WHERE id = ${tokenId}`;
          yield* sql`UPDATE api_token_addresses SET last_seen_at = '2026-01-01T00:00:00Z'
            WHERE token_id = ${tokenId}`;
        }),
      );
      const known = await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: created.token,
        address: "203.0.113.10",
      });
      expect(known.status).toBe(200);
      const afterKnown = await snapshot();
      expect(afterKnown.lastUsedAt).toBe(oldAt);
      expect(afterKnown.addresses).toEqual([
        { address: "203.0.113.10", lastSeenAt: "2026-01-01T00:00:00Z" },
      ]);

      const changed = await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: created.token,
        address: "203.0.113.20",
      });
      expect(changed.status).toBe(200);
      const afterChange = await snapshot();
      expect(afterChange.lastUsedAt).toBe(oldAt);
      expect(afterChange.lastUsedAddress).toBe("203.0.113.20");
      expect(afterChange.addresses.map((row) => row.address)).toEqual([
        "203.0.113.10",
        "203.0.113.20",
      ]);
      expect(afterChange.newAddressEvents).toEqual([
        {
          kind: "token_new_address",
          actorKind: "api_token",
          actorTokenId: tokenId,
          actorName: "tracker",
          address: "203.0.113.20",
          subject: "tracker",
        },
      ]);
      await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: created.token,
        address: "203.0.113.20",
      });
      expect((await snapshot()).newAddressEvents).toHaveLength(1);

      await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: created.token,
        address: "2001:db8:1:2:aaaa::1",
      });
      const afterIpv6 = await snapshot();
      expect(afterIpv6.newAddressEvents).toHaveLength(2);
      await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: created.token,
        address: "2001:db8:1:2:bbbb::9",
      });
      const afterSamePrefix = await snapshot();
      expect(afterSamePrefix.newAddressEvents).toHaveLength(2);
      expect(afterSamePrefix.lastUsedAddress).toBe("2001:db8:1:2:bbbb::9");
    });
  });

  test("two parallel requests from the same new address write one event", async () => {
    await withServer(async ({ baseUrl, filename }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const created = await createWithSession({
        request,
        session: owner,
        body: { name: "parallel", scope: "read", expiresInDays: 30 },
      });
      const tokenId = String(created.apiToken["id"]);
      const first = await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: created.token,
        address: "203.0.113.100",
      });
      expect(first.status).toBe(200);
      const responses = await Promise.all([
        request({
          method: "GET",
          path: "/api/v1/tracks",
          token: created.token,
          address: "203.0.113.101",
        }),
        request({
          method: "GET",
          path: "/api/v1/tracks",
          token: created.token,
          address: "203.0.113.101",
        }),
      ]);
      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      const result = await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const events = yield* sql<{ total: number }>`
            SELECT COUNT(*) AS total FROM security_events
            WHERE actor_token_id = ${tokenId} AND kind = 'token_new_address'`;
          const addresses = yield* sql<{ total: number }>`
            SELECT COUNT(*) AS total FROM api_token_addresses WHERE token_id = ${tokenId}`;
          return { events: events[0]?.total ?? 0, addresses: addresses[0]?.total ?? 0 };
        }),
      );
      expect(result).toEqual({ events: 1, addresses: 2 });
    });
  });

  test("refuses an address outside the token networks without touching last use", async () => {
    await withServer(async ({ baseUrl, filename }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const created = await createWithSession({
        request,
        session: owner,
        body: {
          name: "restricted",
          scope: "read",
          expiresInDays: 30,
          allowedNetworks: ["10.0.0.0/8"],
        },
      });
      expect(created.response.status).toBe(201);
      const tokenId = String(created.apiToken["id"]);

      const unknown = await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: "sonar_pat_unknown",
        address: "203.0.113.5",
      });
      expect(unknown.status).toBe(401);
      expect(await unknown.json()).toMatchObject({ code: "invalid_api_token" });
      const wrongScope = await request({
        method: "POST",
        path: "/api/v1/playlists",
        token: created.token,
        address: "203.0.113.5",
        body: { name: "Refused", mode: "manual" },
      });
      expect(wrongScope.status).toBe(403);
      expect(await wrongScope.json()).toMatchObject({ code: "address_not_allowed" });
      for (let index = 0; index < 2; index += 1) {
        const refused = await request({
          method: "GET",
          path: "/api/v1/tracks",
          token: created.token,
          address: "203.0.113.5",
        });
        expect(refused.status).toBe(403);
        expect(await refused.json()).toMatchObject({ code: "address_not_allowed" });
      }
      const refusedState = await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const token = yield* sql<{
            lastUsedAt: string | null;
            lastUsedAddress: string | null;
          }>`
            SELECT last_used_at AS "lastUsedAt", last_used_address AS "lastUsedAddress"
            FROM api_tokens WHERE id = ${tokenId}`;
          const addresses = yield* sql<{ address: string }>`
            SELECT address FROM api_token_addresses WHERE token_id = ${tokenId}`;
          const events = yield* sql<{
            kind: string;
            actorKind: string;
            actorTokenId: string | null;
            actorName: string | null;
            address: string | null;
            subject: string | null;
          }>`
            SELECT kind, actor_kind AS "actorKind", actor_token_id AS "actorTokenId",
              actor_name AS "actorName", address, subject
            FROM security_events
            WHERE actor_token_id = ${tokenId} AND kind = 'token_refused_address'`;
          return { token: token[0] ?? null, addresses, events };
        }),
      );
      expect(refusedState.token).toEqual({ lastUsedAt: null, lastUsedAddress: null });
      expect(refusedState.addresses).toEqual([]);
      expect(refusedState.events).toEqual([
        {
          kind: "token_refused_address",
          actorKind: "api_token",
          actorTokenId: tokenId,
          actorName: "restricted",
          address: "203.0.113.5",
          subject: "restricted",
        },
      ]);

      const scopeRefusedFirst = await request({
        method: "POST",
        path: "/api/v1/playlists",
        token: created.token,
        address: "10.2.3.4",
        body: { name: "Refused", mode: "manual" },
      });
      expect(scopeRefusedFirst.status).toBe(403);
      expect(await scopeRefusedFirst.json()).toMatchObject({ code: "insufficient_scope" });
      const afterScopeRefusal = await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const token = yield* sql<{
            lastUsedAt: string | null;
            lastUsedAddress: string | null;
          }>`
            SELECT last_used_at AS "lastUsedAt", last_used_address AS "lastUsedAddress"
            FROM api_tokens WHERE id = ${tokenId}`;
          const addresses = yield* sql<{ address: string }>`
            SELECT address FROM api_token_addresses WHERE token_id = ${tokenId}`;
          const events = yield* sql<{ total: number }>`
            SELECT COUNT(*) AS total FROM security_events
            WHERE actor_token_id = ${tokenId} AND kind = 'token_new_address'`;
          return {
            token: token[0] ?? null,
            addresses,
            newAddressEvents: events[0]?.total ?? 0,
          };
        }),
      );
      expect(afterScopeRefusal).toEqual({
        token: { lastUsedAt: expect.any(String), lastUsedAddress: "10.2.3.4" },
        addresses: [{ address: "10.2.3.4" }],
        newAddressEvents: 0,
      });
      const allowed = await request({
        method: "GET",
        path: "/api/v1/tracks",
        token: created.token,
        address: "10.1.2.3",
      });
      expect(allowed.status).toBe(200);
      const scopeRefused = await request({
        method: "POST",
        path: "/api/v1/playlists",
        token: created.token,
        address: "10.1.2.3",
        body: { name: "Refused", mode: "manual" },
      });
      expect(scopeRefused.status).toBe(403);
      expect(await scopeRefused.json()).toMatchObject({ code: "insufficient_scope" });
    });
  });

  test("an unknown address is refused outside token networks", async () => {
    const filename = join(tmpdir(), `sonar-token-unknown-${randomUUID()}.db`);
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    const web = createWebHandler({ filename, secret: "test-secret" });
    try {
      const setup = await web.handler(
        jsonRequest("POST", "/api/v1/auth/setup", {
          body: { username: "owner", password: "correct horse" },
        }),
      );
      const owner = await sessionOf(setup);
      const created = await web.handler(
        jsonRequest("POST", TOKENS, {
          cookie: owner.cookie,
          csrf: owner.csrf,
          body: {
            name: "restricted",
            scope: "read",
            expiresInDays: 30,
            allowedNetworks: ["10.0.0.0/8"],
          },
        }),
      );
      const token = String(asRecordOrEmpty(await created.json())["token"]);
      const refused = await web.handler(
        jsonRequest("GET", "/api/v1/tracks", {
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({ code: "address_not_allowed" });
      const events = await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql<{ kind: string; address: string | null }>`
            SELECT kind, address FROM security_events WHERE kind = 'token_refused_address'`;
        }),
      );
      expect(events).toEqual([{ kind: "token_refused_address", address: null }]);
    } finally {
      await web.dispose();
      await rm(filename, { force: true });
    }
  });

  test("caps address events at 20 per token per 24 hours", async () => {
    await withServer(async ({ baseUrl, filename }) => {
      const request = requestAt(baseUrl);
      const owner = await setupOwner(request);
      const created = await createWithSession({
        request,
        session: owner,
        body: { name: "cap", scope: "read", expiresInDays: 30 },
      });
      const tokenId = String(created.apiToken["id"]);
      for (let index = 1; index <= 25; index += 1) {
        const response = await request({
          method: "GET",
          path: "/api/v1/tracks",
          token: created.token,
          address: `203.0.113.${index}`,
        });
        expect(response.status).toBe(200);
      }
      const result = await runSql(
        filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const events = yield* sql<{ total: number }>`
            SELECT COUNT(*) AS total FROM security_events
            WHERE actor_token_id = ${tokenId} AND kind = 'token_new_address'`;
          const addresses = yield* sql<{ total: number }>`
            SELECT COUNT(*) AS total FROM api_token_addresses WHERE token_id = ${tokenId}`;
          return { events: events[0]?.total ?? 0, addresses: addresses[0]?.total ?? 0 };
        }),
      );
      expect(result).toEqual({ events: 20, addresses: 25 });
    });
  });
});
