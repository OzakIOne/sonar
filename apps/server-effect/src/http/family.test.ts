import { createHash, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import {
  asStrictRecordArray,
  csrfOf,
  jsonRequest as request,
  readJsonObject,
  sessionCookie,
} from "./test-helpers.ts";

interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly owner: Session;
  readonly ownerId: string;
}

const artistId = "00000000-0000-7000-8000-000000000010";
const albumId = "00000000-0000-7000-8000-000000000020";
const trackId = "00000000-0000-7000-8000-000000000100";
const otherTrackId = "00000000-0000-7000-8000-000000000101";
const at = "2026-01-01T00:00:00Z";
const apiToken = "family-api-token-0123456789abcdef";

const runSql = <A, E>(filename: string, effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.runPromise(Effect.provide(effect, databaseLayer({ filename })));

const sessionOf = async (response: Response): Promise<Session> => ({
  cookie: sessionCookie(response),
  csrf: csrfOf(await readJsonObject(response)),
});

const idOf = async (response: Response): Promise<string> =>
  String((await readJsonObject(response))["id"]);

const subsonicPingStatus = async (
  handle: (request: Request) => Promise<Response>,
  query: string,
): Promise<unknown> => {
  const response = await handle(new Request(`http://localhost/rest/ping.view?f=json&${query}`));
  const envelope = (await readJsonObject(response))["subsonic-response"];
  return typeof envelope === "object" && envelope !== null && "status" in envelope
    ? envelope.status
    : undefined;
};

const decodeSubsonicPing = Schema.decodeUnknownSync(
  Schema.Struct({
    "subsonic-response": Schema.Struct({
      status: Schema.String,
      error: Schema.optional(Schema.Struct({ code: Schema.Number })),
    }),
  }),
);

const subsonicPingError = async (
  handle: (request: Request) => Promise<Response>,
  query: string,
): Promise<"ok" | number | undefined> => {
  const response = await handle(new Request(`http://localhost/rest/ping.view?f=json&${query}`));
  const envelope = decodeSubsonicPing(await response.json())["subsonic-response"];
  return envelope.status === "ok" ? "ok" : envelope.error?.code;
};

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-family-${randomUUID()}.db`);
  await runSql(filename, runMigrations);
  const web = createWebHandler({ filename, secret: "test-secret", config: { apiToken } });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const body = await readJsonObject(setup.clone());
  const user = body["user"];
  const ownerId = typeof user === "object" && user !== null && "id" in user ? String(user.id) : "";
  return {
    handle: web.handler,
    dispose: web.dispose,
    filename,
    owner: await sessionOf(setup),
    ownerId,
  };
};

const userColumns = [
  { table: "sessions", column: "user_id" },
  { table: "user_settings", column: "user_id" },
  { table: "scrobble_connections", column: "user_id" },
  { table: "playlist_folders", column: "owner_id" },
  { table: "playlists", column: "owner_id" },
  { table: "playlist_items", column: "added_by" },
  { table: "saved_views", column: "owner_id" },
  { table: "acquisition_requests", column: "requested_by" },
  { table: "track_favorites", column: "user_id" },
  { table: "plays", column: "user_id" },
  { table: "imports", column: "user_id" },
  { table: "share_links", column: "created_by" },
  { table: "playback_players", column: "user_id" },
  { table: "playback_offers", column: "user_id" },
  { table: "social_rooms", column: "host_id" },
  { table: "social_room_invitations", column: "recipient_id" },
  { table: "social_room_edit_keys", column: "user_id" },
  { table: "taste_blends", column: "inviter_id" },
  { table: "taste_blends", column: "recipient_id" },
  { table: "taste_blend_consents", column: "user_id" },
  { table: "subsonic_credentials", column: "user_id" },
  { table: "api_tokens", column: "user_id" },
  { table: "security_events", column: "user_id" },
  { table: "album_stars", column: "user_id" },
  { table: "artist_stars", column: "user_id" },
  { table: "track_ratings", column: "user_id" },
  { table: "album_ratings", column: "user_id" },
  { table: "artist_ratings", column: "user_id" },
  { table: "play_queues", column: "user_id" },
  { table: "bookmarks", column: "user_id" },
  { table: "artist_follows", column: "user_id" },
];

const seedPrivateRows = (input: { readonly userId: string; readonly label: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = (suffix: string) => `${input.label}-${suffix}`;
    yield* sql`INSERT INTO user_settings (user_id, scrobble_listenbrainz, listenbrainz_token_enc, updated_at)
      VALUES (${input.userId}, 1, ${"enc"}, ${at})`;
    yield* sql`INSERT INTO scrobble_connections (user_id, service, credentials_enc, created_at)
      VALUES (${input.userId}, 'scrobblers/koito', 'enc', ${at})`;
    yield* sql`INSERT INTO playlist_folders (id, owner_id, name, position, created_at, updated_at)
      VALUES (${id("folder")}, ${input.userId}, ${id("folder")}, 0, ${at}, ${at})`;
    yield* sql`INSERT INTO playlists (id, owner_id, name, created_at, updated_at, folder_id)
      VALUES (${id("playlist")}, ${input.userId}, ${id("playlist")}, ${at}, ${at}, ${id("folder")})`;
    yield* sql`INSERT INTO playlist_items (playlist_id, track_id, position, added_by, added_at)
      VALUES (${id("playlist")}, ${trackId}, 0, ${input.userId}, ${at})`;
    yield* sql`INSERT INTO saved_views (id, owner_id, name, query, created_at, updated_at)
      VALUES (${id("view")}, ${input.userId}, 'view', 'special:favorite', ${at}, ${at})`;
    yield* sql`INSERT INTO acquisition_requests (id, requested_by, provider, provider_id, status, created_at, updated_at)
      VALUES (${id("acquisition")}, ${input.userId}, 'local', ${id("provider")}, 'done', ${at}, ${at})`;
    yield* sql`INSERT INTO track_favorites (user_id, track_id, created_at)
      VALUES (${input.userId}, ${trackId}, ${at})`;
    yield* sql`INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source, created_at)
      VALUES (${id("play")}, ${input.userId}, ${trackId}, ${at}, 1000, 'web', ${at})`;
    yield* sql`INSERT INTO scrobble_outbox (play_id, service) VALUES (${id("play")}, 'listenbrainz')`;
    yield* sql`INSERT INTO imports (id, user_id, source, status, created_at, updated_at)
      VALUES (${id("import")}, ${input.userId}, 'ytmusic', 'succeeded', ${at}, ${at})`;
    yield* sql`INSERT INTO share_links (id, token, created_by, target_type, target_id, created_at)
      VALUES (${id("share")}, ${id("token")}, ${input.userId}, 'track', ${trackId}, ${at})`;
    yield* sql`INSERT INTO playback_players (id, user_id, name, proof_hash, created_at)
      VALUES (${id("player")}, ${input.userId}, 'player', ${id("proof")}, ${at})`;
    yield* sql`INSERT INTO playback_offers (id, user_id, source_player_id, source_name, state, expires_at, created_at, updated_at)
      VALUES (${id("offer")}, ${input.userId}, ${id("player")}, 'player', 'offered', ${at}, ${at}, ${at})`;
    yield* sql`INSERT INTO social_rooms (id, host_id, created_at)
      VALUES (${id("room")}, ${input.userId}, ${at})`;
    yield* sql`INSERT INTO social_room_invitations (id, room_id, recipient_id, expires_at, created_at)
      VALUES (${id("invitation")}, ${id("room")}, ${input.userId}, ${at}, ${at})`;
    yield* sql`INSERT INTO social_room_edit_keys (room_id, user_id, idempotency_key, request_hash, response_status, created_at)
      VALUES (${id("room")}, ${input.userId}, ${id("key")}, 'hash', 204, ${at})`;
    yield* sql`INSERT INTO taste_blends (id, inviter_id, recipient_id, expires_at, created_at)
      VALUES (${id("blend")}, ${input.userId}, ${input.userId}, ${at}, ${at})`;
    yield* sql`INSERT INTO taste_blend_consents (blend_id, user_id, granted_at)
      VALUES (${id("blend")}, ${input.userId}, ${at})`;
    yield* sql`INSERT INTO subsonic_credentials (user_id, password_enc, api_key_hash, created_at)
      VALUES (${input.userId}, 'enc', ${id("api-key")}, ${at})`;
    yield* sql`INSERT INTO api_tokens (id, user_id, name, token_hash, scope, created_at)
      VALUES (${id("api-token")}, ${input.userId}, 'script', ${id("api-token-hash")}, 'read', ${at})`;
    yield* sql`INSERT INTO security_events (id, user_id, kind, actor_kind, created_at)
      VALUES (${id("security-event")}, ${input.userId}, 'token_created', 'session', ${at})`;
    yield* sql`INSERT INTO album_stars (user_id, album_id, created_at)
      VALUES (${input.userId}, ${albumId}, ${at})`;
    yield* sql`INSERT INTO artist_stars (user_id, artist_id, created_at)
      VALUES (${input.userId}, ${artistId}, ${at})`;
    yield* sql`INSERT INTO artist_follows (user_id, artist_id, created_at)
      VALUES (${input.userId}, ${artistId}, ${at})`;
    yield* sql`INSERT INTO track_ratings (user_id, track_id, rating, updated_at)
      VALUES (${input.userId}, ${trackId}, 4, ${at})`;
    yield* sql`INSERT INTO album_ratings (user_id, album_id, rating, updated_at)
      VALUES (${input.userId}, ${albumId}, 5, ${at})`;
    yield* sql`INSERT INTO artist_ratings (user_id, artist_id, rating, updated_at)
      VALUES (${input.userId}, ${artistId}, 3, ${at})`;
    yield* sql`INSERT INTO play_queues (user_id, current_index, position_ms, changed_at, changed_by)
      VALUES (${input.userId}, 0, 1200, ${at}, 'test')`;
    yield* sql`INSERT INTO play_queue_entries (user_id, position, track_id)
      VALUES (${input.userId}, 0, ${trackId})`;
    yield* sql`INSERT INTO bookmarks (user_id, track_id, position_ms, comment, created_at, updated_at)
      VALUES (${input.userId}, ${trackId}, 500, 'note', ${at}, ${at})`;
  });

const countRows = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const counts: Record<string, number> = {};
    for (const entry of userColumns) {
      const rows = yield* sql<{ total: number }>`
        SELECT COUNT(*) AS total FROM ${sql(entry.table)} WHERE ${sql(entry.column)} = ${userId}`;
      counts[`${entry.table}.${entry.column}`] = rows[0]?.total ?? 0;
    }
    const outbox = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM scrobble_outbox o JOIN plays p ON p.id = o.play_id
      WHERE p.user_id = ${userId}`;
    counts["scrobble_outbox"] = outbox[0]?.total ?? 0;
    const items = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id
      WHERE p.owner_id = ${userId}`;
    counts["owned_playlist_items"] = items[0]?.total ?? 0;
    const queueEntries = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM play_queue_entries WHERE user_id = ${userId}`;
    counts["play_queue_entries"] = queueEntries[0]?.total ?? 0;
    return counts;
  });

