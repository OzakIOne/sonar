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
  asStrictRecordArray as asRecords,
  jsonRequest as request,
  readJsonObject,
  sessionCookie,
} from "./test-helpers.ts";

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
}

const seed = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000001', 'Étienne', 'Etienne', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000002', 'Nekfeu', 'Nekfeu', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO albums (id, title, sort_title, year, release_date, release_type, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', 2023, '2023-05-21', 'album', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO album_artists (album_id, artist_id, position, role) VALUES
      ('00000000-0000-7000-8000-000000000010', '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, track_no, disc_no, duration_ms, path, format, added_at, updated_at, size_bytes) VALUES
      ('00000000-0000-7000-8000-000000000100', 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 1, 1, 1000, '/tmp/a.flac', 'flac', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 100),
      ('00000000-0000-7000-8000-000000000101', 'Soleil', '00000000-0000-7000-8000-000000000010', 2, 1, 2000, '/tmp/b.flac', 'flac', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 200)`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      ('00000000-0000-7000-8000-000000000100', '00000000-0000-7000-8000-000000000001', 0, 'primary'),
      ('00000000-0000-7000-8000-000000000101', '00000000-0000-7000-8000-000000000001', 0, 'primary'),
      ('00000000-0000-7000-8000-000000000101', '00000000-0000-7000-8000-000000000002', 1, 'featured')`;
  });

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-library-${randomUUID()}.db`);
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  await Effect.runPromise(Effect.provide(seed(), databaseLayer({ filename })));
  const web = createWebHandler({ filename, secret: "test-secret" });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  return { handle: web.handler, dispose: web.dispose, filename, cookie: sessionCookie(setup) };
};

describe("library read API", () => {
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

  test("requires a session", async () => {
    const response = await app.handle(request("GET", "/api/v1/tracks"));
    expect(response.status).toBe(401);
  });

  test("lists artists with counts and accent-insensitive search", async () => {
    const all = await app.handle(request("GET", "/api/v1/artists", { cookie: app.cookie }));
    const body = await readJsonObject(all);
    expect(body["total"]).toBe(2);
    const items = body["items"];
    expect(Array.isArray(items)).toBe(true);

    const filtered = await app.handle(
      request("GET", "/api/v1/artists?q=etienne", { cookie: app.cookie }),
    );
    const filteredBody = await readJsonObject(filtered);
    expect(filteredBody["total"]).toBe(1);
    expect(asRecords(filteredBody["items"])[0]?.["name"]).toBe("Étienne");
  });

  test("lists albums with computed counts and artists", async () => {
    const response = await app.handle(request("GET", "/api/v1/albums", { cookie: app.cookie }));
    const body = await readJsonObject(response);
    const items = asRecords(body["items"]);
    expect(items[0]).toMatchObject({ title: "Nuit Blanche", trackCount: 2, durationMs: 3000 });
    expect(asRecords(items[0]?.["artists"])[0]?.["name"]).toBe("Étienne");
  });

  test("returns album detail with ordered tracks", async () => {
    const response = await app.handle(
      request("GET", "/api/v1/albums/00000000-0000-7000-8000-000000000010", { cookie: app.cookie }),
    );
    const body = await readJsonObject(response);
    const tracks = asRecords(body["tracks"]);
    expect(tracks).toHaveLength(2);
    expect(tracks[0]?.["title"]).toBe("Nuit Blanche");
  });

  test("paginates, sorts and validates track queries", async () => {
    const page = await app.handle(
      request("GET", "/api/v1/tracks?limit=1&sort=title", { cookie: app.cookie }),
    );
    const pageBody = await readJsonObject(page);
    expect(pageBody["total"]).toBe(2);
    expect(asRecords(pageBody["items"]).length).toBe(1);
    expect(asRecords(pageBody["items"])[0]?.["title"]).toBe("Nuit Blanche");

    const tooLarge = await app.handle(
      request("GET", "/api/v1/tracks?limit=500", { cookie: app.cookie }),
    );
    expect(tooLarge.status).toBe(422);
    expect(await readJsonObject(tooLarge)).toMatchObject({ code: "invalid_limit" });

    const badSort = await app.handle(
      request("GET", "/api/v1/tracks?sort=bogus", { cookie: app.cookie }),
    );
    expect(badSort.status).toBe(422);
    expect(await readJsonObject(badSort)).toMatchObject({ code: "invalid_sort" });

    const prototypeSort = await app.handle(
      request("GET", "/api/v1/tracks?sort=toString", { cookie: app.cookie }),
    );
    expect(prototypeSort.status).toBe(422);
    expect(await readJsonObject(prototypeSort)).toMatchObject({ code: "invalid_sort" });

    const punctuation = await app.handle(
      request("GET", "/api/v1/tracks?q=%21%21%21", { cookie: app.cookie }),
    );
    expect(punctuation.status).toBe(200);
    expect((await readJsonObject(punctuation))["total"]).toBe(0);
  });

  test("hides missing tracks from library lists while keeping direct access", async () => {
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, missing, added_at, updated_at)
            VALUES ('00000000-0000-7000-8000-000000000300', 'Disparue',
              '00000000-0000-7000-8000-000000000010', 1000, '/tmp/missing.flac', 'flac', 1,
              '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
        }),
        databaseLayer({ filename: app.filename }),
      ),
    );

    const list = await app.handle(request("GET", "/api/v1/tracks", { cookie: app.cookie }));
    const body = await readJsonObject(list);
    expect(body["total"]).toBe(2);
    expect(asRecords(body["items"]).map((item) => item["title"])).not.toContain("Disparue");

    const direct = await app.handle(
      request("GET", "/api/v1/tracks/00000000-0000-7000-8000-000000000300", {
        cookie: app.cookie,
      }),
    );
    expect(direct.status).toBe(200);
    expect((await readJsonObject(direct))["title"]).toBe("Disparue");
  });

  test("reads one track and reports unknown ids", async () => {
    const found = await app.handle(
      request("GET", "/api/v1/tracks/00000000-0000-7000-8000-000000000101", {
        cookie: app.cookie,
      }),
    );
    const body = await readJsonObject(found);
    expect(body).toMatchObject({ title: "Soleil", albumTitle: "Nuit Blanche", playCount: 0 });
    expect(asRecords(body["artists"]).length).toBe(2);

    const missing = await app.handle(
      request("GET", "/api/v1/tracks/00000000-0000-7000-8000-000000000999", {
        cookie: app.cookie,
      }),
    );
    expect(missing.status).toBe(404);
    expect(await readJsonObject(missing)).toMatchObject({ code: "track_not_found" });
  });

  test("searches tracks, albums and artists", async () => {
    const response = await app.handle(
      request("GET", "/api/v1/search?q=nuit", { cookie: app.cookie }),
    );
    const body = await readJsonObject(response);
    expect(asRecord(body["tracks"])["total"]).toBe(1);
    expect(asRecord(body["albums"])["total"]).toBe(1);

    const accent = await app.handle(
      request("GET", "/api/v1/search?q=etienne&types=artist", { cookie: app.cookie }),
    );
    const accentBody = await readJsonObject(accent);
    expect(asRecord(accentBody["artists"])["total"]).toBe(1);
  });

  test("sorts by the primary credit, not the first name alphabetically", async () => {
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
            ('00000000-0000-7000-8000-000000000003', 'Zola', 'Zola', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
            ('00000000-0000-7000-8000-000000000004', 'Aaron', 'Aaron', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
          yield* sql`INSERT INTO tracks (id, title, track_no, duration_ms, path, format, added_at, updated_at) VALUES
            ('00000000-0000-7000-8000-000000000200', 'Feu', 1, 1000, '/tmp/c.flac', 'flac', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z'),
            ('00000000-0000-7000-8000-000000000201', 'Neige', 1, 1000, '/tmp/d.flac', 'flac', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z')`;
          yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
            ('00000000-0000-7000-8000-000000000200', '00000000-0000-7000-8000-000000000003', 0, 'primary'),
            ('00000000-0000-7000-8000-000000000200', '00000000-0000-7000-8000-000000000004', 1, 'featured'),
            ('00000000-0000-7000-8000-000000000201', '00000000-0000-7000-8000-000000000002', 0, 'primary')`;
        }),
        databaseLayer({ filename: app.filename }),
      ),
    );

    const titles = async (sort: string): Promise<ReadonlyArray<unknown>> => {
      const response = await app.handle(
        request("GET", `/api/v1/tracks?sort=${sort}`, { cookie: app.cookie }),
      );
      return asRecords((await readJsonObject(response))["items"]).map((item) => item["title"]);
    };

    const ascending = await titles("artist");
    expect(ascending.indexOf("Feu")).toBe(ascending.indexOf("Neige") + 1);

    const descending = await titles("-artist");
    expect(descending.indexOf("Feu")).toBe(descending.indexOf("Neige") - 1);
  });

  test("gives every paginated sort a unique tie-break", async () => {
    const ids = Array.from(
      { length: 40 },
      (_, index) => `00000000-0000-7000-8000-${String(index).padStart(12, "0")}`,
    );
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          for (const [index, id] of ids.entries()) {
            yield* sql`INSERT INTO tracks (id, title, track_no, duration_ms, path, format, added_at, updated_at)
              VALUES (${id}, 'Boucle', ${index}, 1000, ${`/tmp/loop-${index}.flac`}, 'flac', '2026-03-01T00:00:00Z', '2026-03-01T00:00:00Z')`;
          }
        }),
        databaseLayer({ filename: app.filename }),
      ),
    );

    const pageIds = async (sort: string, offset: number): Promise<ReadonlyArray<string>> => {
      const response = await app.handle(
        request("GET", `/api/v1/tracks?sort=${sort}&limit=20&offset=${offset}`, {
          cookie: app.cookie,
        }),
      );
      const body = await readJsonObject(response);
      expect(body["total"]).toBe(42);
      return asRecords(body["items"]).map((item) => String(item["id"]));
    };

    for (const sort of ["addedAt", "-addedAt", "playCount", "title"]) {
      const collected: string[] = [];
      for (const offset of [0, 20, 40]) {
        collected.push(...(await pageIds(sort, offset)));
      }
      expect(collected).toHaveLength(42);
      expect(new Set(collected).size).toBe(42);
    }
  });
});
