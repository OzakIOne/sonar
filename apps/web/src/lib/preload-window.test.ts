import { describe, expect, test } from "vitest";
import type { CompactTrack } from "./compact-track.ts";
import {
  DEFAULT_PRELOAD_AHEAD,
  decodePreloadAhead,
} from "./player-storage.ts";
import { computePreloadWindow } from "./preload-window.ts";

const makeTrack = (id: string, durationMs: number): CompactTrack => ({
  id,
  title: `Track ${id}`,
  albumId: "alb-1",
  albumTitle: "Album 1",
  coverId: null,
  artists: [{ id: "art-1", name: "Artist 1" }],
  durationMs,
});

describe("computePreloadWindow", () => {
  const tracks = [
    makeTrack("t1", 180_000),
    makeTrack("t2", 180_000),
    makeTrack("t3", 240_000),
    makeTrack("t4", 120_000),
    makeTrack("t5", 300_000),
  ];

  test("returns next N tracks in play order without exceeding queue end", () => {
    const selected = computePreloadWindow({
      queue: tracks,
      order: [0, 1, 2, 3, 4],
      cursor: 0,
      setting: { unit: "tracks", value: 2 },
      isOffline: () => false,
    });
    expect(selected.map((track) => track.id)).toEqual(["t2", "t3"]);

    const nearEnd = computePreloadWindow({
      queue: tracks,
      order: [0, 1, 2, 3, 4],
      cursor: 3,
      setting: { unit: "tracks", value: 5 },
      isOffline: () => false,
    });
    expect(nearEnd.map((track) => track.id)).toEqual(["t5"]);
  });

  test("respects shuffled order and excludes tracks already stored offline", () => {
    const selected = computePreloadWindow({
      queue: tracks,
      order: [0, 4, 2, 1, 3],
      cursor: 0,
      setting: { unit: "tracks", value: 3 },
      isOffline: (id) => id === "t3",
    });
    expect(selected.map((track) => track.id)).toEqual(["t5", "t2"]);
  });

  test("covers N minutes of cumulative duration without copying offline tracks", () => {
    const selected = computePreloadWindow({
      queue: tracks,
      order: [0, 1, 2, 3, 4],
      cursor: 0,
      setting: { unit: "minutes", value: 5 },
      isOffline: (id) => id === "t2",
    });
    expect(selected.map((track) => track.id)).toEqual(["t3"]);
  });

  test("returns empty when value is zero or cursor is at end", () => {
    expect(
      computePreloadWindow({
        queue: tracks,
        order: [0, 1, 2],
        cursor: 0,
        setting: { unit: "tracks", value: 0 },
        isOffline: () => false,
      }),
    ).toEqual([]);
    expect(
      computePreloadWindow({
        queue: tracks,
        order: [0, 1, 2],
        cursor: 2,
        setting: { unit: "tracks", value: 3 },
        isOffline: () => false,
      }),
    ).toEqual([]);
  });
});

describe("decodePreloadAhead", () => {
  test("falls back to default 3 tracks on corrupt, negative, or out-of-range values", () => {
    expect(decodePreloadAhead(null)).toEqual(DEFAULT_PRELOAD_AHEAD);
    expect(decodePreloadAhead("not-json")).toEqual(DEFAULT_PRELOAD_AHEAD);
    expect(decodePreloadAhead(JSON.stringify({ unit: "tracks", value: -1 }))).toEqual(
      DEFAULT_PRELOAD_AHEAD,
    );
    expect(decodePreloadAhead(JSON.stringify({ unit: "tracks", value: 11 }))).toEqual(
      DEFAULT_PRELOAD_AHEAD,
    );
    expect(decodePreloadAhead(JSON.stringify({ unit: "minutes", value: 61 }))).toEqual(
      DEFAULT_PRELOAD_AHEAD,
    );
    expect(decodePreloadAhead(JSON.stringify({ unit: "hours", value: 2 }))).toEqual(
      DEFAULT_PRELOAD_AHEAD,
    );
    expect(decodePreloadAhead(JSON.stringify({ unit: "tracks", value: 2.5 }))).toEqual(
      DEFAULT_PRELOAD_AHEAD,
    );
    expect(decodePreloadAhead(JSON.stringify({ unit: "tracks", value: 0 }))).toEqual({
      unit: "tracks",
      value: 0,
    });
    expect(decodePreloadAhead(JSON.stringify({ unit: "minutes", value: 15 }))).toEqual({
      unit: "minutes",
      value: 15,
    });
  });
});
