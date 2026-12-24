import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, describe, expect, test } from "vitest";
import { hashToken } from "../auth/tokens.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import {
  asRecord,
  asRecordArray,
  csrfOf,
  jsonRequest,
  readJsonObject,
  sessionCookie,
} from "./test-helpers.ts";

const TRACK_IDS = [
  "00000000-0000-7000-8000-000000000101",
  "00000000-0000-7000-8000-000000000102",
  "00000000-0000-7000-8000-000000000103",
  "00000000-0000-7000-8000-000000000104",
  "00000000-0000-7000-8000-000000000105",
] as const;
const MISSING_TRACK_ID = "00000000-0000-7000-8000-000000000199";
const IMPORTED_TRACK_ID = "00000000-0000-7000-8000-000000000150";
const PRIMARY_ARTIST_ID = "00000000-0000-7000-8000-000000000001";
const SECOND_ARTIST_ID = "00000000-0000-7000-8000-000000000002";
const ALBUM_ID = "00000000-0000-7000-8000-000000000201";
const OTHER_ALBUM_ID = "00000000-0000-7000-8000-000000000202";
const COVER_ID = "00000000-0000-7000-8000-000000000301";
const OTHER_COVER_ID = "00000000-0000-7000-8000-000000000302";
const PEER_ID = "00000000-0000-7000-8000-000000000501";
const PEER_SERVER_ID = "00000000-0000-7000-8000-000000000502";

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly root: string;
  readonly owner: { readonly cookie: string; readonly csrf: string };
}

const runSql = <A, E>(
  filename: string,
  effect: Effect.Effect<A, E, SqlClient.SqlClient>,
): Promise<A> => Effect.runPromise(effect.pipe(Effect.provide(databaseLayer({ filename }))));

const stringField = (record: Record<string, unknown>, key: string): string => {
  const value = record[key];
  if (typeof value !== "string") throw new Error(`missing string ${key}`);
  return value;
};

const createGrant = async (app: TestApp, name = "MacBook") => {
  const response = await app.handle(
    jsonRequest("POST", "/api/v1/federation/grants", {
      cookie: app.owner.cookie,
      csrf: app.owner.csrf,
      body: { name },
    }),
  );
  expect(response.status).toBe(201);
  const body = await readJsonObject(response);
  return { token: stringField(body, "token"), grant: asRecord(body["grant"]) };
};

const bearerRequest = (
  path: string,
  token: string,
  options: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
): Request =>
  jsonRequest(options.method ?? "GET", path, {
    headers: { authorization: `Bearer ${token}`, ...options.headers },
  });

const cookieRequest = (
  path: string,
  cookie: string,
  options: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
): Request =>
  jsonRequest(options.method ?? "GET", path, {
    cookie,
    headers: { ...options.headers },
  });

