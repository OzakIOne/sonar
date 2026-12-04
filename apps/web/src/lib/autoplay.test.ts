import { expect, test } from "vitest";
import {
  AUTOPLAY_BATCH,
  AUTOPLAY_MAX_SEEDS,
  autoplaySeeds,
  freshCandidates,
  shouldExtendQueue,
  type AutoplayTrigger,
} from "./autoplay.ts";

const lastTrackPlaying: AutoplayTrigger = {
  enabled: true,
  playing: true,
  repeat: "off",
  sleepUntilTrackEnd: false,
  offlinePlayback: false,
  cursor: 2,
  orderLength: 3,
};

test("extends the queue once the last track plays", () => {
  expect(shouldExtendQueue(lastTrackPlaying)).toBe(true);
});

test("waits while tracks remain after the current one", () => {
  expect(shouldExtendQueue({ ...lastTrackPlaying, cursor: 1 })).toBe(false);
});

test("never extends when disabled, paused, repeating, sleeping or offline", () => {
  expect(shouldExtendQueue({ ...lastTrackPlaying, enabled: false })).toBe(false);
  expect(shouldExtendQueue({ ...lastTrackPlaying, playing: false })).toBe(false);
  expect(shouldExtendQueue({ ...lastTrackPlaying, repeat: "all" })).toBe(false);
  expect(shouldExtendQueue({ ...lastTrackPlaying, repeat: "one" })).toBe(false);
  expect(shouldExtendQueue({ ...lastTrackPlaying, sleepUntilTrackEnd: true })).toBe(false);
  expect(shouldExtendQueue({ ...lastTrackPlaying, offlinePlayback: true })).toBe(false);
  expect(shouldExtendQueue({ ...lastTrackPlaying, cursor: -1, orderLength: 0 })).toBe(false);
});

test("seeds start from the current track and walk back without duplicates", () => {
  expect(autoplaySeeds(["a", "b", "a", "c", "d", "e"])).toEqual(["e", "d", "c", "a"]);
  expect(autoplaySeeds(["a", "b", "a", "c", "d", "e"])).toHaveLength(AUTOPLAY_MAX_SEEDS);
  expect(autoplaySeeds([])).toEqual([]);
});

test("keeps only tracks absent from the queue, once, up to one batch", () => {
  const candidates = Array.from({ length: 30 }, (_, index) => ({ id: `t${index % 15}` }));
  const picked = freshCandidates({ queuedIds: new Set(["t0", "t1"]), candidates });
  expect(picked.map((track) => track.id)).toEqual([
    "t2",
    "t3",
    "t4",
    "t5",
    "t6",
    "t7",
    "t8",
    "t9",
    "t10",
    "t11",
  ]);
  expect(picked).toHaveLength(AUTOPLAY_BATCH);
});

test("returns nothing when every candidate is already queued", () => {
  expect(freshCandidates({ queuedIds: new Set(["a"]), candidates: [{ id: "a" }] })).toEqual([]);
});
