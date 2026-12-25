import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "../http/app.ts";
import {
  asRecord,
  asStrictRecordArray,
  jsonRequest as request,
  readJsonObject,
  sessionCookie,
} from "../http/test-helpers.ts";

const at = "2026-01-01T00:00:00Z";
const id = (suffix: string): string => `00000000-0000-7000-8000-${suffix.padStart(12, "0")}`;

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
    (${id("1")}, 'Daft Punk', 'Daft Punk', ${at}, ${at}),
    (${id("2")}, 'Beyoncé', 'Beyonce', ${at}, ${at}),
    (${id("3")}, 'Punk Daft Tribute', 'Punk Daft Tribute', ${at}, ${at}),
    (${id("4")}, '!!!', '!!!', ${at}, ${at})`;
  yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
    (${id("10")}, 'Discovery', 'Discovery', ${at}, ${at}),
    (${id("11")}, 'Renaissance', 'Renaissance', ${at}, ${at})`;
  yield* sql`INSERT INTO album_artists (album_id, artist_id, position) VALUES
    (${id("10")}, ${id("1")}, 0),
    (${id("11")}, ${id("2")}, 0)`;
  yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, added_at, updated_at) VALUES
    (${id("100")}, 'One More Time', ${id("10")}, 1, 1000, '/lib/a.flac', 'flac', ${at}, ${at}),
    (${id("101")}, 'Cuff It', ${id("11")}, 1, 1000, '/lib/b.flac', 'flac', ${at}, ${at})`;
  yield* sql`INSERT INTO track_artists (track_id, artist_id, position) VALUES
    (${id("100")}, ${id("1")}, 0),
    (${id("101")}, ${id("2")}, 0)`;
  yield* sql`INSERT INTO tags (id, facet_id, slug, name, hidden, created_at) VALUES
    (${id("500")}, 'fct_genre', 'french-touch', 'French touch', 0, ${at}),
    (${id("501")}, 'fct_genre', 'french-hidden', 'French hidden', 1, ${at})`;
  yield* sql`INSERT INTO tag_aliases (tag_id, alias, created_at) VALUES (${id("500")}, 'filtered house', ${at})`;
  yield* sql`INSERT INTO track_tags (track_id, tag_id, created_at, updated_at) VALUES (${id("100")}, ${id("500")}, ${at}, ${at})`;
});

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
}

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-search-${randomUUID()}.db`);
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  await Effect.runPromise(Effect.provide(seed, databaseLayer({ filename })));
  const web = createWebHandler({ filename, secret: "test-secret" });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  return { handle: web.handler, dispose: web.dispose, filename, cookie: sessionCookie(setup) };
};

