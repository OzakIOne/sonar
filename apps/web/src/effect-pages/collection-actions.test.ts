import { Effect, Random } from "effect";
import { expect, test } from "vitest";
import { OfflineDownloadError, OfflineLockedError } from "../lib/offline.ts";
import {
  buildCollectionRadio,
  downloadSeries,
  isCollectionOffline,
} from "./collection-commands.ts";
import { ApiFailure } from "./queries.ts";

test("a collection counts as offline only when every track is kept", () => {
  expect(isCollectionOffline({ trackIds: ["a", "b"], offlineIds: ["a", "b", "c"] })).toBe(true);
  expect(isCollectionOffline({ trackIds: ["a", "b"], offlineIds: ["a"] })).toBe(false);
  expect(isCollectionOffline({ trackIds: [], offlineIds: ["a"] })).toBe(false);
});

const compact = (id: string) => ({
  id,
  title: id,
  albumId: "a1",
  albumTitle: "NB",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  durationMs: 1000,
});

const ids = (list: ReadonlyArray<{ readonly id: string }>) => list.map((item) => item.id);

test("collection radio interleaves similar tracks and starts on a collection track", async () => {
  const collection = ["c1", "c2", "c3"].map(compact);
  const radio = await Effect.runPromise(
    buildCollectionRadio({
      tracks: collection,
      similarTo: (seed) => Effect.succeed([compact(`${seed.id}-x`), compact("shared")]),
    }).pipe(Random.withSeed(7)),
  );
  if (radio.kind !== "started") throw new Error(`unexpected ${radio.kind}`);
  expect(ids(collection)).toContain(radio.queue[0]?.id);
  expect(ids(radio.queue)).toEqual(expect.arrayContaining(["c1-x", "c2-x", "c3-x", "shared"]));
  expect(new Set(ids(radio.queue)).size).toBe(radio.queue.length);
});

test("collection radio falls back to the shuffled collection, and fails when every lookup fails", async () => {
  const collection = ["c1", "c2"].map(compact);
  const unrelated = await Effect.runPromise(
    buildCollectionRadio({ tracks: collection, similarTo: () => Effect.succeed([]) }).pipe(
      Random.withSeed(1),
    ),
  );
  expect(unrelated.kind).toBe("unrelated");
  const failed = await Effect.runPromise(
    buildCollectionRadio({
      tracks: collection,
      similarTo: () =>
        Effect.fail(new ApiFailure({ code: "offline", detail: "offline", status: 0 })),
    }),
  );
  expect(failed.kind).toBe("failed");
  const empty = await Effect.runPromise(
    buildCollectionRadio({ tracks: [], similarTo: () => Effect.succeed([]) }),
  );
  expect(empty.kind).toBe("failed");
});

test("download series skips kept tracks, runs one at a time and counts failures", async () => {
  const started: Array<string> = [];
  let running = 0;
  const series = await Effect.runPromise(
    downloadSeries({
      tracks: ["a", "b", "c", "d"].map(compact),
      isDownloaded: (trackId) => trackId === "a",
      download: (track) =>
        Effect.gen(function* () {
          running += 1;
          expect(running).toBe(1);
          started.push(track.id);
          yield* Effect.yieldNow;
          running -= 1;
          if (track.id === "c") {
            return yield* new OfflineDownloadError({ status: 500, detail: "boom" });
          }
        }),
    }),
  );
  expect(started).toEqual(["b", "c", "d"]);
  expect(series).toEqual({ saved: 2, failed: 1, locked: false });
});

test("download series stops as soon as the offline cache is locked", async () => {
  const started: Array<string> = [];
  const series = await Effect.runPromise(
    downloadSeries({
      tracks: ["a", "b", "c"].map(compact),
      isDownloaded: () => false,
      download: (track) => {
        started.push(track.id);
        return track.id === "b" ? Effect.fail(new OfflineLockedError()) : Effect.void;
      },
    }),
  );
  expect(started).toEqual(["a", "b"]);
  expect(series).toEqual({ saved: 1, failed: 0, locked: true });
});
