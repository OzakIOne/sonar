import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DownloadDb } from "./database.ts";

const withDb = async <A>(effect: Effect.Effect<A, unknown, DownloadDb>): Promise<A> => {
  const directory = await mkdtemp(join(tmpdir(), "streamrip-db-"));
  try {
    return await Effect.runPromise(
      Effect.provide(effect, DownloadDb.Live(join(directory, "downloads.db"))),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

describe("DownloadDb", () => {
  it("records and reports downloaded tracks", async () => {
    const result = await withDb(
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        const before = yield* db.isDownloaded("abc");
        yield* db.markDownloaded("abc");
        const after = yield* db.isDownloaded("abc");
        yield* db.removeDownloaded("abc");
        const removed = yield* db.isDownloaded("abc");
        return { before, after, removed };
      }),
    );
    expect(result).toEqual({ before: false, after: true, removed: false });
  });

  it("lists, replaces and clears failed downloads", async () => {
    const result = await withDb(
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        yield* db.markFailed("qobuz", "track", "1");
        yield* db.markFailed("tidal", "album", "2");
        yield* db.markFailed("tidal", "track", "1");
        const listed = yield* db.listFailed;
        yield* db.removeFailed("2");
        const afterRemove = yield* db.listFailed;
        yield* db.clearFailed;
        const afterClear = yield* db.listFailed;
        return { listed, afterRemove, afterClear };
      }),
    );
    expect(result.listed).toEqual([
      { source: "tidal", mediaType: "track", id: "1" },
      { source: "tidal", mediaType: "album", id: "2" },
    ]);
    expect(result.afterRemove).toEqual([{ source: "tidal", mediaType: "track", id: "1" }]);
    expect(result.afterClear).toHaveLength(0);
  });

  it("clears downloaded ids", async () => {
    const listed = await withDb(
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        yield* db.markDownloaded("a");
        yield* db.markDownloaded("b");
        yield* db.clearDownloaded;
        return yield* db.listDownloaded;
      }),
    );
    expect(listed).toHaveLength(0);
  });

  it("disables every operation in the Disabled layer", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          yield* db.markDownloaded("a");
          yield* db.markFailed("qobuz", "track", "b");
          return { downloaded: yield* db.listDownloaded, failed: yield* db.listFailed };
        }),
        DownloadDb.Disabled,
      ),
    );
    expect(result).toEqual({ downloaded: [], failed: [] });
  });
});
