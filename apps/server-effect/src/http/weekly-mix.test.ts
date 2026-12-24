import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Clock, Effect } from "effect";
import { HttpRouter } from "effect/http";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { expect, test } from "vitest";
import { hashToken } from "../auth/tokens.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { withAppServices } from "./app.ts";
import { asStrictRecordArray, readJsonObject } from "./test-helpers.ts";

const monday = "2026-12-07T00:00:00Z";
const added = "2026-09-01T00:00:00Z";
const id = (number: number) => `00000000-0000-7000-8000-${String(number).padStart(12, "0")}`;
const token = (account: string) => `weekly-mix-fixture-${account}`;

const seedAccounts = Effect.gen(function* () {
  yield* runMigrations;
  const sql = yield* SqlClient.SqlClient;
  for (const account of ["a", "b", "empty"]) {
    yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
      VALUES (${account}, ${account}, ${account}, 'unused', 'member', ${added})`;
    yield* sql`INSERT INTO sessions (id, user_id, token_hash, created_at, last_used_at, expires_at)
      VALUES (${account}, ${account}, ${hashToken(token(account))}, ${added}, ${added}, '9999-12-31T00:00:00Z')`;
  }
  yield* sql`INSERT INTO tags (id, facet_id, slug, name, hidden, created_at)
    SELECT 'rock', id, 'rock', 'Rock', 0, ${added} FROM facets WHERE key = 'genre'
    UNION ALL SELECT 'jazz', id, 'jazz', 'Jazz', 0, ${added} FROM facets WHERE key = 'genre'
    UNION ALL SELECT 'parent', id, 'parent', 'Parent', 0, ${added} FROM facets WHERE key = 'genre'
    UNION ALL SELECT 'calm', id, 'calm', 'Calm', 0, ${added} FROM facets WHERE key = 'mood'
    UNION ALL SELECT 'hidden', id, 'hidden', 'Hidden', 1, ${added} FROM facets WHERE key = 'mood'
    UNION ALL SELECT 'custom', id, 'custom', 'Custom', 0, ${added} FROM facets WHERE key = 'custom'`;
  yield* sql`INSERT INTO tag_parents (child_id, parent_id) VALUES ('rock', 'parent')`;
});

const track = (input: {
  readonly number: number;
  readonly tags?: ReadonlyArray<string>;
  readonly addedAt?: string;
  readonly missing?: boolean;
  readonly albumId?: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const trackId = id(input.number);
    yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, source_path, missing, format, added_at, updated_at)
      VALUES (${trackId}, ${`Track ${input.number}`}, ${input.albumId ?? null}, 180001,
        ${`/private/library/${trackId}`}, ${`/private/source/${trackId}`}, ${input.missing ? 1 : 0}, 'flac', ${input.addedAt ?? added}, ${added})`;
    for (const tag of input.tags ?? []) {
      yield* sql`INSERT INTO track_tags (track_id, tag_id, created_at, updated_at)
        VALUES (${trackId}, ${tag}, ${added}, ${added})`;
    }
  });

const play = (input: {
  readonly number: number;
  readonly at: string;
  readonly userId?: string;
  readonly durationMs?: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source, scrobbled, created_at)
      VALUES (${crypto.randomUUID()}, ${input.userId ?? "a"}, ${id(input.number)}, ${input.at},
        ${input.durationMs ?? 90_000}, 'web', 0, ${added})`;
  });

const withMix = <E>(
  program: (input: {
    readonly readMix: (
      account?: string,
    ) => Effect.Effect<{ response: Response; body: Record<string, unknown> }>;
    readonly setTime: (iso: string) => Effect.Effect<void>;
  }) => Effect.Effect<void, E, SqlClient.SqlClient>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const directory = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(join(tmpdir(), "sonar-weekly-mix-"))),
        (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
      );
      const filename = join(directory, "sonar.db");
      const clock = yield* TestClock.make();
      const setTime = (iso: string) => clock.setTime(Date.parse(iso));
      yield* setTime(monday);
      const app = yield* Effect.acquireRelease(
        Effect.sync(() =>
          HttpRouter.toWebHandler(withAppServices({ filename, secret: "weekly-mix-test" }), {
            disableLogger: true,
            middleware: (effect) => Effect.provideService(effect, Clock.Clock, clock),
          }),
        ),
        (app) => Effect.promise(() => app.dispose()),
      );
      const readMix = (account?: string) =>
        Effect.promise(async () => {
          const response = await app.handler(
            new Request(
              "http://sonar.test/api/v1/mixes/weekly",
              account === undefined
                ? {}
                : { headers: { cookie: `sonar_session=${token(account)}` } },
            ),
          );
          return { response, body: await readJsonObject(response) };
        });
      yield* Effect.provide(
        seedAccounts.pipe(Effect.andThen(program({ readMix, setTime }))),
        databaseLayer({ filename }),
      );
    }),
  );

const itemIds = (body: Record<string, unknown>) =>
  asStrictRecordArray(body["items"]).map((item) => item["id"]);

test("ranks distinct inherited affinities privately per session and never writes", () =>
  Effect.runPromise(
    withMix(({ readMix }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO blobs (id, sha256, mime, size_bytes, path, created_at)
      VALUES (${id(100)}, 'art', 'image/png', 1, '/private/cover', ${added})`;
        yield* sql`INSERT INTO albums (id, title, sort_title, cover_id, added_at, updated_at)
      VALUES ('album', 'Album', 'album', ${id(100)}, ${added}, ${added})`;
        yield* sql`INSERT INTO album_tags (album_id, tag_id, created_at, updated_at)
      VALUES ('album', 'rock', ${added}, ${added})`;
        yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
      VALUES ('one', 'First', 'first', ${added}, ${added}), ('two', 'Second', 'second', ${added}, ${added})`;
        yield* sql`INSERT INTO artist_tags (artist_id, tag_id, created_at, updated_at)
      VALUES ('two', 'calm', ${added}, ${added})`;
        yield* track({ number: 1, tags: ["rock"], albumId: "album" });
        yield* track({ number: 2, tags: ["rock", "hidden", "custom"] });
        yield* track({ number: 3, tags: ["jazz"] });
        yield* track({ number: 4, albumId: "album" });
        yield* track({ number: 5, tags: ["rock"] });
        yield* track({ number: 6, tags: ["rock"] });
        yield* track({ number: 7, tags: ["calm"] });
        yield* track({ number: 8, tags: ["jazz"] });
        yield* track({ number: 9, tags: ["parent", "hidden", "custom"] });
        yield* sql`INSERT INTO track_artists (track_id, artist_id, position) VALUES
      (${id(1)}, 'two', 0), (${id(4)}, 'two', 1), (${id(4)}, 'one', 0)`;
        for (const number of [1, 1, 2]) yield* play({ number, at: "2026-12-01T00:00:00Z" });
        yield* play({ number: 3, at: "2026-12-01T00:00:00Z", userId: "b" });
        const dataVersion = sql`PRAGMA data_version`;
        const before = yield* dataVersion;

        const unauthorized = yield* readMix();
        expect(unauthorized.response.status).toBe(401);
        const selection = yield* readMix("a");
        expect(selection.response.status).toBe(200);
        expect(selection.response.headers.get("cache-control")).toBe("private, no-store");
        expect(selection.body).toEqual({
          state: "ready",
          weekStart: monday,
          items: [
            {
              id: id(4),
              title: "Track 4",
              artistNames: ["First", "Second"],
              coverId: id(100),
              durationMs: 180001,
            },
            { id: id(5), title: "Track 5", artistNames: [], coverId: null, durationMs: 180001 },
            { id: id(6), title: "Track 6", artistNames: [], coverId: null, durationMs: 180001 },
            { id: id(7), title: "Track 7", artistNames: [], coverId: null, durationMs: 180001 },
          ],
        });
        expect((yield* readMix("a")).body).toEqual(selection.body);
        expect(itemIds((yield* readMix("b")).body)).toEqual([id(8)]);
        expect((yield* readMix("empty")).body).toEqual({
          state: "empty",
          weekStart: monday,
          reason: "insufficient_signal",
        });
        expect(yield* dataVersion).toEqual(before);
      }),
    ),
  ));

test("resolves exact UTC fractional and offset boundaries and switches weeks on Monday", () =>
  Effect.runPromise(
    withMix(({ readMix, setTime }) =>
      Effect.gen(function* () {
        yield* track({ number: 1, tags: ["rock"], missing: true });
        yield* track({ number: 2, tags: ["jazz"], missing: true });
        yield* track({ number: 3, tags: ["calm"], missing: true });
        yield* track({ number: 4, tags: ["jazz"] });
        yield* track({ number: 5, tags: ["calm"] });
        yield* track({ number: 6, tags: ["rock"], addedAt: "2026-12-07T00:59:59.999999999+01:00" });
        yield* track({ number: 7, tags: ["rock"], addedAt: "2026-12-06T23:00:00.000-01:00" });
        yield* track({ number: 8, tags: ["rock"] });
        yield* track({ number: 9, tags: ["rock"] });
        yield* track({ number: 10, tags: ["rock"] });
        yield* track({ number: 11, tags: ["jazz"], missing: true });
        yield* play({ number: 1, at: "2026-10-11T23:00:00.000-01:00" });
        yield* play({ number: 2, at: "2026-10-12T00:59:59.999999+01:00" });
        yield* play({ number: 3, at: "2026-12-06T23:00:00.0-01:00" });
        yield* play({ number: 8, at: "2026-11-09T00:59:59.999999+01:00", durationMs: 1 });
        yield* play({ number: 9, at: "2026-11-08T23:00:00.000000-01:00", durationMs: 1 });
        yield* play({ number: 10, at: "2026-12-07T00:59:59.999999+01:00", durationMs: 1 });
        yield* play({ number: 11, at: "2026-12-01T00:00:00Z", durationMs: 89_999 });
        expect(itemIds((yield* readMix("a")).body)).toEqual([id(6), id(8)]);
        yield* setTime("2026-12-06T23:59:59.999Z");
        expect((yield* readMix("a")).body["weekStart"]).toBe("2026-11-30T00:00:00Z");
        yield* setTime("2026-12-14T00:00:00Z");
        expect((yield* readMix("a")).body["weekStart"]).toBe("2026-12-14T00:00:00Z");
        expect(itemIds((yield* readMix("a")).body)).toEqual([id(5)]);
      }),
    ),
  ));

test("applies play, catalogue and result caps before ranking and excludes plays outside the sample", () =>
  Effect.runPromise(
    withMix(({ readMix }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* track({ number: 1, tags: ["rock"], missing: true });
        yield* track({ number: 2, tags: ["jazz"] });
        yield* track({ number: 3, tags: ["jazz"], addedAt: "2026-12-01T00:00:00Z" });
        yield* track({ number: 4, tags: ["rock"], addedAt: "2026-12-01T00:00:00Z" });
        yield* track({ number: 5, tags: ["rock"] });
        yield* sql`WITH RECURSIVE seq(n) AS (SELECT 10 UNION ALL SELECT n + 1 FROM seq WHERE n < 2010)
      INSERT INTO tracks (id, title, duration_ms, path, format, added_at, updated_at)
      SELECT printf('00000000-0000-7000-8000-%012d', n), 'Bulk', 180001, '/private/bulk/' || n,
        'flac', '2026-11-20T00:00:00Z', ${added} FROM seq`;
        yield* sql`INSERT INTO track_tags (track_id, tag_id, created_at, updated_at)
      SELECT id, 'rock', ${added}, ${added} FROM tracks WHERE title = 'Bulk'`;
        yield* sql`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 1000)
      INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source, scrobbled, created_at)
      SELECT printf('s%04d', n), 'a', ${id(1)}, '2026-12-06T23:59:59.9992Z', 90000, 'web', 0, ${added} FROM seq`;
        yield* play({ number: 2, at: "2026-12-07T00:59:59.9991+01:00" });
        yield* play({ number: 4, at: "2026-11-10T00:00:00Z" });
        const selection = yield* readMix("a");
        expect(itemIds(selection.body)).toEqual(
          Array.from({ length: 30 }, (_, index) => id(index + 10)),
        );
        yield* sql`DELETE FROM track_tags WHERE track_id != ${id(1)} AND track_id != ${id(5)}`;
        expect((yield* readMix("a")).body).toEqual({
          state: "empty",
          weekStart: monday,
          reason: "no_candidate",
        });
      }),
    ),
  ));

test("retains at most 12 equally weighted tags by identifier", () =>
  Effect.runPromise(
    withMix(({ readMix }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* track({ number: 1, missing: true });
        yield* track({ number: 2 });
        yield* track({ number: 3 });
        yield* sql`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 13)
      INSERT INTO tags (id, facet_id, slug, name, created_at)
      SELECT printf('tag%02d', n), facets.id, printf('tag%02d', n), printf('tag%02d', n), ${added}
      FROM seq CROSS JOIN facets WHERE facets.key = 'genre'`;
        yield* sql`INSERT INTO track_tags (track_id, tag_id, created_at, updated_at)
      SELECT ${id(1)}, id, ${added}, ${added} FROM tags WHERE id GLOB 'tag*'
      UNION ALL SELECT ${id(2)}, 'tag13', ${added}, ${added}
      UNION ALL SELECT ${id(3)}, 'tag12', ${added}, ${added}`;
        yield* play({ number: 1, at: "2026-12-01T00:00:00Z" });
        expect(itemIds((yield* readMix("a")).body)).toEqual([id(3)]);
      }),
    ),
  ));

test("drops disliked tracks and counts loved ones twice, for the account that rated them", () =>
  Effect.runPromise(
    withMix(({ readMix }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rate = (input: { readonly number: number; readonly rating: number }) =>
          sql`INSERT INTO track_ratings (user_id, track_id, rating, updated_at)
            VALUES ('a', ${id(input.number)}, ${input.rating}, ${added})`;
        yield* track({ number: 1, tags: ["rock"] });
        yield* track({ number: 2, tags: ["jazz"] });
        yield* track({ number: 3, tags: ["calm"] });
        yield* track({ number: 4, tags: ["rock"] });
        yield* track({ number: 5, tags: ["jazz"] });
        yield* track({ number: 6, tags: ["calm"] });
        yield* track({ number: 7, tags: ["rock"] });
        for (const userId of ["a", "b"]) {
          for (const number of [1, 2, 3]) {
            yield* play({ number, at: "2026-12-01T00:00:00Z", userId });
          }
        }
        expect(itemIds((yield* readMix("a")).body)).toEqual([id(4), id(5), id(6), id(7)]);

        yield* rate({ number: 2, rating: 4 });
        yield* rate({ number: 3, rating: 2 });
        yield* rate({ number: 7, rating: 1 });
        expect(itemIds((yield* readMix("a")).body)).toEqual([id(5), id(4)]);
        expect(itemIds((yield* readMix("b")).body)).toEqual([id(4), id(5), id(6), id(7)]);
      }),
    ),
  ));

test("disliked tracks use up neither the listening sample nor the candidate pool", () =>
  Effect.runPromise(
    withMix(({ readMix }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const dislike = (from: number) =>
          sql`INSERT INTO track_ratings (user_id, track_id, rating, updated_at)
            SELECT 'a', id, 2, ${added} FROM tracks WHERE id >= ${id(from)}`;
        yield* track({ number: 1, tags: ["rock"], addedAt: "2026-08-01T00:00:00Z" });
        yield* track({ number: 2, tags: ["rock"], addedAt: "2026-08-01T00:00:00Z" });
        yield* track({ number: 3, tags: ["jazz"] });
        yield* dislike(3);
        yield* play({ number: 1, at: "2026-11-20T00:00:00Z" });
        yield* sql`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 1000)
          INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source, scrobbled, created_at)
          SELECT 'flood-' || n, 'a', ${id(3)}, '2026-12-01T00:00:00Z', 90001, 'web', 0, ${added} FROM seq`;
        expect(itemIds((yield* readMix("a")).body)).toEqual([id(2)]);

        yield* sql`WITH RECURSIVE seq(n) AS (SELECT 1000 UNION ALL SELECT n + 1 FROM seq WHERE n < 2999)
          INSERT INTO tracks (id, title, duration_ms, path, source_path, missing, format, added_at, updated_at)
          SELECT printf('00000000-0000-7000-8000-%012d', n), 'Flood', 180001, '/private/library/' || n,
            '/private/source/' || n, 0, 'flac', ${added}, ${added} FROM seq`;
        yield* dislike(1000);
        expect(itemIds((yield* readMix("a")).body)).toEqual([id(2)]);
      }),
    ),
  ));
