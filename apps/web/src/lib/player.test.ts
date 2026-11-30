import { expect, test } from "vitest";
import type { Track } from "@sonar/api-client";
import {
  advance,
  clearQueue,
  cycleRate,
  cycleRepeat,
  enqueue,
  enqueueNext,
  jumpTo,
  next,
  playQueue,
  player,
  previous,
  removeAt,
  setRate,
  setVolume,
  toggleMute,
  toggleShuffle,
} from "./player.ts";

const track = (id: string, title: string): Track =>
  ({
    id,
    title,
    albumId: "album-1",
    albumTitle: "Nuit Blanche",
    artists: [{ id: "artist-1", name: "QB9" }],
    trackNo: 1,
    discNo: null,
    durationMs: 1000,
    bitRate: null,
    sampleRate: null,
    channels: null,
    format: "flac",
    isrc: null,
    mbid: null,
    tags: [],
    version: null,
    favorite: false,
    downloaded: true,
    missing: false,
    addedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  }) as unknown as Track;

test("plays a queue and moves through it", () => {
  const a = track("a", "A");
  const b = track("b", "B");
  const c = track("c", "C");
  playQueue([a, b, c], 0);
  expect(player.current()?.id).toBe("a");
  expect(next()).toBe(true);
  expect(player.current()?.id).toBe("b");
  expect(previous()).toBe(true);
  expect(player.current()?.id).toBe("a");
  expect(previous()).toBe(false);
  expect(player.current()?.id).toBe("a");
});

test("removes the current item without pointing outside the queue", () => {
  const a = track("a", "A");
  const b = track("b", "B");
  playQueue([a, b], 0);
  removeAt(0);
  expect(player.queue().map((item) => item.id)).toEqual(["b"]);
  expect(player.current()?.id).toBe("b");
  removeAt(0);
  expect(player.current()).toBeNull();
});

test("enqueue appends and clear empties", () => {
  const a = track("a", "A");
  playQueue([a], 0);
  enqueue(track("b", "B"));
  expect(player.queue().map((item) => item.id)).toEqual(["a", "b"]);
  clearQueue();
  expect(player.queue()).toEqual([]);
  expect(player.current()).toBeNull();
});

const reset = (): void => {
  clearQueue();
  if (player.shuffle()) toggleShuffle();
  while (player.repeat() !== "off") cycleRepeat();
};

test("shuffle keeps the current track and visits the queue once", () => {
  reset();
  const a = track("a", "A");
  const b = track("b", "B");
  const c = track("c", "C");
  playQueue([a, b, c], 1);
  toggleShuffle();
  expect(player.shuffle()).toBe(true);
  expect(player.current()?.id).toBe("b");
  const visited = [player.current()?.id];
  while (next()) visited.push(player.current()?.id);
  expect(new Set(visited)).toEqual(new Set(["a", "b", "c"]));
  toggleShuffle();
  expect(player.shuffle()).toBe(false);
  expect(player.current()?.id).toBe(visited.at(-1));
});

test("shuffle off restores queue order from the current track", () => {
  reset();
  const a = track("a", "A");
  const b = track("b", "B");
  const c = track("c", "C");
  playQueue([a, b, c], 0);
  toggleShuffle();
  toggleShuffle();
  expect(player.index()).toBe(0);
  expect(next()).toBe(true);
  expect(player.current()?.id).toBe("b");
});

test("repeat all wraps the queue and repeat one restarts the track", () => {
  reset();
  const a = track("a", "A");
  const b = track("b", "B");
  playQueue([a, b], 1);
  expect(next()).toBe(false);
  cycleRepeat();
  expect(player.repeat()).toBe("all");
  expect(next()).toBe(true);
  expect(player.current()?.id).toBe("a");
  expect(previous()).toBe(true);
  expect(player.current()?.id).toBe("b");
  cycleRepeat();
  expect(player.repeat()).toBe("one");
  expect(advance()).toBe("restart");
  expect(player.current()?.id).toBe("b");
  expect(player.position()).toBe(0);
});

test("advance stops at the end of the queue without repeat", () => {
  reset();
  playQueue([track("a", "A")], 0);
  expect(advance()).toBe("stopped");
  expect(player.playing()).toBe(false);
});

test("enqueueNext inserts before the upcoming track", () => {
  reset();
  const a = track("a", "A");
  const c = track("c", "C");
  playQueue([a, c], 0);
  enqueueNext(track("b", "B"));
  expect(player.queue().map((item) => item.id)).toEqual(["a", "c", "b"]);
  expect(next()).toBe(true);
  expect(player.current()?.id).toBe("b");
  expect(next()).toBe(true);
  expect(player.current()?.id).toBe("c");
});

test("jumpTo plays a queue position directly", () => {
  reset();
  const a = track("a", "A");
  const b = track("b", "B");
  const c = track("c", "C");
  playQueue([a, b, c], 0);
  jumpTo(2);
  expect(player.index()).toBe(2);
  expect(player.current()?.id).toBe("c");
  jumpTo(0);
  expect(player.current()?.id).toBe("a");
});

test("removing the current track keeps a valid position", () => {
  reset();
  const a = track("a", "A");
  const b = track("b", "B");
  const c = track("c", "C");
  playQueue([a, b, c], 1);
  removeAt(1);
  expect(player.queue().map((item) => item.id)).toEqual(["a", "c"]);
  expect(player.current()?.id).toBe("c");
  expect(player.index()).toBe(1);
});

test("the playback rate cycles through the allowed speeds", () => {
  reset();
  expect(player.rate()).toBe(1);
  setRate(2);
  expect(player.rate()).toBe(2);
  cycleRate();
  expect(player.rate()).toBe(0.75);
  cycleRate();
  expect(player.rate()).toBe(1);
});

test("an unsupported playback rate falls back to normal speed", () => {
  reset();
  setRate(3);
  expect(player.rate()).toBe(1);
  setRate(1.25);
  expect(player.rate()).toBe(1.25);
});

test("volume clamps between silence and full scale", () => {
  reset();
  setVolume(0.4);
  expect(player.volume()).toBe(0.4);
  setVolume(2);
  expect(player.volume()).toBe(1);
  setVolume(-1);
  expect(player.volume()).toBe(0);
  toggleMute();
  expect(player.muted()).toBe(true);
  setVolume(0.3);
  expect(player.muted()).toBe(false);
});