describe("family accounts", () => {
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

  const createMember = (body: unknown, session: Partial<Session> = app.owner) =>
    app.handle(request("POST", "/api/v1/users", { ...session, body }));

  const login = (username: string, password: string) =>
    app.handle(request("POST", "/api/v1/auth/login", { body: { username, password } }));

  test("the owner creates a member with the setup rules", async () => {
    const created = await createMember({ username: "lea", password: "first password" });
    expect(created.status).toBe(201);
    expect(await readJsonObject(created)).toMatchObject({
      username: "lea",
      displayName: "lea",
      role: "member",
      lastSeenAt: null,
      scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
    });

    const duplicate = await createMember({ username: "LEA", password: "other password" });
    expect(duplicate.status).toBe(409);
    expect(await readJsonObject(duplicate)).toMatchObject({ code: "username_taken" });
    const ownerName = await createMember({ username: "Owner", password: "other password" });
    expect(ownerName.status).toBe(409);
    const racing = await Promise.all(
      ["Zoe", "zoe", "ZOE"].map((username) => createMember({ username, password: "password" })),
    );
    expect(
      racing.map((response) => response.status).toSorted((left, right) => left - right),
    ).toEqual([201, 409, 409]);

    for (const body of [
      { username: "", password: "password" },
      { username: "x".repeat(65), password: "password" },
      { username: " tom", password: "password" },
      { username: "tom\t", password: "password" },
      { username: "tom", password: "" },
      { username: "tom", password: "x".repeat(257) },
      { username: "tom", password: "password", displayName: "" },
      { username: "tom", password: "password", role: "owner" },
      { username: "tom" },
    ]) {
      const invalid = await createMember(body);
      expect({ body, status: invalid.status }).toEqual({ body, status: 422 });
    }

    const unreadable = await app.handle(
      new Request("http://localhost/api/v1/users", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: app.owner.cookie,
          "x-sonar-csrf": app.owner.csrf,
        },
        body: "{",
      }),
    );
    expect(unreadable.status).toBe(400);

    const withoutCsrf = await createMember(
      { username: "tom", password: "password" },
      { cookie: app.owner.cookie },
    );
    expect(withoutCsrf.status).toBe(403);
    expect(await readJsonObject(withoutCsrf)).toMatchObject({ code: "csrf_missing" });
    const anonymous = await createMember({ username: "tom", password: "password" }, {});
    expect(anonymous.status).toBe(401);

    const memberLogin = await login("lea", "first password");
    expect(memberLogin.status).toBe(200);
    expect(await readJsonObject(memberLogin.clone())).toMatchObject({ user: { role: "member" } });
    const member = await sessionOf(memberLogin);
    const byMember = await createMember({ username: "tom", password: "password" }, member);
    expect(byMember.status).toBe(403);
    expect(await readJsonObject(byMember)).toMatchObject({ code: "forbidden" });

    const listed = await app.handle(request("GET", "/api/v1/users", { cookie: app.owner.cookie }));
    const items = asStrictRecordArray((await readJsonObject(listed))["items"]);
    expect(items.map((item) => [item["username"], item["role"]])).toEqual([
      ["owner", "owner"],
      ["lea", "member"],
      [expect.stringMatching(/^zoe$/i), "member"],
    ]);
    expect(items[1]?.["lastSeenAt"]).toEqual(expect.any(String));
  });

  test("renaming keeps sessions and a password reset revokes only the member", async () => {
    const memberId = await idOf(
      await createMember({ username: "lea", password: "first password", displayName: "Léa" }),
    );
    const member = await sessionOf(await login("lea", "first password"));
    const path = `/api/v1/users/${memberId}`;

    const renamed = await app.handle(
      request("PATCH", path, { ...app.owner, body: { displayName: "Léa M." } }),
    );
    expect(renamed.status).toBe(200);
    expect(await readJsonObject(renamed)).toMatchObject({ id: memberId, displayName: "Léa M." });
    const stillSignedIn = await app.handle(
      request("GET", "/api/v1/auth/me", { cookie: member.cookie }),
    );
    expect(stillSignedIn.status).toBe(200);

    for (const body of [{}, { displayName: "" }, { password: "" }, { username: "other" }]) {
      const invalid = await app.handle(request("PATCH", path, { ...app.owner, body }));
      expect({ body, status: invalid.status }).toEqual({ body, status: 422 });
    }

    const byMember = await app.handle(
      request("PATCH", path, { ...member, body: { password: "hijack" } }),
    );
    expect(byMember.status).toBe(403);

    const rotated = await app.handle(request("PUT", "/api/v1/settings/subsonic", member));
    expect(rotated.status).toBe(200);
    const subsonicPassword = String((await readJsonObject(rotated))["password"]);
    expect(await subsonicPingStatus(app.handle, `apiKey=${subsonicPassword}`)).toBe("ok");
    expect(await subsonicPingStatus(app.handle, `u=lea&p=${subsonicPassword}`)).toBe("ok");

    const reset = await app.handle(
      request("PATCH", path, { ...app.owner, body: { password: "second password" } }),
    );
    expect(reset.status).toBe(200);
    const revoked = await app.handle(request("GET", "/api/v1/auth/me", { cookie: member.cookie }));
    expect(revoked.status).toBe(401);
    expect((await login("lea", "first password")).status).toBe(401);
    expect(await subsonicPingStatus(app.handle, `apiKey=${subsonicPassword}`)).toBe("failed");
    expect(await subsonicPingStatus(app.handle, `u=lea&p=${subsonicPassword}`)).toBe("failed");
    const relogged = await sessionOf(await login("lea", "second password"));
    const settings = await app.handle(
      request("GET", "/api/v1/settings/subsonic", { cookie: relogged.cookie }),
    );
    expect(await readJsonObject(settings)).toMatchObject({ configured: false });
    const owner = await app.handle(request("GET", "/api/v1/auth/me", { cookie: app.owner.cookie }));
    expect(owner.status).toBe(200);

    const ownerTarget = await app.handle(
      request("PATCH", `/api/v1/users/${app.ownerId}`, {
        ...app.owner,
        body: { password: "taken over" },
      }),
    );
    expect(ownerTarget.status).toBe(409);
    expect(await readJsonObject(ownerTarget)).toMatchObject({ code: "owner_protected" });
    expect((await login("owner", "correct horse")).status).toBe(200);

    const unknown = await app.handle(
      request("PATCH", "/api/v1/users/00000000-0000-7000-8000-000000000999", {
        ...app.owner,
        body: { displayName: "Ghost" },
      }),
    );
    expect(unknown.status).toBe(404);
    expect(await readJsonObject(unknown)).toMatchObject({ code: "user_not_found" });
  });

  test("account management needs the owner session with its CSRF token, or the server token", async () => {
    const memberId = await idOf(
      await createMember({ username: "lea", password: "first password" }),
    );
    const bearer = { authorization: `Bearer ${apiToken}` };
    const attempts = [
      { method: "POST", path: "/api/v1/users", body: { username: "tom", password: "password" } },
      { method: "PATCH", path: `/api/v1/users/${memberId}`, body: { displayName: "Hijack" } },
      { method: "DELETE", path: `/api/v1/users/${memberId}`, body: undefined },
    ];
    for (const attempt of attempts) {
      const outcome = async (options: Parameters<typeof request>[2]) => {
        const response = await app.handle(request(attempt.method, attempt.path, options));
        const body = await readJsonObject(response);
        return { ...attempt, status: response.status, code: body["code"] };
      };
      expect(await outcome({ body: attempt.body })).toEqual({
        ...attempt,
        status: 401,
        code: "unauthenticated",
      });
      expect(await outcome({ body: attempt.body, cookie: app.owner.cookie })).toEqual({
        ...attempt,
        status: 403,
        code: "csrf_missing",
      });
    }
    const unchanged = await app.handle(
      request("GET", "/api/v1/users", { cookie: app.owner.cookie }),
    );
    expect(await readJsonObject(unchanged)).toMatchObject({
      total: 2,
      items: [
        expect.objectContaining({ username: "owner" }),
        expect.objectContaining({ displayName: "lea" }),
      ],
    });
    const statuses = await Effect.runPromise(
      Effect.forEach(attempts, ({ method, path, body }) =>
        Effect.promise(() => app.handle(request(method, path, { body, headers: bearer }))).pipe(
          Effect.map((response) => response.status),
        ),
      ),
    );
    expect(statuses).toEqual([201, 200, 204]);
  });

  test("deleting a member keeps the owner's room and fusion and admits nobody else", async () => {
    await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO tracks (id, title, duration_ms, path, format, added_at, updated_at)
          VALUES (${trackId}, 'Nuit Blanche', 1000, '/tmp/family-1.flac', 'flac', ${at}, ${at})`;
      }),
    );
    const memberId = await idOf(
      await createMember({ username: "lea", password: "first password" }),
    );
    await createMember({ username: "tom", password: "third password" });
    const member = await sessionOf(await login("lea", "first password"));
    const third = await sessionOf(await login("tom", "third password"));

    const room = await readJsonObject(
      await app.handle(
        request("POST", "/api/v1/rooms", { ...app.owner, body: { recipientUsername: "lea" } }),
      ),
    );
    const roomId = String(room["roomId"]);
    const invitationId = String(room["invitationId"]);
    const joined = await app.handle(
      request("PUT", `/api/v1/room-invitations/${invitationId}/acceptance`, member),
    );
    expect(joined.status).toBe(200);
    const appended = await app.handle(
      request("PATCH", `/api/v1/rooms/${roomId}`, {
        ...member,
        headers: { "idempotency-key": randomUUID() },
        body: { expectedVersion: 1, edit: { kind: "append", trackId } },
      }),
    );
    expect(appended.status).toBe(204);

    const blend = await readJsonObject(
      await app.handle(
        request("POST", "/api/v1/taste-blends", {
          ...app.owner,
          body: { recipientUsername: "lea" },
        }),
      ),
    );
    const blendId = String(blend["blendId"]);
    const consented = await app.handle(
      request("PUT", `/api/v1/taste-blends/${blendId}/acceptance`, member),
    );
    expect(consented.status).toBe(204);
    const activeBefore = await app.handle(
      request("GET", `/api/v1/taste-blends/${blendId}/result`, { cookie: app.owner.cookie }),
    );
    expect(activeBefore.status).toBe(200);

    const deleted = await app.handle(request("DELETE", `/api/v1/users/${memberId}`, app.owner));
    expect(deleted.status).toBe(204);

    const ownerRoom = await app.handle(
      request("GET", `/api/v1/rooms/${roomId}`, { cookie: app.owner.cookie }),
    );
    expect(ownerRoom.status).toBe(200);
    expect(await readJsonObject(ownerRoom)).toMatchObject({
      queue: [expect.objectContaining({ trackId })],
    });
    const fusionAfter = await app.handle(
      request("GET", `/api/v1/taste-blends/${blendId}/result`, { cookie: app.owner.cookie }),
    );
    expect(fusionAfter.status).toBe(404);
    const strangerJoin = await app.handle(
      request("PUT", `/api/v1/room-invitations/${invitationId}/acceptance`, third),
    );
    expect(strangerJoin.status).toBe(404);
    const strangerConsent = await app.handle(
      request("PUT", `/api/v1/taste-blends/${blendId}/acceptance`, third),
    );
    expect(strangerConsent.status).toBe(404);
    const strangerRoom = await app.handle(
      request("GET", `/api/v1/rooms/${roomId}`, { cookie: third.cookie }),
    );
    expect(strangerRoom.status).toBe(404);
  });

  test("a member changes its own password with the setup bounds", async () => {
    await createMember({ username: "lea", password: "first password" });
    const member = await sessionOf(await login("lea", "first password"));
    const change = (body: unknown) =>
      app.handle(request("PATCH", "/api/v1/auth/me", { ...member, body }));

    for (const newPassword of ["", "x".repeat(257)]) {
      const invalid = await change({ currentPassword: "first password", newPassword });
      expect({ length: newPassword.length, status: invalid.status }).toEqual({
        length: newPassword.length,
        status: 422,
      });
    }
    expect((await change({ currentPassword: "wrong", newPassword: "second" })).status).toBe(401);
    const changed = await change({ currentPassword: "first password", newPassword: "second" });
    expect(changed.status).toBe(200);
    expect((await login("lea", "first password")).status).toBe(401);
    expect((await login("lea", "second")).status).toBe(200);
  });

  test("guessing the current password from a session is rate limited", async () => {
    await createMember({ username: "lea", password: "first password" });
    const stolen = await sessionOf(await login("lea", "first password"));
    const victim = await sessionOf(await login("lea", "first password"));
    const guess = (currentPassword: string) =>
      app.handle(
        request("PATCH", "/api/v1/auth/me", {
          ...stolen,
          body: { currentPassword, newPassword: "taken over" },
        }),
      );
    for (let index = 0; index < 20; index += 1) {
      expect((await guess(`${index}${"x".repeat(256)}`)).status).toBe(422);
    }
    for (let index = 0; index < 10; index += 1) {
      expect((await guess(`guess-${index}`)).status).toBe(401);
    }
    const blocked = await guess("first password");
    expect(blocked.status).toBe(429);
    expect(await readJsonObject(blocked.clone())).toMatchObject({ code: "rate_limited" });
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await app.handle(request("GET", "/api/v1/auth/me", victim))).status).toBe(200);
  });

  test("a self password change keeps this session and revokes every other access", async () => {
    const memberId = await idOf(
      await createMember({ username: "lea", password: "first password" }),
    );
    const current = await sessionOf(await login("lea", "first password"));
    const other = await sessionOf(await login("lea", "first password"));
    const register = async (session: Session) => {
      const response = await app.handle(
        request("POST", "/api/v1/playback/players", { ...session, body: { name: "player" } }),
      );
      expect(response.status).toBe(201);
      return String((await readJsonObject(response))["proof"]);
    };
    const currentProof = await register(current);
    await register(other);
    await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO playback_players (id, user_id, session_id, name, proof_hash, created_at)
          VALUES ('orphan-player', ${memberId}, NULL, 'orphan', 'orphan-proof', ${at})`;
      }),
    );
    const rotated = await app.handle(request("PUT", "/api/v1/settings/subsonic", current));
    const subsonicPassword = String((await readJsonObject(rotated))["password"]);
    const salt = "c19b2d";
    const token = createHash("md5")
      .update(subsonicPassword + salt)
      .digest("hex");
    const tokenQuery = `u=lea&t=${token}&s=${salt}`;
    expect(await subsonicPingError(app.handle, tokenQuery)).toBe("ok");
    expect(await subsonicPingError(app.handle, `apiKey=${subsonicPassword}`)).toBe("ok");
    const change = (body: unknown) =>
      app.handle(request("PATCH", "/api/v1/auth/me", { ...current, body }));

    const rejected = await change({
      currentPassword: "first password",
      newPassword: "second password",
      displayName: "",
    });
    expect(rejected.status).toBe(422);
    expect((await app.handle(request("GET", "/api/v1/auth/me", other))).status).toBe(200);
    expect(await subsonicPingError(app.handle, tokenQuery)).toBe("ok");

    const changed = await change({ currentPassword: "first password", newPassword: "second" });
    expect(changed.status).toBe(200);
    expect((await app.handle(request("GET", "/api/v1/auth/me", other))).status).toBe(401);
    expect((await app.handle(request("GET", "/api/v1/auth/me", current))).status).toBe(200);
    const offers = await app.handle(
      new Request("http://localhost/api/v1/playback/offers", {
        headers: { cookie: current.cookie, "x-sonar-playback-player": currentProof },
      }),
    );
    expect(offers.status).toBe(200);
    const players = await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{ readonly total: number }>`
          SELECT COUNT(*) AS total FROM playback_players WHERE user_id = ${memberId}`;
      }),
    );
    expect(players[0]?.total).toBe(1);
    const renamed = await change({ displayName: "Léa" });
    expect(renamed.status).toBe(200);
    expect(await subsonicPingError(app.handle, tokenQuery)).toBe(40);
    expect(await subsonicPingError(app.handle, `u=lea&p=${subsonicPassword}`)).toBe(40);
    expect(await subsonicPingError(app.handle, `apiKey=${subsonicPassword}`)).toBe(44);
    const settings = await app.handle(request("GET", "/api/v1/settings/subsonic", current));
    expect(await readJsonObject(settings)).toMatchObject({ configured: false });
    expect((await login("lea", "first password")).status).toBe(401);
    expect((await login("lea", "second")).status).toBe(200);
    expect((await app.handle(request("GET", "/api/v1/auth/me", app.owner))).status).toBe(200);
  });

  test("deleting a member removes its private rows without touching the owner", async () => {
    const memberId = await idOf(
      await createMember({ username: "lea", password: "first password" }),
    );
    const member = await sessionOf(await login("lea", "first password"));
    await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
          VALUES (${artistId}, 'Artist', 'Artist', ${at}, ${at})`;
        yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at)
          VALUES (${albumId}, 'Album', 'Album', ${at}, ${at})`;
        yield* sql`INSERT INTO tracks (id, album_id, title, duration_ms, path, format, added_at, updated_at)
          VALUES (${trackId}, ${albumId}, 'Nuit Blanche', 1000, '/tmp/family-1.flac', 'flac', ${at}, ${at}),
                 (${otherTrackId}, ${albumId}, 'Soleil', 1000, '/tmp/family-2.flac', 'flac', ${at}, ${at})`;
        yield* seedPrivateRows({ userId: app.ownerId, label: "owner" });
        yield* seedPrivateRows({ userId: memberId, label: "member" });
        yield* sql`INSERT INTO playlist_items (playlist_id, track_id, position, added_by, added_at)
          VALUES ('owner-playlist', ${otherTrackId}, 1, ${memberId}, ${at})`;
      }),
    );
    const linkedColumns = await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{ table_name: string; column_name: string }>`
          SELECT m.name AS table_name, f."from" AS column_name
          FROM sqlite_master m, pragma_foreign_key_list(m.name) f
          WHERE m.type = 'table' AND f."table" = 'users'
          ORDER BY m.name`;
      }),
    );
    expect(
      linkedColumns.map((row) => ({ table: row.table_name, column: row.column_name })),
    ).toEqual(expect.arrayContaining(userColumns.map((entry) => expect.objectContaining(entry))));
    expect(linkedColumns).toHaveLength(userColumns.length);

    const ownerBefore = await runSql(app.filename, countRows(app.ownerId));
    const memberBefore = await runSql(app.filename, countRows(memberId));
    expect(Object.values(memberBefore).every((total) => total > 0)).toBe(true);

    const ownerTarget = await app.handle(
      request("DELETE", `/api/v1/users/${app.ownerId}`, app.owner),
    );
    expect(ownerTarget.status).toBe(409);
    expect(await readJsonObject(ownerTarget)).toMatchObject({ code: "owner_protected" });
    const byMember = await app.handle(request("DELETE", `/api/v1/users/${memberId}`, member));
    expect(byMember.status).toBe(403);

    const deleted = await app.handle(request("DELETE", `/api/v1/users/${memberId}`, app.owner));
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");

    const memberAfter = await runSql(app.filename, countRows(memberId));
    expect(Object.values(memberAfter).every((total) => total === 0)).toBe(true);
    const ownerAfter = await runSql(app.filename, countRows(app.ownerId));
    expect(ownerAfter).toEqual({
      ...ownerBefore,
      "security_events.user_id": (ownerBefore["security_events.user_id"] ?? 0) + 1,
    });
    const integrity = await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const orphans = yield* sql`SELECT * FROM pragma_foreign_key_check`;
        const unattributed = yield* sql<{ total: number }>`
          SELECT COUNT(*) AS total FROM playlist_items
          WHERE playlist_id = 'owner-playlist' AND added_by IS NULL`;
        const tracks = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM tracks`;
        return {
          orphans: orphans.length,
          unattributed: unattributed[0]?.total,
          tracks: tracks[0]?.total,
        };
      }),
    );
    expect(integrity).toEqual({ orphans: 0, unattributed: 1, tracks: 2 });

    const revoked = await app.handle(request("GET", "/api/v1/auth/me", { cookie: member.cookie }));
    expect(revoked.status).toBe(401);
    expect((await login("lea", "first password")).status).toBe(401);
    const again = await app.handle(request("DELETE", `/api/v1/users/${memberId}`, app.owner));
    expect(again.status).toBe(404);
    const listed = await app.handle(request("GET", "/api/v1/users", { cookie: app.owner.cookie }));
    expect(await readJsonObject(listed)).toMatchObject({ total: 1 });
  });
});
