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

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
  readonly csrf: string;
}

const TRACK_SEED = "00000000-0000-7000-8000-000000000101";
const TRACK_SAME_TAG = "00000000-0000-7000-8000-000000000102";
const TRACK_COOCCUR = "00000000-0000-7000-8000-000000000103";
const TRACK_SAME_ARTIST = "00000000-0000-7000-8000-000000000104";
const TRACK_UNRELATED = "00000000-0000-7000-8000-000000000105";

const readItems = async (response: Response): Promise<ReadonlyArray<string>> => {
  const body: unknown = await response.json();
  if (
    typeof body !== "object" ||
    body === null ||
    !("items" in body) ||
    !Array.isArray(body.items)
  ) {
    throw new Error("expected items array");
  }
  return body.items.flatMap((item) =>
    typeof item === "object" && item !== null && "id" in item && typeof item.id === "string"
      ? [item.id]
      : [],
  );
};

const req = (
  method: string,
  path: string,
  options: { cookie?: string; csrf?: string; body?: unknown } = {},
): Request => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.csrf !== undefined) headers["x-sonar-csrf"] = options.csrf;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://sonar.test${path}`, init);
};

const seed = (filename: string) =>
  Effect.gen(function* () {
    yield* runMigrations;
    const sql = yield* SqlClient.SqlClient;
    const now = "2026-01-01T00:00:00.000Z";
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000001', 'Alpha', 'alpha', ${now}, ${now}),
      ('00000000-0000-7000-8000-000000000002', 'Beta', 'beta', ${now}, ${now})`;
    yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000011', 'Album A', 'album a', 2024, ${now}, ${now}),
      ('00000000-0000-7000-8000-000000000012', 'Album B', 'album b', 2024, ${now}, ${now})`;
    const tracks = [
      [
        TRACK_SEED,
        "Seed",
        "00000000-0000-7000-8000-000000000011",
        "00000000-0000-7000-8000-000000000001",
      ],
      [
        TRACK_SAME_TAG,
        "Same Tag",
        "00000000-0000-7000-8000-000000000012",
        "00000000-0000-7000-8000-000000000002",
      ],
      [
        TRACK_COOCCUR,
        "Cooccur",
        "00000000-0000-7000-8000-000000000012",
        "00000000-0000-7000-8000-000000000002",
      ],
      [
        TRACK_SAME_ARTIST,
        "Same Artist",
        "00000000-0000-7000-8000-000000000011",
        "00000000-0000-7000-8000-000000000001",
      ],
      [
        TRACK_UNRELATED,
        "Unrelated",
        "00000000-0000-7000-8000-000000000012",
        "00000000-0000-7000-8000-000000000002",
      ],
    ] as const;
    for (const [id, title, albumId, artistId] of tracks) {
      yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, size_bytes, added_at, updated_at)
        VALUES (${id}, ${title}, ${albumId}, 180000, ${`/lib/${id}.flac`}, 'flac', 1000, ${now}, ${now})`;
      yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role)
        VALUES (${id}, ${artistId}, 0, 'primary')`;
    }
  }).pipe(Effect.provide(databaseLayer({ filename })));

describe("similar tracks & radio API", () => {
  let app: TestApp;

  beforeEach(async () => {
    const filename = join(tmpdir(), `sonar-similar-${randomUUID()}.db`);
    await Effect.runPromise(seed(filename));
    const built = createWebHandler({ filename, secret: "similar-secret" });
    const setup = await built.handler(
      req("POST", "/api/v1/auth/setup", {
        body: { username: "owner", displayName: "Owner", password: "correct horse" },
      }),
    );
    const cookie = (setup.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const setupBody: unknown = await setup.json();
    const csrf =
      typeof setupBody === "object" &&
      setupBody !== null &&
      "csrfToken" in setupBody &&
      typeof setupBody.csrfToken === "string"
        ? setupBody.csrfToken
        : "";
    app = { handle: built.handler, dispose: built.dispose, filename, cookie, csrf };
  });

  afterEach(async () => {
    await app.dispose();
    await rm(app.filename, { force: true });
    await rm(`${app.filename}-wal`, { force: true });
    await rm(`${app.filename}-shm`, { force: true });
  });

  test("requires auth, validates limit, and returns 404 for unknown tracks", async () => {
    const unauth = await app.handle(req("GET", `/api/v1/tracks/${TRACK_SEED}/similar`));
    expect(unauth.status).toBe(401);

    const missing = await app.handle(
      req("GET", "/api/v1/tracks/00000000-0000-7000-8000-000000000999/similar", {
        cookie: app.cookie,
      }),
    );
    expect(missing.status).toBe(404);

    const badLimit = await app.handle(
      req("GET", `/api/v1/tracks/${TRACK_SEED}/similar?limit=99`, { cookie: app.cookie }),
    );
    expect(badLimit.status).toBe(422);
  });

  test("ranks tracks by shared effective tags > playlist co-occurrence > shared artist", async () => {
    const tagResp = await app.handle(
      req("POST", "/api/v1/tags", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { facet: "mood", slug: "nocturne", name: "Nocturne" },
      }),
    );
    expect(tagResp.status).toBe(201);
    const tagBody: unknown = await tagResp.json();
    const tagId =
      typeof tagBody === "object" &&
      tagBody !== null &&
      "id" in tagBody &&
      typeof tagBody.id === "string"
        ? tagBody.id
        : "";
    expect(tagId.length).toBeGreaterThan(0);

    await app.handle(
      req("PUT", `/api/v1/tracks/${TRACK_SEED}/tags`, {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { assertions: [{ tagId }] },
      }),
    );
    await app.handle(
      req("PUT", `/api/v1/tracks/${TRACK_SAME_TAG}/tags`, {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { assertions: [{ tagId }] },
      }),
    );

    const playlistResp = await app.handle(
      req("POST", "/api/v1/playlists", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { name: "Mix", mode: "manual" },
      }),
    );
    expect(playlistResp.status).toBe(201);
    const playlistBody: unknown = await playlistResp.json();
    const playlistId =
      typeof playlistBody === "object" &&
      playlistBody !== null &&
      "id" in playlistBody &&
      typeof playlistBody.id === "string"
        ? playlistBody.id
        : "";
    expect(playlistId.length).toBeGreaterThan(0);

    for (const trackId of [TRACK_SEED, TRACK_COOCCUR]) {
      const addItem = await app.handle(
        req("POST", `/api/v1/playlists/${playlistId}/items`, {
          cookie: app.cookie,
          csrf: app.csrf,
          body: { trackId, origin: "manual" },
        }),
      );
      expect(addItem.status).toBe(201);
    }

    const similarResp = await app.handle(
      req("GET", `/api/v1/tracks/${TRACK_SEED}/similar`, { cookie: app.cookie }),
    );
    expect(similarResp.status).toBe(200);
    const ids = await readItems(similarResp);
    expect(ids).toEqual([TRACK_SAME_TAG, TRACK_COOCCUR, TRACK_SAME_ARTIST]);
    expect(ids).not.toContain(TRACK_SEED);
    expect(ids).not.toContain(TRACK_UNRELATED);
  });
});
