import { describe, expect, it } from "vitest";
import { Effect, Logger } from "effect";
import { SqlClient } from "effect/sql";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DownloadDb, type DownloadKey } from "./database.ts";

const trackKey = (source: DownloadKey["source"], id: string): DownloadKey => ({
  source,
  mediaType: "track",
  id,
});

const withTempDb = async <A>(body: (dbPath: string) => Promise<A>): Promise<A> => {
  const directory = await mkdtemp(join(tmpdir(), "streamrip-db-"));
  try {
    return await body(join(directory, "downloads.db"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const withDb = <A, E>(dbPath: string, effect: Effect.Effect<A, E, DownloadDb>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, DownloadDb.Live(dbPath)));

const openDb = (dbPath: string) =>
  Effect.provide(
    Effect.flatMap(DownloadDb, () => Effect.void),
    DownloadDb.Live(dbPath),
  );

const withSql = <A, E>(
  dbPath: string,
  body: (sql: SqlClient.SqlClient) => Effect.Effect<A, E>,
): Promise<A> =>
  Effect.runPromise(
    Effect.provide(
      Effect.flatMap(SqlClient.SqlClient, body),
      SqliteClient.layer({ filename: dbPath }),
    ),
  );

const userVersion = async (dbPath: string): Promise<ReadonlyArray<unknown>> =>
  (await withSql(dbPath, (sql) => sql`PRAGMA user_version`)).map((row) => row["user_version"]);

const tableNames = async (dbPath: string): Promise<ReadonlyArray<unknown>> =>
  (
    await withSql(
      dbPath,
      (sql) => sql`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
    )
  ).map((row) => row["name"]);

const tableInfo = async (dbPath: string, table: string) =>
  withSql(dbPath, (sql) => sql`PRAGMA table_info(${sql.literal(table)})`);

const columnNames = async (dbPath: string, table: string): Promise<ReadonlyArray<unknown>> =>
  (await tableInfo(dbPath, table)).map((row) => row["name"]);

const idsIn = async (dbPath: string, table: string): Promise<ReadonlyArray<unknown>> =>
  (await withSql(dbPath, (sql) => sql`SELECT id FROM ${sql(table)} ORDER BY id`)).map(
    (row) => row["id"],
  );

const seedV0 = (dbPath: string) =>
  withSql(dbPath, (sql) =>
    Effect.gen(function* () {
      yield* sql`CREATE TABLE downloads (id TEXT PRIMARY KEY)`;
      yield* sql`INSERT INTO downloads (id) VALUES ('abc')`;
      yield* sql`CREATE TABLE failed_downloads (
        source TEXT NOT NULL,
        media_type TEXT NOT NULL,
        id TEXT PRIMARY KEY NOT NULL
      )`;
      yield* sql`INSERT INTO failed_downloads (source, media_type, id) VALUES ('qobuz', 'track', '7')`;
    }),
  );

describe("DownloadDb", () => {
  it("records and forgets a downloaded track", async () => {
    await withTempDb(async (dbPath) => {
      const result = await withDb(
        dbPath,
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          const track = trackKey("qobuz", "abc");
          const before = yield* db.isDownloaded(track);
          yield* db.markDownloaded(track);
          const after = yield* db.isDownloaded(track);
          yield* db.removeDownloaded(track);
          return { before, after, removed: yield* db.isDownloaded(track) };
        }),
      );
      expect(result).toEqual({ before: false, after: true, removed: false });
    });
  });

  it("keeps a Qobuz and a Tidal track that share an id apart", async () => {
    await withTempDb(async (dbPath) => {
      const result = await withDb(
        dbPath,
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          const qobuz = trackKey("qobuz", "123");
          const tidal = trackKey("tidal", "123");
          yield* db.markDownloaded(qobuz);
          yield* db.markDownloaded(tidal);
          const downloaded = yield* Effect.all([db.isDownloaded(qobuz), db.isDownloaded(tidal)]);
          const listed = yield* db.listDownloaded;
          yield* db.removeDownloaded(qobuz);
          const afterRemove = yield* Effect.all([db.isDownloaded(qobuz), db.isDownloaded(tidal)]);
          return { downloaded, listed, afterRemove };
        }),
      );
      expect(result.downloaded).toEqual([true, true]);
      expect(result.listed).toEqual([
        { source: "qobuz", mediaType: "track", id: "123" },
        { source: "tidal", mediaType: "track", id: "123" },
      ]);
      expect(result.afterRemove).toEqual([false, true]);
    });
  });

  it("lists, removes and clears failed downloads per provider", async () => {
    await withTempDb(async (dbPath) => {
      const result = await withDb(
        dbPath,
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          const qobuzTrack = trackKey("qobuz", "1");
          yield* db.markFailed(qobuzTrack);
          yield* db.markFailed(qobuzTrack);
          yield* db.markFailed({ source: "tidal", mediaType: "album", id: "2" });
          yield* db.markFailed(trackKey("tidal", "1"));
          const listed = yield* db.listFailed;
          yield* db.removeFailed({ source: "tidal", mediaType: "album", id: "2" });
          const afterRemove = yield* db.listFailed;
          yield* db.clearFailed;
          return { listed, afterRemove, afterClear: yield* db.listFailed };
        }),
      );
      expect(result.listed).toEqual([
        { source: "qobuz", mediaType: "track", id: "1" },
        { source: "tidal", mediaType: "album", id: "2" },
        { source: "tidal", mediaType: "track", id: "1" },
      ]);
      expect(result.afterRemove).toEqual([
        { source: "qobuz", mediaType: "track", id: "1" },
        { source: "tidal", mediaType: "track", id: "1" },
      ]);
      expect(result.afterClear).toHaveLength(0);
    });
  });

  it("counts the failed rows it deletes", async () => {
    await withTempDb(async (dbPath) => {
      const result = await withDb(
        dbPath,
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          const key = trackKey("qobuz", "1");
          yield* db.markFailed(key);
          const first = yield* db.removeFailed(key);
          const second = yield* db.removeFailed(key);
          return { first, second, listed: yield* db.listFailed };
        }),
      );
      expect(result).toEqual({ first: 1, second: 0, listed: [] });
    });
  });

  it("clears downloaded keys", async () => {
    await withTempDb(async (dbPath) => {
      const listed = await withDb(
        dbPath,
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          yield* db.markDownloaded(trackKey("qobuz", "a"));
          yield* db.markDownloaded(trackKey("tidal", "b"));
          yield* db.clearDownloaded;
          return yield* db.listDownloaded;
        }),
      );
      expect(listed).toHaveLength(0);
    });
  });

  it("disables every operation in the Disabled layer", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          yield* db.markDownloaded(trackKey("qobuz", "a"));
          yield* db.markFailed(trackKey("tidal", "b"));
          yield* db.removeDownloaded(trackKey("qobuz", "a"));
          yield* db.removeFailed(trackKey("tidal", "b"));
          return { downloaded: yield* db.listDownloaded, failed: yield* db.listFailed };
        }),
        DownloadDb.Disabled,
      ),
    );
    expect(result).toEqual({ downloaded: [], failed: [] });
  });

  it("migrates a v0 database to v1 and keeps every row", async () => {
    await withTempDb(async (dbPath) => {
      await seedV0(dbPath);

      const result = await withDb(
        dbPath,
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          return {
            downloaded: yield* db.listDownloaded,
            attributed: yield* db.isDownloaded(trackKey("qobuz", "abc")),
            failed: yield* db.listFailed,
          };
        }),
      );

      expect(result.downloaded).toEqual([]);
      expect(result.attributed).toBe(false);
      expect(result.failed).toEqual([{ source: "qobuz", mediaType: "track", id: "7" }]);
      expect(await userVersion(dbPath)).toEqual([1]);
      expect(await tableNames(dbPath)).toEqual([
        "downloads",
        "downloads_v0_legacy",
        "failed_downloads",
      ]);
      expect(await idsIn(dbPath, "downloads_v0_legacy")).toEqual(["abc"]);
      expect(await tableInfo(dbPath, "downloads")).toEqual([
        { cid: 0, name: "source", type: "TEXT", notnull: 1, dflt_value: null, pk: 1 },
        { cid: 1, name: "media_type", type: "TEXT", notnull: 1, dflt_value: null, pk: 2 },
        { cid: 2, name: "id", type: "TEXT", notnull: 1, dflt_value: null, pk: 3 },
      ]);
      expect(await tableInfo(dbPath, "failed_downloads")).toEqual([
        { cid: 0, name: "source", type: "TEXT", notnull: 1, dflt_value: null, pk: 1 },
        { cid: 1, name: "media_type", type: "TEXT", notnull: 1, dflt_value: null, pk: 2 },
        { cid: 2, name: "id", type: "TEXT", notnull: 1, dflt_value: null, pk: 3 },
      ]);
    });
  });

  it("quarantines the v0 rows it cannot attribute and logs how many", async () => {
    await withTempDb(async (dbPath) => {
      await seedV0(dbPath);

      const messages: string[] = [];
      const collector = Logger.make<unknown, void>((options) => {
        messages.push(String(options.message));
      });

      const quarantined = await Effect.runPromise(
        Effect.flatMap(DownloadDb, (db) => db.listQuarantined).pipe(
          Effect.provide(DownloadDb.Live(dbPath)),
          Effect.provide(Logger.layer([collector])),
        ),
      );

      expect(quarantined).toEqual(["abc"]);
      expect(messages.filter((message) => message.includes("downloads_v0_legacy"))).toHaveLength(1);
      expect(messages.some((message) => message.includes("1 row"))).toBe(true);
    });
  });

  it("leaves a v0 database untouched when a migration statement fails", async () => {
    await withTempDb(async (dbPath) => {
      await withSql(dbPath, (sql) =>
        Effect.gen(function* () {
          yield* sql`CREATE TABLE downloads (id TEXT PRIMARY KEY)`;
          yield* sql`INSERT INTO downloads (id) VALUES ('abc')`;
          yield* sql`CREATE TABLE failed_downloads (source TEXT, media_type TEXT, id TEXT PRIMARY KEY)`;
          yield* sql`INSERT INTO failed_downloads (source, media_type, id) VALUES ('qobuz', 'track', '7')`;
          yield* sql`INSERT INTO failed_downloads (source, media_type, id) VALUES (NULL, 'track', '8')`;
        }),
      );

      const error = await Effect.runPromise(Effect.flip(openDb(dbPath)));

      expect(error).toMatchObject({ _tag: "DownloadDbError", operation: "migrate" });
      expect(await userVersion(dbPath)).toEqual([0]);
      expect(await tableNames(dbPath)).toEqual(["downloads", "failed_downloads"]);
      expect(await columnNames(dbPath, "downloads")).toEqual(["id"]);
      expect(await columnNames(dbPath, "failed_downloads")).toEqual(["source", "media_type", "id"]);
      expect(await idsIn(dbPath, "downloads")).toEqual(["abc"]);
      expect(await idsIn(dbPath, "failed_downloads")).toEqual(["7", "8"]);
    });
  });

  it("runs the migration only once, keyed by user_version", async () => {
    await withTempDb(async (dbPath) => {
      await withSql(dbPath, (sql) =>
        Effect.gen(function* () {
          yield* sql`PRAGMA user_version = 1`;
          yield* sql`CREATE TABLE downloads (id TEXT PRIMARY KEY)`;
          yield* sql`INSERT INTO downloads (id) VALUES ('abc')`;
        }),
      );

      await Effect.runPromise(openDb(dbPath));

      expect(await userVersion(dbPath)).toEqual([1]);
      expect(await tableNames(dbPath)).toEqual(["downloads"]);
      expect(await columnNames(dbPath, "downloads")).toEqual(["id"]);
      expect(await idsIn(dbPath, "downloads")).toEqual(["abc"]);
    });
  });

  it("refuses a database written by a newer schema version", async () => {
    await withTempDb(async (dbPath) => {
      await withSql(dbPath, (sql) => sql`PRAGMA user_version = 7`);

      const error = await Effect.runPromise(Effect.flip(openDb(dbPath)));

      expect(error).toMatchObject({ _tag: "DownloadDbError", operation: "migrate" });
      expect(await userVersion(dbPath)).toEqual([7]);
      expect(await tableNames(dbPath)).toEqual([]);
    });
  });
});