describe("library search", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    for (const suffix of ["", "-wal", "-shm"]) {
      await rm(`${app.filename}${suffix}`, { force: true });
    }
  });

  const search = async (query: string): Promise<Record<string, unknown>> =>
    readJsonObject(
      await app.handle(request("GET", `/api/v1/search?${query}`, { cookie: app.cookie })),
    );

  const namesOf = (list: unknown, field: string): ReadonlyArray<unknown> =>
    asStrictRecordArray(asRecord(list)["items"]).map((item) => item[field]);

  test("matches the last word as a prefix and ranks the closest artist first", async () => {
    const body = await search("q=daft%20pu");
    expect(namesOf(body["artists"], "name")).toEqual(["Daft Punk", "Punk Daft Tribute"]);
    expect(namesOf(body["albums"], "title")).toEqual(["Discovery"]);
    expect(namesOf(body["tracks"], "title")).toEqual(["One More Time"]);
    expect(body["topResult"]).toEqual({ type: "track", id: id("100") });
  });

  test("folds accents and prefers an exact artist as the top result", async () => {
    const body = await search("q=beyonce");
    expect(namesOf(body["artists"], "name")).toEqual(["Beyoncé"]);
    expect(namesOf(body["albums"], "title")).toEqual(["Renaissance"]);
    expect(body["topResult"]).toEqual({ type: "artist", id: id("2") });
  });

  test("prefers an album whose title equals the query", async () => {
    const body = await search("q=discovery");
    expect(body["topResult"]).toEqual({ type: "album", id: id("10") });
  });

  test("finds tags by name or alias and leaves hidden tags out", async () => {
    const byName = await search("q=french&types=tag");
    expect(namesOf(byName["tags"], "name")).toEqual(["French touch"]);
    expect(asRecord(byName["tags"])["total"]).toBe(1);
    const byAlias = await search("q=filtered&types=tag");
    expect(namesOf(byAlias["tags"], "name")).toEqual(["French touch"]);
    expect(byAlias["topResult"]).toEqual({ type: "tag", id: id("500") });
  });

  test("answers an empty result without a top result for punctuation only", async () => {
    const body = await search("q=%3F%3F");
    expect(asRecord(body["tracks"])["total"]).toBe(0);
    expect(body["topResult"]).toBeNull();
  });

  test("falls back to a substring match when no word matches", async () => {
    const fragment = await search("q=aft%20pun");
    expect(namesOf(fragment["artists"], "name")).toEqual(["Daft Punk"]);
    expect(namesOf(fragment["albums"], "title")).toEqual(["Discovery"]);
    expect(namesOf(fragment["tracks"], "title")).toEqual(["One More Time"]);
    const symbols = await search("q=!!!");
    expect(namesOf(symbols["artists"], "name")).toEqual(["!!!"]);
  });

  test("treats LIKE wildcards in the query as plain text", async () => {
    const body = await search("q=%25");
    expect(asRecord(body["artists"])["total"]).toBe(0);
    expect(asRecord(body["albums"])["total"]).toBe(0);
  });

  test("filters tracks, albums and artists by tag, facet, hashtag and combined text", async () => {
    const byTag = await search("q=tag%3Afrench-touch");
    expect(namesOf(byTag["tracks"], "title")).toEqual(["One More Time"]);
    expect(namesOf(byTag["albums"], "title")).toEqual(["Discovery"]);
    expect(namesOf(byTag["artists"], "name")).toEqual(["Daft Punk"]);

    const byHash = await search("q=%23french-touch");
    expect(namesOf(byHash["tracks"], "title")).toEqual(["One More Time"]);

    const byGenreAndText = await search("q=one%20genre%3Afrench-touch");
    expect(namesOf(byGenreAndText["tracks"], "title")).toEqual(["One More Time"]);

    const mismatchText = await search("q=cuff%20tag%3Afrench-touch");
    expect(namesOf(mismatchText["tracks"], "title")).toEqual([]);

    const negated = await search("q=-tag%3Afrench-touch");
    expect(namesOf(negated["tracks"], "title")).toEqual(["Cuff It"]);

    const orWithText = await search(
      `q=${encodeURIComponent("cuff tag:french-touch OR -tag:french-touch")}`,
    );
    expect(namesOf(orWithText["tracks"], "title")).toEqual(["Cuff It"]);

    const malformed = await search("q=bpm%3Anotanumber");
    expect(namesOf(malformed["tracks"], "title")).toEqual([]);
    expect(malformed["topResult"]).toBeNull();

    const untagged = await search("q=is%3Auntagged");
    expect(namesOf(untagged["tracks"], "title")).toEqual(["Cuff It"]);

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const user = (yield* sql<{ id: string }>`SELECT id FROM users LIMIT 1`)[0];
          const userId = user?.id ?? "";
          yield* sql`UPDATE tracks SET release_date = '2001-03-12' WHERE id = ${id("100")}`;
          yield* sql`INSERT INTO track_favorites (user_id, track_id, created_at) VALUES (${userId}, ${id("100")}, ${at})`;
          yield* sql`INSERT INTO track_ratings (user_id, track_id, rating, updated_at) VALUES (${userId}, ${id("100")}, 5, ${at})`;
        }),
        databaseLayer({ filename: app.filename }),
      ),
    );

    const fav = await search("q=is%3Afavorite");
    expect(namesOf(fav["tracks"], "title")).toEqual(["One More Time"]);

    const rated = await search("q=rating%3A%3E%3D4");
    expect(namesOf(rated["tracks"], "title")).toEqual(["One More Time"]);

    const ratedDirect = await search("q=rating%3E%3D4");
    expect(namesOf(ratedDirect["tracks"], "title")).toEqual(["One More Time"]);

    const byYear = await search("q=year%3A2001");
    expect(namesOf(byYear["tracks"], "title")).toEqual(["One More Time"]);
  });
});
