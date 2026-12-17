import { describe, expect, test } from "vitest";
import type { CompactTrack } from "./compact-track.ts";
import { DEFAULT_PRELOAD_AHEAD, decodePreloadAhead } from "./player-storage.ts";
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

  test("returns at least next N tracks in play order without exceeding queue end", () => {
    const selected = computePreloadWindow({
      queue: tracks,
      order: [0, 1, 2, 3, 4],
      cursor: 0,
      setting: { tracks: 2, minutes: 0 },
      isOffline: () => false,
    });
    expect(selected.map((track) => track.id)).toEqual(["t2", "t3"]);

    const nearEnd = computePreloadWindow({
      queue: tracks,
      order: [0, 1, 2, 3, 4],
      cursor: 3,
      setting: { tracks: 5, minutes: 0 },
      isOffline: () => false,
    });
    expect(nearEnd.map((track) => track.id)).toEqual(["t5"]);
  });

  test("respects shuffled order and excludes tracks already stored offline", () => {
    const selected = computePreloadWindow({
      queue: tracks,
      order: [0, 4, 2, 1, 3],
      cursor: 0,
      setting: { tracks: 3, minutes: 0 },
      isOffline: (id) => id === "t3",
    });
    expect(selected.map((track) => track.id)).toEqual(["t5", "t2"]);
  });

  test("covers N minutes of cumulative duration without copying offline tracks", () => {
    const selected = computePreloadWindow({
      queue: tracks,
      order: [0, 1, 2, 3, 4],
      cursor: 0,
      setting: { tracks: 0, minutes: 5 },
      isOffline: (id) => id === "t2",
    });
    expect(selected.map((track) => track.id)).toEqual(["t3"]);
  });

  test("OR condition extends the window until either track count or minutes is reached", () => {
    const shortTracks = [
      makeTrack("s1", 60_000),
      makeTrack("s2", 60_000),
      makeTrack("s3", 60_000),
      makeTrack("s4", 60_000),
      makeTrack("s5", 60_000),
      makeTrack("s6", 60_000),
      makeTrack("s7", 60_000),
      makeTrack("s8", 60_000),
    ];
    const fromShort = computePreloadWindow({
      queue: shortTracks,
      order: [0, 1, 2, 3, 4, 5, 6, 7],
      cursor: 0,
      setting: { tracks: 3, minutes: 5 },
      isOffline: () => false,
    });
    expect(fromShort.map((track) => track.id)).toEqual(["s2", "s3", "s4", "s5", "s6"]);

    const longTracks = [
      makeTrack("l1", 600_000),
      makeTrack("l2", 600_000),
      makeTrack("l3", 600_000),
      makeTrack("l4", 600_000),
      makeTrack("l5", 600_000),
    ];
    const fromLong = computePreloadWindow({
      queue: longTracks,
      order: [0, 1, 2, 3, 4],
      cursor: 0,
      setting: { tracks: 3, minutes: 5 },
      isOffline: () => false,
    });
    expect(fromLong.map((track) => track.id)).toEqual(["l2", "l3", "l4"]);
  });

  test("returns empty when both thresholds are zero or cursor is at end", () => {
    expect(
      computePreloadWindow({
        queue: tracks,
        order: [0, 1, 2],
        cursor: 0,
        setting: { tracks: 0, minutes: 0 },
        isOffline: () => false,
      }),
    ).toEqual([]);
    expect(
      computePreloadWindow({
        queue: tracks,
        order: [0, 1, 2],
        cursor: 2,
        setting: { tracks: 3, minutes: 5 },
        isOffline: () => false,
      }),
    ).toEqual([]);
  });
});

describe("decodePreloadAhead", () => {
  test("falls back to default 3 tracks and 5 minutes on corrupt, negative, or out-of-range values", () => {
    expect(decodePreloadAhead(null)).toEqual(DEFAULT_PRELOAD_AHEAD);
    expect(DEFAULT_PRELOAD_AHEAD).toEqual({ tracks: 3, minutes: 5 });
    expect(decodePreloadAhead("not-json")).toEqual(DEFAULT_PRELOAD_AHEAD);
    expect(decodePreloadAhead(JSON.stringify({ tracks: -1, minutes: 5 }))).toEqual(
      DEFAULT_PRELOAD_AHEAD,
    );
    expect(decodePreloadAhead(JSON.stringify({ tracks: 11, minutes: 5 }))).toEqual(
      DEFAULT_PRELOAD_AHEAD,
    );
    expect(decodePreloadAhead(JSON.stringify({ tracks: 3, minutes: 61 }))).toEqual(
      DEFAULT_PRELOAD_AHEAD,
    );
    expect(decodePreloadAhead(JSON.stringify({ tracks: 3, minutes: 5, extra: true }))).toEqual({
      tracks: 3,
      minutes: 5,
    });
    expect(decodePreloadAhead(JSON.stringify({ tracks: 0, minutes: 0 }))).toEqual({
      tracks: 0,
      minutes: 0,
    });
    expect(decodePreloadAhead(JSON.stringify({ tracks: 2, minutes: 15 }))).toEqual({
      tracks: 2,
      minutes: 15,
    });
  });

  test("migrates the legacy single-unit setting", () => {
    expect(decodePreloadAhead(JSON.stringify({ unit: "tracks", value: 3 }))).toEqual({
      tracks: 3,
      minutes: 0,
    });
    expect(decodePreloadAhead(JSON.stringify({ unit: "minutes", value: 15 }))).toEqual({
      tracks: 0,
      minutes: 15,
    });
    expect(decodePreloadAhead(JSON.stringify({ unit: "tracks", value: 0 }))).toEqual({
      tracks: 0,
      minutes: 0,
    });
  });
});
