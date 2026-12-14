import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { hashToken } from "../auth/tokens.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { asRecord, asStrictRecordArray, readJsonObject } from "./test-helpers.ts";

const added = "2026-09-01T00:00:00Z";
const id = (number: number) => `00000000-0000-7000-8000-${String(number).padStart(12, "0")}`;
const token = (account: string) => `artist-overview-fixture-${account}`;

const main = id(1);
const featured = id(2);
const tagged = id(3);
const coListened = id(4);
const hiddenOnly = id(5);

const seed = Effect.gen(function* () {
  yield* runMigrations;
  const sql = yield* SqlClient.SqlClient;
  for (const account of ["a", "b"]) {
    yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
      VALUES (${account}, ${account}, ${account}, 'unused', 'member', ${added})`;
    yield* sql`INSERT INTO sessions (id, user_id, token_hash, created_at, last_used_at, expires_at)
      VALUES (${account}, ${account}, ${hashToken(token(account))}, ${added}, ${added}, '9999-12-31T00:00:00Z')`;
  }
  const artists: ReadonlyArray<readonly [string, string]> = [
    [main, "Main"],
    [featured, "Featured"],
    [tagged, "Tagged"],
    [coListened, "Co Listened"],
    [hiddenOnly, "Hidden Only"],
  ];
  for (const [artistId, name] of artists) {
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
      VALUES (${artistId}, ${name}, ${name.toLowerCase()}, ${added}, ${added})`;
  }
  const albums: ReadonlyArray<readonly [number, string, number, string]> = [
    [11, "First Album", 2020, "album"],
    [12, "A Single", 2021, "single"],
    [13, "An EP", 2019, "ep"],
    [14, "Best Of", 2022, "compilation"],
    [15, "Live Album", 2018, "live"],
    [16, "Guest Album", 2023, "album"],
  ];
  for (const [number, title, year, releaseType] of albums) {
    yield* sql`INSERT INTO albums (id, title, sort_title, year, release_type, added_at, updated_at)
      VALUES (${id(number)}, ${title}, ${title.toLowerCase()}, ${year}, ${releaseType}, ${added}, ${added})`;
    const owner = number === 16 ? featured : main;
    yield* sql`INSERT INTO album_artists (album_id, artist_id, position) VALUES (${id(number)}, ${owner}, 0)`;
  }
  const tracks: ReadonlyArray<readonly [number, number | null, ReadonlyArray<string>]> = [
    [21, 11, [main]],
    [22, 11, [main]],
    [23, 12, [main]],
    [24, 16, [featured, main]],
    [25, null, [tagged]],
    [26, null, [coListened]],
    [27, null, [hiddenOnly]],
  ];
  for (const [number, albumNumber, artistIds] of tracks) {
    yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, added_at, updated_at)
      VALUES (${id(number)}, ${`Track ${number}`}, ${albumNumber === null ? null : id(albumNumber)},
        ${number * 1000}, ${`/library/${number}.flac`}, 'flac', ${added}, ${added})`;
    for (const [position, artistId] of artistIds.entries()) {
      yield* sql`INSERT INTO track_artists (track_id, artist_id, position)
        VALUES (${id(number)}, ${artistId}, ${position})`;
    }
  }
  yield* sql`INSERT INTO tags (id, facet_id, slug, name, hidden, created_at)
    SELECT 'rock', id, 'rock', 'Rock', 0, ${added} FROM facets WHERE key = 'genre'
    UNION ALL SELECT 'secret', id, 'secret', 'Secret', 1, ${added} FROM facets WHERE key = 'mood'`;
  yield* sql`INSERT INTO artist_tags (artist_id, tag_id, created_at, updated_at)
    VALUES (${main}, 'rock', ${added}, ${added})`;
  yield* sql`INSERT INTO track_tags (track_id, tag_id, created_at, updated_at)
    VALUES (${id(25)}, 'rock', ${added}, ${added}),
      (${id(21)}, 'secret', ${added}, ${added}),
      (${id(27)}, 'secret', ${added}, ${added})`;
  const plays: ReadonlyArray<readonly [string, number, string]> = [
    ["a", 21, "2026-10-01T08:00:00Z"],
    ["a", 21, "2026-10-02T08:00:00Z"],
    ["a", 21, "2026-10-03T08:00:00Z"],
    ["a", 22, "2026-10-04T08:00:00Z"],
    ["a", 26, "2026-10-01T20:00:00Z"],
    ["b", 23, "2026-10-05T08:00:00Z"],
    ["b", 23, "2026-10-05T09:00:00Z"],
    ["b", 27, "2026-10-05T10:00:00Z"],
  ];
  for (const [index, [userId, trackNumber, playedAt]] of plays.entries()) {
    yield* sql`INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source, scrobbled, created_at)
      VALUES (${`play-${index}`}, ${userId}, ${id(trackNumber)}, ${playedAt}, 90000, 'web', 0, ${added})`;
  }
});

describe("artist overview", () => {
  let directory = "";
  let app: ReturnType<typeof createWebHandler> | null = null;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "sonar-artist-overview-"));
    const filename = join(directory, "sonar.db");
    await Effect.runPromise(Effect.provide(seed, databaseLayer({ filename })));
    app = createWebHandler({ filename, secret: "artist-overview-test" });
  });

  afterAll(async () => {
    if (app !== null) await app.dispose();
    await rm(directory, { recursive: true, force: true });
  });

  const overview = async (account: string, artistId: string) => {
    if (app === null) throw new Error("app missing");
    const response = await app.handler(
      new Request(`http://sonar.test/api/v1/artists/${artistId}/overview`, {
        headers: { cookie: `sonar_session=${token(account)}` },
      }),
    );
    return { status: response.status, body: await readJsonObject(response) };
  };

  const ids = (value: unknown) => asStrictRecordArray(value).map((item) => item["id"]);

  test("aggregates the account's own listens and the credited discography", async () => {
    const result = await overview("a", main);
    expect(result.status).toBe(200);
    expect(asRecord(result.body["artist"])["name"]).toBe("Main");
    expect(result.body["followed"]).toBe(false);
    expect(result.body["stats"]).toEqual({
      albumCount: 5,
      trackCount: 4,
      durationMs: 21_000 + 22_000 + 23_000 + 24_000,
      playCount: 4,
      lastPlayedAt: "2026-10-04T08:00:00Z",
    });
    expect(ids(result.body["topTracks"])).toEqual([id(21), id(22)]);
    const discography = asRecord(result.body["discography"]);
    expect(ids(discography["albums"])).toEqual([id(11), id(15)]);
    expect(ids(discography["singlesAndEps"])).toEqual([id(12), id(13)]);
    expect(ids(discography["compilations"])).toEqual([id(14)]);
    expect(ids(discography["appearsOn"])).toEqual([id(16)]);
  });

  test("relates artists by visible shared tags and the account's co-listening days", async () => {
    const result = await overview("a", main);
    expect(result.body["relatedArtists"]).toEqual([
      { id: tagged, name: "Tagged", imageId: null, sharedTagCount: 1, coListenDays: 0 },
      { id: coListened, name: "Co Listened", imageId: null, sharedTagCount: 0, coListenDays: 1 },
    ]);
  });

  test("never mixes another account's listens", async () => {
    const result = await overview("b", main);
    expect(asRecord(result.body["stats"])["playCount"]).toBe(2);
    expect(ids(result.body["topTracks"])).toEqual([id(23)]);
    expect(ids(result.body["relatedArtists"])).toEqual([tagged, hiddenOnly]);
  });

  test("answers 404 artist_not_found for an unknown artist", async () => {
    const result = await overview("a", id(999));
    expect(result.status).toBe(404);
    expect(result.body["code"]).toBe("artist_not_found");
  });
});