const createApp = async (): Promise<TestApp> => {
  const root = await mkdtemp(join(tmpdir(), `sonar-federation-${randomUUID()}-`));
  const filename = join(root, "sonar.db");
  const libraryDir = join(root, "library");
  await mkdir(libraryDir, { recursive: true });

  const trackFiles: Array<{ readonly path: string; readonly bytes: Buffer }> = [];
  for (const [index, trackId] of TRACK_IDS.entries()) {
    const path = join(libraryDir, `${trackId}.flac`);
    const bytes = Buffer.from(`track-${index}-${"0123456789abcdef".repeat(4)}`);
    await writeFile(path, bytes);
    trackFiles.push({ path, bytes });
  }
  const coverPath = join(libraryDir, "cover.jpg");
  const coverBytes = Buffer.from("fake-jpeg-cover-bytes");
  await writeFile(coverPath, coverBytes);
  const coverSha = createHash("sha256").update(coverBytes).digest("hex");

  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));

  await runSql(
    filename,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const at = "2026-01-01T00:00:00Z";
      yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
        (${PRIMARY_ARTIST_ID}, 'QB9', 'QB9', ${at}, ${at}),
        (${SECOND_ARTIST_ID}, 'Claire', 'Claire', ${at}, ${at})`;
      yield* sql`INSERT INTO blobs (id, sha256, mime, size_bytes, path, created_at)
        VALUES (${COVER_ID}, ${coverSha}, 'image/jpeg', ${coverBytes.byteLength}, ${coverPath}, ${at})`;
      yield* sql`INSERT INTO albums (id, title, sort_title, year, cover_id, added_at, updated_at)
        VALUES (${ALBUM_ID}, 'Nuit Blanche', 'Nuit Blanche', 2023, ${COVER_ID}, ${at}, ${at})`;
      yield* sql`INSERT INTO album_artists (album_id, artist_id, position, role)
        VALUES (${ALBUM_ID}, ${PRIMARY_ARTIST_ID}, 0, 'primary')`;
      for (const [index, trackId] of TRACK_IDS.entries()) {
        const file = trackFiles[index];
        if (file === undefined) continue;
        const contentHash = createHash("sha256").update(file.bytes).digest("hex");
        yield* sql`INSERT INTO tracks
          (id, title, album_id, track_no, disc_no, duration_ms, path, format, content_hash, size_bytes, explicit, added_at, updated_at)
          VALUES
          (${trackId}, ${`Titre ${index + 1}`}, ${ALBUM_ID}, ${index + 1}, 1, ${1000 + index}, ${file.path}, 'flac', ${contentHash}, ${file.bytes.byteLength}, 0, ${at}, ${at})`;
        yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role)
          VALUES (${trackId}, ${PRIMARY_ARTIST_ID}, 0, 'primary')`;
      }
      yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role)
        VALUES (${TRACK_IDS[0]}, ${SECOND_ARTIST_ID}, 1, 'secondary')`;
      yield* sql`INSERT INTO tracks
        (id, title, album_id, track_no, duration_ms, path, format, missing, added_at, updated_at)
        VALUES (${MISSING_TRACK_ID}, 'Disparue', ${ALBUM_ID}, 9, 1000, ${join(libraryDir, "missing.flac")}, 'flac', 1, ${at}, ${at})`;
    }),
  );

  const web = createWebHandler({ filename, secret: "test-secret" });
  const setup = await web.handler(
    jsonRequest("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const setupBody = await readJsonObject(setup);
  return {
    handle: web.handler,
    dispose: web.dispose,
    filename,
    root,
    owner: { cookie: sessionCookie(setup), csrf: csrfOf(setupBody) },
  };
};

describe("federation provider API", () => {
  let app: TestApp;

  afterEach(async () => {
    await app.dispose();
    await rm(app.root, { recursive: true, force: true });
  });

  test("creates a grant with a trimmed name, stores only the hash and revokes it", async () => {
    app = await createApp();
    const created = await app.handle(
      jsonRequest("POST", "/api/v1/federation/grants", {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
        body: { name: "  MacBook  " },
      }),
    );
    expect(created.status).toBe(201);
    expect(created.headers.get("cache-control")).toBe("no-store");
    const createdBody = await readJsonObject(created);
    const token = stringField(createdBody, "token");
    const grant = asRecord(createdBody["grant"]);
    expect(grant).toMatchObject({ name: "MacBook", lastUsedAt: null });
    expect(Object.keys(grant)).not.toContain("tokenHash");
    expect(token.length).toBeGreaterThan(20);

    const stored = await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{ id: string; name: string; tokenHash: string }>`
          SELECT id, name, token_hash AS "tokenHash" FROM federation_grants`;
      }),
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.name).toBe("MacBook");
    expect(stored[0]?.tokenHash).toBe(hashToken(token));
    expect(stored[0]?.tokenHash).not.toBe(token);

    const noCsrf = await app.handle(
      jsonRequest("POST", "/api/v1/federation/grants", {
        cookie: app.owner.cookie,
        body: { name: "Sans CSRF" },
      }),
    );
    expect(noCsrf.status).toBe(403);
    expect(await readJsonObject(noCsrf)).toMatchObject({ code: "csrf_missing" });

    const tooLong = await app.handle(
      jsonRequest("POST", "/api/v1/federation/grants", {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
        body: { name: "x".repeat(81) },
      }),
    );
    expect(tooLong.status).toBe(422);

    const grantId = stringField(grant, "id");
    const revoked = await app.handle(
      jsonRequest("DELETE", `/api/v1/federation/grants/${grantId}`, {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
      }),
    );
    expect(revoked.status).toBe(204);
    const missing = await app.handle(
      jsonRequest("DELETE", `/api/v1/federation/grants/${grantId}`, {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
      }),
    );
    expect(missing.status).toBe(404);
  });

  test("refuses members for grants and accepts the bearer token only on federation reads", async () => {
    app = await createApp();
    const { token } = await createGrant(app);

    const createdUser = await app.handle(
      jsonRequest("POST", "/api/v1/users", {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
        body: { username: "lea", password: "correct horse" },
      }),
    );
    expect(createdUser.status).toBe(201);
    const login = await app.handle(
      jsonRequest("POST", "/api/v1/auth/login", {
        body: { username: "lea", password: "correct horse" },
      }),
    );
    const memberCookie = sessionCookie(login);
    const memberCsrf = csrfOf(await readJsonObject(login));
    const memberCreate = await app.handle(
      jsonRequest("POST", "/api/v1/federation/grants", {
        cookie: memberCookie,
        csrf: memberCsrf,
        body: { name: "Member" },
      }),
    );
    expect(memberCreate.status).toBe(403);
    expect(await readJsonObject(memberCreate)).toMatchObject({ code: "forbidden" });

    const anonymous = await app.handle(jsonRequest("GET", "/api/v1/federation/catalog"));
    expect(anonymous.status).toBe(401);
    expect(await readJsonObject(anonymous)).toMatchObject({ code: "invalid_federation_token" });

    const wrong = await app.handle(bearerRequest("/api/v1/federation/catalog", "wrong-token"));
    expect(wrong.status).toBe(401);
    expect(await readJsonObject(wrong)).toMatchObject({ code: "invalid_federation_token" });

    const cookieOnly = await app.handle(
      cookieRequest("/api/v1/federation/catalog", app.owner.cookie),
    );
    expect(cookieOnly.status).toBe(401);
    expect(await readJsonObject(cookieOnly)).toMatchObject({ code: "invalid_federation_token" });

    const ordinaryRoute = await app.handle(bearerRequest("/api/v1/tracks", token));
    expect(ordinaryRoute.status).toBe(401);

    const catalog = await app.handle(bearerRequest("/api/v1/federation/catalog?limit=0", token));
    expect(catalog.status).toBe(200);

    const created = await app.handle(
      jsonRequest("POST", "/api/v1/federation/grants", {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
        body: { name: "Revoked" },
      }),
    );
    const createdBody = await readJsonObject(created);
    const revocableToken = stringField(createdBody, "token");
    const grantId = stringField(asRecord(createdBody["grant"]), "id");
    const revoked = await app.handle(
      jsonRequest("DELETE", `/api/v1/federation/grants/${grantId}`, {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
      }),
    );
    expect(revoked.status).toBe(204);
    const afterRevoke = await app.handle(
      bearerRequest("/api/v1/federation/catalog", revocableToken),
    );
    expect(afterRevoke.status).toBe(401);
    expect(await readJsonObject(afterRevoke)).toMatchObject({ code: "invalid_federation_token" });
  });

  test("lists local tracks across pages, keeps the revision stable and changes it on edit", async () => {
    app = await createApp();
    const { token } = await createGrant(app);

    const first = await app.handle(bearerRequest("/api/v1/federation/catalog?limit=2", token));
    expect(first.status).toBe(200);
    const firstBody = await readJsonObject(first);
    const revision = stringField(firstBody, "revision");
    const firstItems = asRecordArray(firstBody["items"]);
    expect(firstItems.map((item) => item["id"])).toEqual([TRACK_IDS[0], TRACK_IDS[1]]);
    expect(firstItems[0]).toMatchObject({
      title: "Titre 1",
      artists: ["QB9", "Claire"],
      album: { title: "Nuit Blanche", artist: "QB9", coverId: COVER_ID },
      trackNo: 1,
      discNo: 1,
      durationMs: 1000,
      format: "flac",
      explicit: false,
    });
    expect(stringField(firstBody, "nextCursor")).toBe(TRACK_IDS[1]);

    const second = await app.handle(
      bearerRequest(
        `/api/v1/federation/catalog?limit=2&cursor=${stringField(firstBody, "nextCursor")}`,
        token,
      ),
    );
    const secondBody = await readJsonObject(second);
    const secondItems = asRecordArray(secondBody["items"]);
    expect(secondItems.map((item) => item["id"])).toEqual([TRACK_IDS[2], TRACK_IDS[3]]);
    expect(stringField(secondBody, "nextCursor")).toBe(TRACK_IDS[3]);

    const third = await app.handle(
      bearerRequest(
        `/api/v1/federation/catalog?limit=2&cursor=${stringField(secondBody, "nextCursor")}`,
        token,
      ),
    );
    const thirdBody = await readJsonObject(third);
    expect(asRecordArray(thirdBody["items"]).map((item) => item["id"])).toEqual([TRACK_IDS[4]]);
    expect(thirdBody["nextCursor"]).toBeNull();
    expect(stringField(thirdBody, "revision")).toBe(revision);

    const zero = await app.handle(bearerRequest("/api/v1/federation/catalog?limit=0", token));
    const zeroBody = await readJsonObject(zero);
    expect(zeroBody["items"]).toEqual([]);
    expect(zeroBody["nextCursor"]).toBeNull();
    expect(stringField(zeroBody, "revision")).toBe(revision);

    const stable = await app.handle(bearerRequest("/api/v1/federation/catalog?limit=0", token));
    expect(stringField(await readJsonObject(stable), "revision")).toBe(revision);

    await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE tracks SET title = 'Titre modifié' WHERE id = ${TRACK_IDS[0]}`;
      }),
    );
    const changed = await app.handle(bearerRequest("/api/v1/federation/catalog?limit=0", token));
    expect(stringField(await readJsonObject(changed), "revision")).not.toBe(revision);
  });

  test("hides missing and imported tracks, and refuses to stream them", async () => {
    app = await createApp();
    const { token } = await createGrant(app);
    const importedPath = join(app.root, "library", "imported.flac");
    await writeFile(importedPath, Buffer.from("imported-track-bytes"));

    await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-01-01T00:00:00Z";
        yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at)
          VALUES (${OTHER_ALBUM_ID}, 'Albums distants', 'Albums distants', ${at}, ${at})`;
        yield* sql`INSERT INTO tracks
          (id, title, album_id, duration_ms, path, format, missing, added_at, updated_at)
          VALUES (${IMPORTED_TRACK_ID}, 'Importée', ${OTHER_ALBUM_ID}, 1000, ${importedPath}, 'flac', 0, ${at}, ${at})`;
        yield* sql`INSERT INTO federation_peers
          (id, server_id, name, url, status, created_at, updated_at)
          VALUES (${PEER_ID}, ${PEER_SERVER_ID}, 'Pair', 'http://127.0.0.1:9000', 'online', ${at}, ${at})`;
        yield* sql`INSERT INTO federation_tracks (track_id, peer_id, remote_id, listed)
          VALUES (${IMPORTED_TRACK_ID}, ${PEER_ID}, 'remote-1', 1)`;
      }),
    );

    const catalog = await app.handle(bearerRequest("/api/v1/federation/catalog?limit=500", token));
    const items = asRecordArray((await readJsonObject(catalog))["items"]);
    const ids = items.map((item) => item["id"]);
    expect(ids).not.toContain(IMPORTED_TRACK_ID);
    expect(ids).not.toContain(MISSING_TRACK_ID);

    for (const trackId of [IMPORTED_TRACK_ID, MISSING_TRACK_ID, randomUUID()]) {
      const stream = await app.handle(bearerRequest(`/api/v1/federation/stream/${trackId}`, token));
      expect(stream.status).toBe(404);
      expect(await readJsonObject(stream)).toMatchObject({ code: "track_not_found" });
    }
  });

  test("streams a local track fully, by range and with ETag, reusing the media route", async () => {
    app = await createApp();
    const { token } = await createGrant(app);
    const trackId = TRACK_IDS[0];
    const bytes = Buffer.from(`track-0-${"0123456789abcdef".repeat(4)}`);
    const etag = `"${createHash("sha256").update(bytes).digest("hex")}-original"`;

    const full = await app.handle(bearerRequest(`/api/v1/federation/stream/${trackId}`, token));
    expect(full.status).toBe(200);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("etag")).toBe(etag);
    expect(full.headers.get("content-type")).toContain("audio/flac");
    expect(Buffer.from(await full.arrayBuffer()).equals(bytes)).toBe(true);

    const partial = await app.handle(
      bearerRequest(`/api/v1/federation/stream/${trackId}`, token, {
        headers: { range: "bytes=2-5" },
      }),
    );
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe(`bytes 2-5/${bytes.byteLength}`);
    expect(Buffer.from(await partial.arrayBuffer()).equals(bytes.subarray(2, 6))).toBe(true);

    const notModified = await app.handle(
      bearerRequest(`/api/v1/federation/stream/${trackId}`, token, {
        headers: { "if-none-match": etag },
      }),
    );
    expect(notModified.status).toBe(304);
  });

  test("serves covers of local albums and 404s cover ids outside the catalogue", async () => {
    app = await createApp();
    const { token } = await createGrant(app);
    const coverBytes = Buffer.from("fake-jpeg-cover-bytes");

    const cover = await app.handle(bearerRequest(`/api/v1/federation/covers/${COVER_ID}`, token));
    expect(cover.status).toBe(200);
    expect(cover.headers.get("content-type")).toContain("image/jpeg");
    expect(Buffer.from(await cover.arrayBuffer()).equals(coverBytes)).toBe(true);

    const hiddenCoverPath = join(app.root, "library", "hidden-cover.png");
    const hiddenBytes = Buffer.from("hidden-cover");
    await writeFile(hiddenCoverPath, hiddenBytes);
    const hiddenSha = createHash("sha256").update(hiddenBytes).digest("hex");
    await runSql(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-01-01T00:00:00Z";
        yield* sql`INSERT INTO blobs (id, sha256, mime, size_bytes, path, created_at)
          VALUES (${OTHER_COVER_ID}, ${hiddenSha}, 'image/png', ${hiddenBytes.byteLength}, ${hiddenCoverPath}, ${at})`;
        yield* sql`INSERT INTO albums (id, title, sort_title, cover_id, added_at, updated_at)
          VALUES (${OTHER_ALBUM_ID}, 'Album masqué', 'Album masqué', ${OTHER_COVER_ID}, ${at}, ${at})`;
        yield* sql`INSERT INTO tracks
          (id, title, album_id, duration_ms, path, format, missing, added_at, updated_at)
          VALUES (${IMPORTED_TRACK_ID}, 'Disparue', ${OTHER_ALBUM_ID}, 1000, ${join(app.root, "missing.flac")}, 'flac', 1, ${at}, ${at})`;
      }),
    );

    const outside = await app.handle(
      bearerRequest(`/api/v1/federation/covers/${OTHER_COVER_ID}`, token),
    );
    expect(outside.status).toBe(404);
    expect(await readJsonObject(outside)).toMatchObject({ code: "cover_not_found" });

    const unknown = await app.handle(
      bearerRequest(`/api/v1/federation/covers/${randomUUID()}`, token),
    );
    expect(unknown.status).toBe(404);
  });
});
