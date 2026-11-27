import { expect, test } from "vitest";
import type { Track } from "@sonar/api-client";
import { clearQueue, enqueue, next, playQueue, player, previous, removeAt } from "./player.ts";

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
