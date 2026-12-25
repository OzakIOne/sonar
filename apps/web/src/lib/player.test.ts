import { afterEach, expect, test, vi } from "vitest";
import type { Track } from "@sonar/api-client";
import * as Schema from "effect/Schema";
import type { Track as TrackSchema } from "../effect-pages/schemas.ts";
import {
  advance,
  clearQueue,
  cycleRate,
  cycleRepeat,
  enqueue,
  enqueueNext,
  jumpTo,
  move,
  moveToNext,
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
import { SleepMinutes } from "./sleep-timer.ts";

const track = (id: string, title: string): Track => ({
  id,
  title,
  albumId: "album-1",
  albumTitle: "Nuit Blanche",
  coverId: null,
  artists: [{ id: "artist-1", name: "QB9" }],
  trackNo: 1,
  discNo: null,
  durationMs: 1000,
  addedAt: "2026-01-01T00:00:00Z",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: `/music/${id}.flac`,
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: [],
  version: null,
});

test("plays a queue and moves through it", () => {
  const a = track("a", "A");
  const b = track("b", "B");
  const c = track("c", "C");
  playQueue({ tracks: [a, b, c], start: 0 });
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
  playQueue({ tracks: [a, b], start: 0 });
  removeAt(0);
  expect(player.queue().map((item) => item.id)).toEqual(["b"]);
  expect(player.current()?.id).toBe("b");
  removeAt(0);
  expect(player.current()).toBeNull();
});

test("enqueue appends and clear empties", () => {
  const a = track("a", "A");
  playQueue({ tracks: [a], start: 0 });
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
  playQueue({ tracks: [a, b, c], start: 1 });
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

test("an ordered launch plays every track in supplied order even with shuffle enabled", () => {
  reset();
  toggleShuffle();
  playQueue({
    tracks: [track("c", "C"), track("a", "A"), track("b", "B")],
    start: 0,
    preserveOrder: true,
  });
  expect(player.shuffle()).toBe(false);
  expect(player.current()?.id).toBe("c");
  expect(next()).toBe(true);
  expect(player.current()?.id).toBe("a");
  expect(next()).toBe(true);
  expect(player.current()?.id).toBe("b");
  expect(next()).toBe(false);
});

test("shuffle off restores queue order from the current track", () => {
  reset();
  const a = track("a", "A");
  const b = track("b", "B");
  const c = track("c", "C");
  playQueue({ tracks: [a, b, c], start: 0 });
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
  playQueue({ tracks: [a, b], start: 1 });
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
  playQueue({ tracks: [track("a", "A")], start: 0 });
  expect(advance()).toBe("stopped");
  expect(player.playing()).toBe(false);
});

test("enqueueNext inserts before the upcoming track", () => {
  reset();
  const a = track("a", "A");
  const c = track("c", "C");
  playQueue({ tracks: [a, c], start: 0 });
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
  playQueue({ tracks: [a, b, c], start: 0 });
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
  playQueue({ tracks: [a, b, c], start: 1 });
  removeAt(1);
  expect(player.queue().map((item) => item.id)).toEqual(["a", "c"]);
  expect(player.current()?.id).toBe("c");
  expect(player.index()).toBe(1);
});

test("the playback rate cycles through the preset speeds", () => {
  reset();
  expect(player.rate()).toBe(1);
  setRate(2);
  expect(player.rate()).toBe(2);
  cycleRate();
  expect(player.rate()).toBe(0.5);
  cycleRate();
  expect(player.rate()).toBe(0.75);
  cycleRate();
  expect(player.rate()).toBe(1);
});

test("a fine playback rate keeps the next preset as its cycle step", () => {
  reset();
  setRate(1.1);
  expect(player.rate()).toBe(1.1);
  cycleRate();
  expect(player.rate()).toBe(1.25);
});

test("a playback rate outside the supported range is clamped to it", () => {
  reset();
  setRate(3);
  expect(player.rate()).toBe(2);
  setRate(0.1);
  expect(player.rate()).toBe(0.5);
  setRate(1.25);
  expect(player.rate()).toBe(1.25);
  setRate(1.234);
  expect(player.rate()).toBe(1.25);
});

const ids = (tracks: ReadonlyArray<{ readonly id: string }>): ReadonlyArray<string> =>
  tracks.map((item) => item.id);

test("move reorders the upcoming tracks and keeps the current one", () => {
  reset();
  playQueue({
    tracks: [track("a", "A"), track("b", "B"), track("c", "C"), track("d", "D")],
    start: 0,
  });
  move(3, 1);
  expect(ids(player.queue())).toEqual(["a", "d", "b", "c"]);
  expect(player.current()?.id).toBe("a");
  expect(next()).toBe(true);
  expect(player.current()?.id).toBe("d");
});

test("moving the current track keeps it playing at its new place", () => {
  reset();
  playQueue({
    tracks: [track("a", "A"), track("b", "B"), track("c", "C"), track("d", "D")],
    start: 1,
  });
  move(1, 3);
  expect(ids(player.queue())).toEqual(["a", "c", "d", "b"]);
  expect(player.current()?.id).toBe("b");
  expect(player.state().cursor).toBe(3);
  expect(next()).toBe(false);
});

test("move ignores positions outside the queue", () => {
  reset();
  playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  move(0, 5);
  move(-1, 0);
  expect(ids(player.queue())).toEqual(["a", "b"]);
});

test("move in shuffle reorders the play order without losing the current track", () => {
  reset();
  playQueue({
    tracks: [track("a", "A"), track("b", "B"), track("c", "C"), track("d", "D")],
    start: 0,
  });
  toggleShuffle();
  const upcoming = player.state().order[3];
  move(3, 1);
  expect(player.current()?.id).toBe("a");
  expect(player.state().order[1]).toBe(upcoming);
  expect(next()).toBe(true);
  expect(player.index()).toBe(upcoming);
  toggleShuffle();
});

test("moveToNext puts a played or later track right after the current one", () => {
  reset();
  playQueue({
    tracks: [track("a", "A"), track("b", "B"), track("c", "C"), track("d", "D")],
    start: 2,
  });
  moveToNext(0);
  expect(ids(player.queue())).toEqual(["b", "c", "a", "d"]);
  expect(player.current()?.id).toBe("c");
  moveToNext(3);
  expect(ids(player.queue())).toEqual(["b", "c", "d", "a"]);
  expect(next()).toBe(true);
  expect(player.current()?.id).toBe("d");
});

const storedTrack = (id: string): typeof TrackSchema.Type => ({
  id,
  title: `Titre ${id}`,
  albumId: "album-1",
  albumTitle: "Nuit Blanche",
  coverId: null,
  artists: [{ id: "artist-1", name: "QB9" }],
  trackNo: 1,
  discNo: null,
  durationMs: 200_000,
  addedAt: "2026-01-01T00:00:00Z",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: `/music/${id}.flac`,
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: [],
});

const memoryStorage = (): Storage => {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
};

const QueueKey = "sonar.player.queue";

const reload = async (storage: Storage) => {
  vi.stubGlobal("localStorage", storage);
  vi.resetModules();
  return import("./player.ts");
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the queue survives a reload, paused at the saved position", async () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const before = await reload(storage);
  before.playQueue({ tracks: [storedTrack("a"), storedTrack("b"), storedTrack("c")], start: 1 });
  before.seekTo(42);
  expect(storage.getItem(QueueKey)).toBeNull();
  vi.advanceTimersByTime(1000);
  expect(storage.getItem(QueueKey)).not.toBeNull();

  const after = await reload(storage);
  expect(ids(after.player.queue())).toEqual(["a", "b", "c"]);
  expect(after.player.current()?.id).toBe("b");
  expect(after.player.position()).toBe(42);
  expect(after.player.playing()).toBe(false);
  expect(after.player.status()).toBe("idle");
});

test("a reload keeps a reordered queue", async () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const before = await reload(storage);
  before.playQueue({ tracks: [storedTrack("a"), storedTrack("b"), storedTrack("c")], start: 0 });
  before.move(2, 1);
  vi.advanceTimersByTime(1000);

  const after = await reload(storage);
  expect(ids(after.player.queue())).toEqual(["a", "c", "b"]);
  expect(after.player.current()?.id).toBe("a");
});

test("clearing the queue forgets the saved queue", async () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const before = await reload(storage);
  before.playQueue({ tracks: [storedTrack("a")], start: 0 });
  vi.advanceTimersByTime(1000);
  before.clearQueue();
  vi.advanceTimersByTime(1000);
  expect(storage.getItem(QueueKey)).toBeNull();
});

test("a saved queue drops the entries that are no longer valid tracks", async () => {
  const storage = memoryStorage();
  storage.setItem(
    QueueKey,
    JSON.stringify({
      tracks: [storedTrack("a"), { id: "broken" }, storedTrack("c")],
      order: [2, 1, 0],
      cursor: 0,
      position: 30,
    }),
  );
  const after = await reload(storage);
  expect(ids(after.player.queue())).toEqual(["a", "c"]);
  expect(after.player.state().order).toEqual([1, 0]);
  expect(after.player.current()?.id).toBe("c");
  expect(after.player.position()).toBe(30);
});

test("a saved queue whose current track is invalid starts from the first valid one", async () => {
  const storage = memoryStorage();
  storage.setItem(
    QueueKey,
    JSON.stringify({
      tracks: [storedTrack("a"), { id: "broken" }],
      order: [0, 1],
      cursor: 1,
      position: 30,
    }),
  );
  const after = await reload(storage);
  expect(ids(after.player.queue())).toEqual(["a"]);
  expect(after.player.current()?.id).toBe("a");
  expect(after.player.position()).toBe(0);
});

test("an unreadable saved queue starts empty", async () => {
  const storage = memoryStorage();
  storage.setItem(QueueKey, "{not json");
  const after = await reload(storage);
  expect(after.player.queue()).toEqual([]);
  expect(after.player.current()).toBeNull();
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

test("raising volume while muted persists unmuted state across reload", async () => {
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
  vi.stubGlobal("localStorage", storage);
  try {
    vi.resetModules();
    const first = await import("./player.ts");
    first.toggleMute();
    expect(first.player.muted()).toBe(true);
    expect(store.get("sonar.player.muted")).toBe("true");

    first.setVolume(0.65);
    expect(first.player.muted()).toBe(false);
    expect(first.player.volume()).toBe(0.65);
    expect(store.get("sonar.player.muted")).toBe("false");
    expect(store.get("sonar.player.volume")).toBe("0.65");

    vi.resetModules();
    const reloaded = await import("./player.ts");
    expect(reloaded.player.muted()).toBe(false);
    expect(reloaded.player.volume()).toBe(0.65);
  } finally {
    vi.unstubAllGlobals();
  }
});

class FakeAudio {
  src = "";
  preload = "";
  volume = 1;
  muted = false;
  playbackRate = 1;
  currentTime = 0;
  duration = 1;
  ended = false;
  paused = true;
  buffered = { length: 0, start: () => 0, end: () => 0 };
  loadCalls = 0;
  playCalls = 0;
  private readonly listeners = new Map<string, Array<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  load(): void {
    this.loadCalls += 1;
    this.currentTime = 0;
    this.ended = false;
  }

  pause(): void {
    this.paused = true;
  }

  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }

  play(): Promise<void> {
    this.playCalls += 1;
    this.paused = false;
    this.emit("play");
    this.emit("playing");
    return Promise.resolve();
  }
}

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

test("replaying the same track after reload via playQueue or jumpTo loads audio instead of sticking", async () => {
  const storage = memoryStorage();
  storage.setItem(
    QueueKey,
    JSON.stringify({
      tracks: [storedTrack("a"), storedTrack("b")],
      order: [0, 1],
      cursor: 0,
      position: 35,
    }),
  );

  const created: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        created.push(this);
      }
    },
  );

  const afterPlayQueue = await reload(storage);
  afterPlayQueue.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  await flushMicrotasks();

  expect(created).toHaveLength(1);
  expect(created[0]?.src).toContain("/a");
  expect(created[0]?.loadCalls).toBe(1);
  expect(created[0]?.playCalls).toBe(1);
  expect(afterPlayQueue.player.status()).toBe("ready");
  expect(afterPlayQueue.player.playing()).toBe(true);

  const afterJumpTo = await reload(storage);
  afterJumpTo.jumpTo(0);
  await flushMicrotasks();

  expect(created).toHaveLength(2);
  expect(created[1]?.src).toContain("/a");
  expect(created[1]?.loadCalls).toBe(1);
  expect(created[1]?.playCalls).toBe(1);
  expect(afterJumpTo.player.status()).toBe("ready");
  expect(afterJumpTo.player.playing()).toBe(true);
});

test("offline play replaces an already-loaded network source for the same track", async () => {
  const created: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        created.push(this);
      }
    },
  );
  let cached: Response | undefined;
  vi.stubGlobal("caches", { open: async () => ({ match: async () => cached }) });
  const reloaded = await reload(memoryStorage());
  const current = track("a", "A");
  reloaded.playQueue({ tracks: [current, track("b", "B")], start: 0 });
  await vi.waitFor(() => expect(created[0]?.src).toContain("/stream/a"));

  cached = new Response("audio", { headers: { "content-type": "audio/flac" } });
  expect(await reloaded.playOfflineTrack(current)).toBe(true);
  expect(created[0]?.src).toMatch(/^blob:/);
  expect(ids(reloaded.player.queue())).toEqual(["a"]);

  cached = undefined;
  reloaded.retry();
  await vi.waitFor(() => expect(reloaded.player.status()).toBe("error"));
  expect(created[0]?.src).toBe("");
});

test("offline access stays locked across reload and another account's sign-in or sign-out", async () => {
  await reload(memoryStorage());
  const before = await import("./offline-access.ts");
  expect(before.offlinePlaybackLocked()).toBe(false);
  before.lockOfflinePlayback("first");
  vi.resetModules();
  const after = await import("./offline-access.ts");
  after.unlockOfflinePlayback("other");
  after.lockOfflinePlayback("other");
  after.unlockOfflinePlayback("other");
  expect(after.offlinePlaybackLocked()).toBe(true);
  after.unlockOfflinePlayback("first");
  expect(after.offlinePlaybackLocked()).toBe(false);
});

test("mediaSession position state forwards the active playbackRate", async () => {
  const positions: Array<MediaPositionState> = [];
  vi.stubGlobal("navigator", {
    mediaSession: {
      metadata: null,
      playbackState: "none",
      setActionHandler: () => undefined,
      setPositionState: (state: MediaPositionState) => {
        positions.push(state);
      },
    },
  });
  vi.stubGlobal(
    "MediaMetadata",
    class {
      readonly title: string;
      constructor(init: MediaMetadataInit) {
        this.title = init.title ?? "";
      }
    },
  );

  const reloaded = await reload(memoryStorage());
  reloaded.playQueue({ tracks: [track("a", "A")], start: 0 });
  reloaded.setRate(1.5);
  reloaded.seekTo(0.4);

  expect(positions.at(-1)?.playbackRate).toBe(1.5);
});

test("persisted queue drops heavy fields like tags and path", async () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const before = await reload(storage);
  before.playQueue({ tracks: [track("a", "A")], start: 0 });
  vi.advanceTimersByTime(1000);

  const saved = storage.getItem(QueueKey);
  expect(saved).not.toBeNull();
  expect(saved).not.toContain('"tags"');
  expect(saved).not.toContain('"path"');
  expect(saved).not.toContain('"bitRate"');

  const after = await reload(storage);
  expect(after.player.current()?.id).toBe("a");
  expect(after.player.current()?.title).toBe("A");
});

test("snapshotQueue and restoreQueue undo a cleared queue", async () => {
  const reloaded = await reload(memoryStorage());
  reloaded.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 1 });
  reloaded.seekTo(12);
  const snapshot = reloaded.snapshotQueue();

  reloaded.clearQueue();
  expect(reloaded.player.queue()).toEqual([]);

  reloaded.restoreQueue(snapshot);
  expect(ids(reloaded.player.queue())).toEqual(["a", "b"]);
  expect(reloaded.player.current()?.id).toBe("b");
  expect(reloaded.player.position()).toBe(12);
});

const oneMinute = Schema.decodeUnknownSync(SleepMinutes)(1);

test("the deadline pauses the current queue once, without resetting its position", async () => {
  vi.useFakeTimers();
  const { player, playQueue, seekTo, armTimedSleepTimer, next } = await reload(memoryStorage());
  playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  seekTo(0.25);
  armTimedSleepTimer(oneMinute);

  vi.advanceTimersByTime(59_999);
  expect(player.playing()).toBe(true);
  vi.advanceTimersByTime(1);
  expect(player.playing()).toBe(false);
  expect(player.current()?.id).toBe("a");
  expect(ids(player.queue())).toEqual(["a", "b"]);
  expect(player.position()).toBe(0.25);
  expect(player.sleepTimer().mode).toBe("off");

  next();
  vi.advanceTimersByTime(60_000);
  expect(player.playing()).toBe(true);
});

test("a deadline keeps its original instant across reload and is discarded after expiry", async () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const before = await reload(storage);
  const start = Date.now();
  before.armTimedSleepTimer(oneMinute);
  vi.clearAllTimers();
  vi.setSystemTime(start + 40_000);

  const active = await reload(storage);
  expect(active.player.sleepTimer()).toEqual({ mode: "deadline", deadline: start + 60_000 });
  expect(active.player.playing()).toBe(false);
  vi.clearAllTimers();
  vi.setSystemTime(start + 60_001);

  const expired = await reload(storage);
  expect(expired.player.sleepTimer().mode).toBe("off");
  expect(expired.player.playing()).toBe(false);
});

test.each(["off", "one"])(
  "next natural end pauses before repeat %s or queue advancement",
  async (repeat) => {
    const storage = memoryStorage();
    const before = await reload(storage);
    before.armTrackEndSleepTimer();
    const after = await reload(storage);
    after.playQueue({ tracks: [track("a", "A"), track("b", "B"), track("c", "C")], start: 0 });
    if (repeat === "one") {
      after.cycleRepeat();
      after.cycleRepeat();
    }
    after.next();
    after.seekTo(0.5);
    expect(after.player.sleepTimer().mode).toBe("track-end");
    expect(after.advance()).toBe("stopped");
    expect(after.player.playing()).toBe(false);
    expect(after.player.current()?.id).toBe("b");
    expect(ids(after.player.queue())).toEqual(["a", "b", "c"]);
    expect(after.player.repeat()).toBe(repeat);
    expect(after.player.sleepTimer().mode).toBe("off");
  },
);

test("cancelling or replacing the deadline prevents the old wakeup from pausing playback", async () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const playerModule = await reload(storage);
  playerModule.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  playerModule.armTimedSleepTimer(oneMinute);
  playerModule.armTrackEndSleepTimer();
  vi.advanceTimersByTime(60_000);
  expect(playerModule.player.playing()).toBe(true);
  expect(playerModule.player.sleepTimer().mode).toBe("track-end");

  playerModule.cancelSleepTimer();
  expect(playerModule.advance()).toBe("changed");
  expect(playerModule.player.current()?.id).toBe("b");
  expect((await reload(storage)).player.sleepTimer().mode).toBe("off");
});

test("a seek-induced ended event does not consume the next natural end", async () => {
  const elements: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        elements.push(this);
      }
    },
  );
  const controller = await reload(memoryStorage());
  controller.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  await flushMicrotasks();
  const audio = elements[0];
  if (audio === undefined) throw new Error("Expected player audio");
  controller.armTrackEndSleepTimer();
  controller.seekTo(1);
  audio.ended = true;
  audio.emit("ended");
  expect(controller.player.sleepTimer().mode).toBe("track-end");
  expect(controller.player.current()?.id).toBe("a");

  controller.next();
  controller.seekTo(1);
  await flushMicrotasks();
  audio.ended = true;
  audio.emit("ended");
  expect(controller.player.sleepTimer().mode).toBe("off");
  expect(controller.player.current()?.id).toBe("b");
  expect(controller.player.playing()).toBe(false);
});

test("the timer still pauses playback when access to local storage is denied", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", undefined);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("Storage access denied", "SecurityError");
    },
  });
  vi.resetModules();
  const controller = await import("./player.ts");
  controller.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  controller.armTimedSleepTimer(oneMinute);
  vi.advanceTimersByTime(60_000);
  expect(controller.player.sleepTimer().mode).toBe("off");
  expect(controller.player.playing()).toBe(false);
  expect(ids(controller.player.queue())).toEqual(["a", "b"]);
});

test("expiry during source loading leaves the player paused and able to resume explicitly", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("Audio", FakeAudio);
  const controller = await reload(memoryStorage());
  controller.armTimedSleepTimer(oneMinute);
  controller.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  expect(controller.player.status()).toBe("loading");

  vi.advanceTimersByTime(60_000);
  await flushMicrotasks();
  expect(controller.player.status()).toBe("idle");
  expect(controller.player.playing()).toBe(false);
  expect(controller.player.current()?.id).toBe("a");
  expect(ids(controller.player.queue())).toEqual(["a", "b"]);

  controller.togglePlay();
  await flushMicrotasks();
  expect(controller.player.status()).toBe("ready");
  expect(controller.player.playing()).toBe(true);
  expect(controller.player.current()?.id).toBe("a");
});

test("volume boost extends range to 200%, drives a GainNode, and clamps when disabled", async () => {
  const gains: Array<{ gain: { value: number }; connect: ReturnType<typeof vi.fn> }> = [];
  const contexts: Array<{
    state: AudioContextState;
    resume: ReturnType<typeof vi.fn>;
    createMediaElementSource: ReturnType<typeof vi.fn>;
  }> = [];

  class FakeAudioContext {
    state: AudioContextState = "suspended";
    readonly destination = {};
    readonly resume = vi.fn(async () => {
      this.state = "running";
    });
    readonly createMediaElementSource = vi.fn(() => ({
      connect: vi.fn(),
    }));
    readonly createGain = vi.fn(() => {
      const node = { gain: { value: 1 }, connect: vi.fn() };
      gains.push(node);
      return node;
    });
    constructor() {
      contexts.push(this);
    }
  }

  const elements: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        elements.push(this);
      }
    },
  );
  vi.stubGlobal("AudioContext", FakeAudioContext);
  const storage = memoryStorage();
  const controller = await reload(storage);

  expect(controller.player.volumeBoost()).toBe(false);
  controller.setVolume(1.6);
  expect(controller.player.volume()).toBe(1);
  expect(contexts).toHaveLength(0);

  controller.playQueue({ tracks: [track("a", "A")], start: 0 });
  await flushMicrotasks();
  const audio = elements.at(-1);
  expect(audio?.volume).toBe(1);

  controller.setVolumeBoost(true);
  expect(controller.player.volumeBoost()).toBe(true);

  controller.setVolume(1.75);
  expect(controller.player.volume()).toBe(1.75);
  expect(contexts).toHaveLength(1);
  expect(gains).toHaveLength(2);
  expect(audio?.volume).toBe(1);
  expect(gains[0]?.gain.value).toBe(1.75);
  expect(gains[1]?.gain.value).toBe(1);
  expect(contexts[0]?.resume).toHaveBeenCalled();

  controller.setVolume(0.5);
  expect(audio?.volume).toBe(1);
  expect(gains[0]?.gain.value).toBe(0.5);

  controller.toggleMute();
  expect(gains[0]?.gain.value).toBe(0);
  controller.toggleMute();
  expect(gains[0]?.gain.value).toBe(0.5);

  controller.setVolume(1.5);
  expect(gains[0]?.gain.value).toBe(1.5);
  controller.setVolumeBoost(false);
  expect(controller.player.volumeBoost()).toBe(false);
  expect(controller.player.volume()).toBe(1);
  expect(gains[0]?.gain.value).toBe(1);

  controller.setVolumeBoost(true);
  controller.setVolume(1.5);
  const reloaded = await reload(storage);
  expect(reloaded.player.volumeBoost()).toBe(true);
  expect(reloaded.player.volume()).toBe(1.5);

  const contextsBeforeReloadPlay = contexts.length;
  reloaded.togglePlay();
  await flushMicrotasks();
  expect(contexts.length).toBe(contextsBeforeReloadPlay + 1);
  expect(contexts.at(-1)?.resume).toHaveBeenCalled();
});

test("volume boost degrades cleanly when AudioContext is missing or fails", async () => {
  const elements: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        elements.push(this);
      }
    },
  );
  const close = vi.fn(async () => undefined);
  class BrokenAudioContext {
    state: AudioContextState = "suspended";
    readonly destination = {};
    readonly close = close;
    readonly createMediaElementSource = vi.fn(() => {
      throw new Error("graph failed");
    });
  }
  vi.stubGlobal("AudioContext", BrokenAudioContext);
  const storage = memoryStorage();
  const controller = await reload(storage);
  controller.playQueue({ tracks: [track("a", "A")], start: 0 });
  await flushMicrotasks();
  controller.setVolumeBoost(true);
  controller.setVolume(1.6);
  expect(elements.at(-1)?.volume).toBe(1);
  expect(close).toHaveBeenCalledTimes(1);

  vi.stubGlobal("AudioContext", undefined);
  const withoutWebAudio = await reload(storage);
  withoutWebAudio.playQueue({ tracks: [track("a", "A")], start: 0 });
  await flushMicrotasks();
  expect(elements.at(-1)?.volume).toBe(1);
});

test("equalizer drives 10 biquad filters, bypasses to 0 dB when off, and persists", async () => {
  interface FakeFilter {
    type: BiquadFilterType;
    frequency: { value: number };
    Q: { value: number };
    gain: { value: number };
    connect: ReturnType<typeof vi.fn>;
  }
  const filters: Array<FakeFilter> = [];
  const contexts: Array<{ state: AudioContextState; resume: ReturnType<typeof vi.fn> }> = [];

  class EqAudioContext {
    state: AudioContextState = "suspended";
    readonly destination = {};
    readonly resume = vi.fn(async () => {
      this.state = "running";
    });
    readonly createMediaElementSource = vi.fn(() => ({ connect: vi.fn() }));
    readonly createGain = vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn() }));
    readonly createBiquadFilter = vi.fn(() => {
      const node: FakeFilter = {
        type: "lowpass",
        frequency: { value: 0 },
        Q: { value: 0 },
        gain: { value: 0 },
        connect: vi.fn(),
      };
      filters.push(node);
      return node;
    });
    constructor() {
      contexts.push(this);
    }
  }

  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("AudioContext", EqAudioContext);
  const storage = memoryStorage();
  const controller = await reload(storage);

  controller.playQueue({ tracks: [track("a", "A")], start: 0 });
  await flushMicrotasks();
  expect(contexts).toHaveLength(0);

  controller.applyEqualizerPreset("bass");
  expect(controller.player.equalizer().enabled).toBe(false);
  expect(controller.player.equalizer().bands[0]).toBe(6);
  expect(contexts).toHaveLength(0);

  controller.setEqualizerEnabled(true);
  expect(contexts).toHaveLength(1);
  expect(filters).toHaveLength(10);
  expect(filters[0]?.type).toBe("peaking");
  expect(filters[0]?.frequency.value).toBe(32);
  expect(filters[0]?.gain.value).toBe(6);
  expect(filters[9]?.frequency.value).toBe(16000);
  expect(filters[9]?.gain.value).toBe(2);

  controller.setEqualizerBand(4, 4.5);
  expect(filters[4]?.gain.value).toBe(4.5);

  controller.setEqualizerEnabled(false);
  expect(filters.every((filter) => filter.gain.value === 0)).toBe(true);

  controller.setEqualizerEnabled(true);
  const reloaded = await reload(storage);
  expect(reloaded.player.equalizer().enabled).toBe(true);
  expect(reloaded.player.equalizer().bands[0]).toBe(6);
  expect(reloaded.player.equalizer().bands[4]).toBe(4.5);

  reloaded.resetEqualizer();
  expect(reloaded.player.equalizer().bands.every((gain) => gain === 0)).toBe(true);
});

test("gapless preloads the next track on a standby deck and hands off synchronously on ended", async () => {
  const elements: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        elements.push(this);
      }
    },
  );
  const storage = memoryStorage();
  const controller = await reload(storage);
  expect(controller.player.gapless()).toBe(true);

  const a = { ...track("a", "A"), durationMs: 30_000 };
  const b = { ...track("b", "B"), durationMs: 30_000 };
  controller.playQueue({ tracks: [a, b], start: 0 });
  await flushMicrotasks();
  expect(elements).toHaveLength(1);
  const firstDeck = elements[0];
  expect(firstDeck).toBeDefined();
  if (firstDeck === undefined) return;
  firstDeck.duration = 30;
  firstDeck.currentTime = 20;
  firstDeck.emit("timeupdate");
  await flushMicrotasks();

  expect(elements).toHaveLength(2);
  const secondDeck = elements[1];
  expect(secondDeck).toBeDefined();
  if (secondDeck === undefined) return;
  expect(secondDeck.src).toContain("/stream/b");
  secondDeck.emit("canplay");
  const loadsBeforeEnd = secondDeck.loadCalls;

  firstDeck.ended = true;
  firstDeck.emit("ended");
  expect(controller.player.current()?.id).toBe("b");
  expect(secondDeck.loadCalls).toBe(loadsBeforeEnd);
  expect(secondDeck.paused).toBe(false);
  expect(firstDeck.paused).toBe(true);

  controller.setGapless(false);
  const reloaded = await reload(storage);
  expect(reloaded.player.gapless()).toBe(false);
});

test("crossfade ramps outgoing and incoming deck gains bounded by remaining/rate and cancels cleanly", async () => {
  vi.useFakeTimers();
  try {
    const elements: Array<FakeAudio> = [];
    vi.stubGlobal(
      "Audio",
      class extends FakeAudio {
        constructor() {
          super();
          elements.push(this);
        }
      },
    );
    interface RampGain {
      gain: {
        value: number;
        cancelScheduledValues: ReturnType<typeof vi.fn>;
        setValueAtTime: ReturnType<typeof vi.fn>;
        linearRampToValueAtTime: ReturnType<typeof vi.fn>;
      };
      connect: ReturnType<typeof vi.fn>;
    }
    const gains: Array<RampGain> = [];
    class RampAudioContext {
      state: AudioContextState = "suspended";
      currentTime = 10;
      readonly destination = {};
      readonly resume = vi.fn(async () => {
        this.state = "running";
      });
      readonly createMediaElementSource = vi.fn(() => ({ connect: vi.fn() }));
      readonly createGain = vi.fn(() => {
        const node: RampGain = {
          gain: {
            value: 1,
            cancelScheduledValues: vi.fn(),
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
        gains.push(node);
        return node;
      });
    }
    vi.stubGlobal("AudioContext", RampAudioContext);
    const storage = memoryStorage();
    const controller = await reload(storage);
    controller.setCrossfadeSeconds(4);
    expect(controller.player.crossfadeSeconds()).toBe(4);

    const a = { ...track("a", "A"), durationMs: 30_000 };
    const b = { ...track("b", "B"), durationMs: 30_000 };
    const c = { ...track("c", "C"), durationMs: 30_000 };
    controller.playQueue({ tracks: [a, b, c], start: 0 });
    await flushMicrotasks();

    const firstDeck = elements[0];
    expect(firstDeck).toBeDefined();
    if (firstDeck === undefined) return;
    firstDeck.duration = 30;
    firstDeck.currentTime = 22;
    firstDeck.emit("timeupdate");
    await flushMicrotasks();

    const secondDeck = elements[1];
    expect(secondDeck).toBeDefined();
    if (secondDeck === undefined) return;
    expect(secondDeck.src).toContain("/stream/b");

    firstDeck.currentTime = 27;
    firstDeck.emit("timeupdate");
    expect(controller.player.current()?.id).toBe("a");

    secondDeck.emit("canplay");
    firstDeck.currentTime = 26.5;
    firstDeck.emit("timeupdate");
    expect(controller.player.current()?.id).toBe("b");
    expect(secondDeck.paused).toBe(false);
    expect(firstDeck.paused).toBe(false);

    expect(gains).toHaveLength(3);
    expect(gains[1]?.gain.setValueAtTime).toHaveBeenCalledWith(1, 10);
    expect(gains[1]?.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 13.5);
    expect(gains[2]?.gain.setValueAtTime).toHaveBeenCalledWith(0, 10);
    expect(gains[2]?.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, 13.5);

    controller.seekTo(5);
    expect(firstDeck.paused).toBe(true);
    expect(gains[2]?.gain.value).toBe(1);

    const reloaded = await reload(storage);
    expect(reloaded.player.crossfadeSeconds()).toBe(4);
  } finally {
    vi.useRealTimers();
  }
});

test("preload is skipped on repeat-one and track-end sleep timer, and fallback crossfade works without AudioContext", async () => {
  vi.useFakeTimers();
  try {
    const elements: Array<FakeAudio> = [];
    vi.stubGlobal(
      "Audio",
      class extends FakeAudio {
        constructor() {
          super();
          elements.push(this);
        }
      },
    );
    vi.stubGlobal("AudioContext", undefined);
    const storage = memoryStorage();
    const controller = await reload(storage);
    const a: Track = {
      ...track("a", "A"),
      durationMs: 30_000,
      loudnessLufs: -8,
      loudnessPeakDb: -0.5,
    };
    const b: Track = {
      ...track("b", "B"),
      durationMs: 30_000,
      loudnessLufs: -14,
      loudnessPeakDb: -1,
    };
    controller.setNormalization(true);
    controller.setCrossfadeSeconds(2);
    controller.playQueue({ tracks: [a, b], start: 0 });
    await flushMicrotasks();

    const firstDeck = elements[0];
    expect(firstDeck).toBeDefined();
    if (firstDeck === undefined) return;
    expect(firstDeck.volume).toBeCloseTo(10 ** (-6 / 20), 4);

    while (controller.player.repeat() !== "one") controller.cycleRepeat();
    firstDeck.duration = 30;
    firstDeck.currentTime = 25;
    firstDeck.emit("timeupdate");
    await flushMicrotasks();
    expect(elements).toHaveLength(1);

    while (controller.player.repeat() !== "off") controller.cycleRepeat();
    controller.armTrackEndSleepTimer();
    firstDeck.currentTime = 26;
    firstDeck.emit("timeupdate");
    await flushMicrotasks();
    expect(elements).toHaveLength(1);

    controller.cancelSleepTimer();
    firstDeck.currentTime = 26;
    firstDeck.emit("timeupdate");
    await flushMicrotasks();
    expect(elements).toHaveLength(2);
    const secondDeck = elements[1];
    expect(secondDeck).toBeDefined();
    if (secondDeck === undefined) return;
    secondDeck.emit("canplay");

    firstDeck.currentTime = 28.5;
    firstDeck.emit("timeupdate");
    expect(controller.player.current()?.id).toBe("b");
    vi.advanceTimersByTime(1000);
    expect(secondDeck.volume).toBeGreaterThan(0);
    vi.advanceTimersByTime(1000);
    expect(firstDeck.paused).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test("loudness normalization applies EBU R128 deck gain toward -14 LUFS and persists", async () => {
  vi.useFakeTimers();
  try {
    const gains: Array<{ gain: { value: number }; connect: ReturnType<typeof vi.fn> }> = [];
    class NormAudioContext {
      state: AudioContextState = "running";
      currentTime = 0;
      readonly destination = {};
      readonly resume = vi.fn(async () => undefined);
      readonly createMediaElementSource = vi.fn(() => ({ connect: vi.fn() }));
      readonly createGain = vi.fn(() => {
        const node = { gain: { value: 1 }, connect: vi.fn() };
        gains.push(node);
        return node;
      });
    }
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("AudioContext", NormAudioContext);
    const storage = memoryStorage();
    const controller = await reload(storage);
    expect(controller.player.normalization()).toBe(false);

    const loudTrack: Track = { ...track("loud", "Loud"), loudnessLufs: -8, loudnessPeakDb: -0.5 };
    controller.playQueue({ tracks: [loudTrack], start: 0 });
    await flushMicrotasks();
    expect(gains).toHaveLength(0);

    controller.setNormalization(true);
    expect(controller.player.normalization()).toBe(true);
    expect(gains).toHaveLength(2);
    expect(gains[1]?.gain.value).toBeCloseTo(10 ** (-6 / 20), 5);

    controller.setNormalization(false);
    expect(gains[1]?.gain.value).toBe(1);

    controller.setNormalization(true);
    vi.advanceTimersByTime(1000);
    const reloaded = await reload(storage);
    expect(reloaded.player.normalization()).toBe(true);
    expect(reloaded.player.current()?.loudnessLufs).toBe(-8);
  } finally {
    vi.useRealTimers();
  }
});

const similarFetch = (items: ReadonlyArray<Track>) => {
  const requested: Array<string> = [];
  const fetchStub = async (input: string) => {
    requested.push(input);
    if (!input.includes("/similar")) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify({ items, total: items.length, limit: 20, offset: 0 }), {
      headers: { "content-type": "application/json" },
    });
  };
  return { requested, fetchStub };
};

test("autoplay appends fresh similar tracks once the last track plays", async () => {
  const similar = similarFetch([track("a", "A"), track("s1", "S1"), track("s2", "S2")]);
  vi.stubGlobal("fetch", similar.fetchStub);
  vi.stubGlobal("Audio", FakeAudio);
  const reloaded = await reload(memoryStorage());
  reloaded.playQueue({ tracks: [track("a", "A")], start: 0 });
  await vi.waitFor(() => expect(ids(reloaded.player.queue())).toEqual(["a", "s1", "s2"]));
  expect(similar.requested.filter((url) => url.includes("/similar"))).toHaveLength(1);
  expect(reloaded.player.current()?.id).toBe("a");
});

test("autoplay stays silent when disabled or repeating", async () => {
  const similar = similarFetch([track("s1", "S1")]);
  vi.stubGlobal("fetch", similar.fetchStub);
  vi.stubGlobal("Audio", FakeAudio);
  const storage = memoryStorage();
  const reloaded = await reload(storage);
  reloaded.setAutoplay(false);
  expect(storage.getItem("sonar.player.autoplay")).toBe("false");
  reloaded.playQueue({ tracks: [track("a", "A")], start: 0 });
  reloaded.cycleRepeat();
  reloaded.setAutoplay(true);
  reloaded.playQueue({ tracks: [track("b", "B")], start: 0 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(similar.requested.filter((url) => url.includes("/similar"))).toHaveLength(0);
  expect(ids(reloaded.player.queue())).toEqual(["b"]);
  const restored = await reload(storage);
  expect(restored.player.autoplay()).toBe(true);
});

const similarRequests = (requested: ReadonlyArray<string>) =>
  requested.filter((url) => url.includes("/similar")).map((url) => url.replace(/.*\/tracks\//, ""));

test("autoplay walks back through earlier seeds when the current one brings nothing new", async () => {
  const requested: Array<string> = [];
  vi.stubGlobal("fetch", async (input: string) => {
    requested.push(input);
    const items = input.includes("/tracks/b/similar") ? [track("a", "A")] : [track("s1", "S1")];
    return new Response(JSON.stringify({ items, total: items.length, limit: 20, offset: 0 }), {
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("Audio", FakeAudio);
  const reloaded = await reload(memoryStorage());
  reloaded.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 1 });
  await vi.waitFor(() => expect(ids(reloaded.player.queue())).toEqual(["a", "b", "s1"]));
  expect(similarRequests(requested)).toEqual(["b/similar?limit=20", "a/similar?limit=20"]);
});

test("autoplay does not retry after a network failure until the queue changes", async () => {
  const requested: Array<string> = [];
  vi.stubGlobal("fetch", async (input: string) => {
    requested.push(input);
    return new Response("{}", { status: 503 });
  });
  vi.stubGlobal("Audio", FakeAudio);
  const reloaded = await reload(memoryStorage());
  reloaded.playQueue({ tracks: [track("a", "A")], start: 0 });
  await vi.waitFor(() => expect(similarRequests(requested)).toHaveLength(1));
  reloaded.seekTo(1);
  reloaded.setVolume(0.4);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(similarRequests(requested)).toHaveLength(1);
  expect(ids(reloaded.player.queue())).toEqual(["a"]);
});

test("autoplay drops a late answer once repeat was turned on", async () => {
  let asked = false;
  let answer: (response: Response) => void = () => undefined;
  vi.stubGlobal(
    "fetch",
    (input: string) =>
      new Promise<Response>((resolve) => {
        if (!input.includes("/similar")) {
          resolve(new Response("{}", { status: 404 }));
          return;
        }
        asked = true;
        answer = resolve;
      }),
  );
  vi.stubGlobal("Audio", FakeAudio);
  const reloaded = await reload(memoryStorage());
  reloaded.playQueue({ tracks: [track("a", "A")], start: 0 });
  await vi.waitFor(() => expect(asked).toBe(true));
  reloaded.cycleRepeat();
  answer(
    new Response(JSON.stringify({ items: [track("s1", "S1")], total: 1, limit: 20, offset: 0 }), {
      headers: { "content-type": "application/json" },
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(ids(reloaded.player.queue())).toEqual(["a"]);
});

test("preload populates sonar-preload-v1, resolves preload before offline before HTTP, and clears on sign-out", async () => {
  const buckets = new Map<string, Map<string, Response>>();
  const openBucket = (name: string) => {
    let entries = buckets.get(name);
    if (entries === undefined) {
      entries = new Map<string, Response>();
      buckets.set(name, entries);
    }
    return {
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, response: Response) => {
        entries.set(key, response.clone());
      },
      delete: async (key: string) => entries.delete(key),
      keys: async () =>
        Array.from(entries.keys(), (url) => new Request(new URL(url, "http://localhost"))),
    };
  };
  vi.stubGlobal("caches", {
    open: async (name: string) => openBucket(name),
    delete: async (name: string) => buckets.delete(name),
  });
  let blobCount = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    blobCount += 1;
    return `blob:test-${blobCount}`;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

  const fetched: Array<string> = [];
  vi.stubGlobal("fetch", async (input: string) => {
    fetched.push(input);
    if (input.includes("/download/")) {
      return new Response("audio-bytes", {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      });
    }
    return new Response("{}", { status: 404 });
  });

  const created: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        created.push(this);
      }
    },
  );

  const storage = memoryStorage();
  const reloaded = await reload(storage);
  reloaded.setPreloadAhead({ tracks: 2, minutes: 0 });
  reloaded.playQueue({ tracks: [track("a", "A"), track("b", "B"), track("c", "C")], start: 0 });

  await vi.waitFor(() => {
    const preloadBucket = buckets.get("sonar-preload-v1");
    const keys = Array.from(preloadBucket?.keys() ?? []);
    expect(keys.some((key) => key.endsWith("/api/v1/download/b"))).toBe(true);
    expect(keys.some((key) => key.endsWith("/api/v1/download/c"))).toBe(true);
  });

  expect(fetched.some((url) => url.includes("/download/b"))).toBe(true);
  reloaded.next();
  await vi.waitFor(() => {
    expect(created[0]?.src.startsWith("blob:test-")).toBe(true);
  });

  reloaded.stopForSignOut();
  await vi.waitFor(() => {
    expect(buckets.has("sonar-preload-v1")).toBe(false);
  });
});

test("offline failover switches to local blob preserving position, pauses when absent, and loops with one scrobble per epoch", async () => {
  const buckets = new Map<string, Map<string, Response>>();
  const openBucket = (name: string) => {
    let entries = buckets.get(name);
    if (entries === undefined) {
      entries = new Map<string, Response>();
      buckets.set(name, entries);
    }
    return {
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, response: Response) => {
        entries.set(key, response.clone());
      },
      delete: async (key: string) => entries.delete(key),
      keys: async () =>
        Array.from(entries.keys(), (url) => new Request(new URL(url, "http://localhost"))),
    };
  };
  vi.stubGlobal("caches", {
    open: async (name: string) => openBucket(name),
    delete: async (name: string) => buckets.delete(name),
  });
  let blobCount = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    blobCount += 1;
    return `blob:failover-${blobCount}`;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

  const scrobbles: Array<string> = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input.includes("/api/v1/scrobbles") && init?.method === "POST") {
      scrobbles.push(typeof init.body === "string" ? init.body : "");
      return new Response("{}", { status: 201, headers: { "content-type": "application/json" } });
    }
    if (input.includes("/download/")) {
      return new Response("audio-bytes", {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      });
    }
    return new Response("{}", { status: 404 });
  });

  const created: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        created.push(this);
      }
    },
  );

  const fakeWindow = new EventTarget();
  vi.stubGlobal("window", fakeWindow);
  const storage = memoryStorage();
  const reloaded = await reload(storage);
  reloaded.setPreloadAhead({ tracks: 0, minutes: 0 });
  reloaded.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  await vi.waitFor(() => expect(created[0]?.src).toContain("/stream/a"));

  const audio = created[0];
  expect(audio).toBeDefined();
  if (audio === undefined) return;
  audio.duration = 120;
  audio.currentTime = 65;
  audio.emit("timeupdate");
  await vi.waitFor(() => expect(scrobbles).toHaveLength(1));

  const { api } = await import("./client.ts");
  const preloadBucket = openBucket("sonar-preload-v1");
  const keyA =
    globalThis.location?.href !== undefined && globalThis.location.href !== ""
      ? new URL(api.urls.download("a"), globalThis.location.href).href
      : api.urls.download("a");
  await preloadBucket.put(
    keyA,
    new Response("local-a", { status: 200, headers: { "content-type": "audio/mpeg" } }),
  );

  audio.emit("error");
  await vi.waitFor(() => expect(audio.src).toContain("blob:failover-"));
  audio.emit("loadedmetadata");
  expect(audio.currentTime).toBe(65);
  expect(reloaded.player.offlineFailover()).toBe("none");

  audio.ended = true;
  audio.emit("ended");
  await vi.waitFor(() => expect(reloaded.player.offlineFailover()).toBe("looping"));
  expect(reloaded.player.current()?.id).toBe("a");
  expect(reloaded.player.repeat()).toBe("off");
  expect(storage.getItem("sonar.player.repeat")).toBeNull();

  audio.ended = false;
  audio.currentTime = 70;
  audio.emit("timeupdate");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(scrobbles).toHaveLength(1);

  fakeWindow.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(reloaded.player.offlineFailover()).toBe("none"));

  reloaded.next();
  await vi.waitFor(() => expect(audio.src).toContain("/stream/b"));
  audio.currentTime = 12;
  audio.emit("error");
  await vi.waitFor(() => expect(reloaded.player.offlineFailover()).toBe("paused"));
  expect(reloaded.player.current()?.id).toBe("b");
  expect(reloaded.player.playing()).toBe(false);
});

test("fully buffered track stays on source on offline, partial waiting fails over from offline cache, and online replay scrobbles again", async () => {
  const buckets = new Map<string, Map<string, Response>>();
  const openBucket = (name: string) => {
    let entries = buckets.get(name);
    if (entries === undefined) {
      entries = new Map<string, Response>();
      buckets.set(name, entries);
    }
    return {
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, response: Response) => {
        entries.set(key, response.clone());
      },
      delete: async (key: string) => entries.delete(key),
      keys: async () =>
        Array.from(entries.keys(), (url) => new Request(new URL(url, "http://localhost"))),
    };
  };
  vi.stubGlobal("caches", {
    open: async (name: string) => openBucket(name),
    delete: async (name: string) => buckets.delete(name),
  });
  let blobCount = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    blobCount += 1;
    return `blob:offline-cache-${blobCount}`;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

  const scrobbles: Array<string> = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input.includes("/api/v1/scrobbles") && init?.method === "POST") {
      scrobbles.push(typeof init.body === "string" ? init.body : "");
      return new Response("{}", { status: 201, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  });

  const created: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        created.push(this);
      }
    },
  );

  const fakeWindow = new EventTarget();
  vi.stubGlobal("window", fakeWindow);
  const storage = memoryStorage();
  const reloaded = await reload(storage);
  reloaded.setPreloadAhead({ tracks: 0, minutes: 0 });
  reloaded.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  await vi.waitFor(() => expect(created[0]?.src).toContain("/stream/a"));

  const audio = created[0];
  expect(audio).toBeDefined();
  if (audio === undefined) return;
  audio.duration = 100;
  audio.currentTime = 60;
  audio.emit("timeupdate");
  await vi.waitFor(() => expect(scrobbles).toHaveLength(1));

  reloaded.playQueue({ tracks: [track("a", "A"), track("b", "B")], start: 0 });
  await vi.waitFor(() => expect(audio.src).toContain("/stream/a"));
  audio.duration = 100;
  audio.currentTime = 60;
  audio.emit("timeupdate");
  await vi.waitFor(() => expect(scrobbles).toHaveLength(2));

  audio.buffered = { length: 1, start: () => 0, end: () => 100 };
  fakeWindow.dispatchEvent(new Event("offline"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(audio.src).toContain("/stream/a");
  expect(reloaded.player.offlineFailover()).toBe("none");

  const { api } = await import("./client.ts");
  const offlineBucket = openBucket("sonar-offline-v1");
  await offlineBucket.put(
    api.urls.download("a"),
    new Response("offline-a", { status: 200, headers: { "content-type": "audio/mpeg" } }),
  );
  await offlineBucket.put(
    api.urls.download("b"),
    new Response("offline-b", { status: 200, headers: { "content-type": "audio/mpeg" } }),
  );
  storage.setItem(
    "sonar-offline-meta",
    JSON.stringify([
      {
        trackId: "b",
        title: "B",
        artist: "QB9",
        albumTitle: "Nuit Blanche",
        durationMs: 1000,
        sizeBytes: 9,
        addedAt: "2026-12-06T00:00:00Z",
      },
    ]),
  );
  const { offline } = await import("./offline.ts");
  await offline.refresh();

  audio.buffered = { length: 1, start: () => 0, end: () => 60 };
  audio.emit("waiting");
  await vi.waitFor(() => expect(audio.src).toContain("blob:offline-cache-"));
  audio.emit("loadedmetadata");
  expect(audio.currentTime).toBe(60);

  audio.ended = true;
  audio.emit("ended");
  await vi.waitFor(() => expect(reloaded.player.current()?.id).toBe("b"));
  expect(reloaded.player.offlineFailover()).toBe("none");
});

test("a handoff resumes the track where the source left it, playing or paused", async () => {
  const created: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        created.push(this);
      }
    },
  );

  const playing = await reload(memoryStorage());
  playing.applyHandoffSnapshot({
    tracks: [track("a", "A"), track("b", "B")],
    currentIndex: 1,
    positionMs: 42_000,
    wasPlaying: true,
  });
  await flushMicrotasks();
  const playingAudio = created.at(-1);
  expect(playingAudio?.src).toContain("/b");
  if (playingAudio === undefined) return;
  playingAudio.duration = 300;
  playingAudio.emit("loadedmetadata");
  expect(playingAudio.currentTime).toBe(42);

  const paused = await reload(memoryStorage());
  paused.applyHandoffSnapshot({
    tracks: [track("a", "A"), track("b", "B")],
    currentIndex: 0,
    positionMs: 17_500,
    wasPlaying: false,
  });
  expect(paused.player.state().position).toBe(17.5);
  paused.togglePlay();
  await flushMicrotasks();
  const pausedAudio = created.at(-1);
  expect(pausedAudio?.src).toContain("/a");
  if (pausedAudio === undefined) return;
  pausedAudio.duration = 300;
  pausedAudio.emit("loadedmetadata");
  expect(pausedAudio.currentTime).toBe(17.5);
});

test("a paused handoff stops an already playing local deck immediately", async () => {
  const created: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        created.push(this);
      }
    },
  );
  const controller = await reload(memoryStorage());
  controller.playQueue({ tracks: [track("a", "A")], start: 0 });
  await flushMicrotasks();
  const active = created.at(-1);
  expect(active?.paused).toBe(false);

  controller.applyHandoffSnapshot({
    tracks: [track("b", "B")],
    currentIndex: 0,
    positionMs: 5_000,
    wasPlaying: false,
  });
  expect(active?.paused).toBe(true);
  expect(controller.player.playing()).toBe(false);
});

test("NotAllowedError on play() transitions out of loading cleanly", async () => {
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      override play(): Promise<void> {
        const err = new Error("user gesture required");
        err.name = "NotAllowedError";
        return Promise.reject(err);
      }
    },
  );
  const controller = await reload(memoryStorage());
  controller.playQueue({ tracks: [track("a", "A")], start: 0 });
  await flushMicrotasks();
  expect(controller.player.playing()).toBe(false);
  expect(controller.player.status()).toBe("ready");
});

test("DSP graph never closes AudioContext after createMediaElementSource succeeded", async () => {
  const close = vi.fn(async () => undefined);
  const createMediaElementSource = vi.fn(() => ({
    connect: () => {
      throw new Error("connect failed");
    },
  }));
  class PartiallyFailingContext {
    state: AudioContextState = "running";
    readonly destination = {};
    readonly close = close;
    readonly createGain = vi.fn(() => ({
      gain: { value: 1 },
      connect: vi.fn(),
    }));
    readonly createMediaElementSource = createMediaElementSource;
  }
  vi.stubGlobal("AudioContext", PartiallyFailingContext);
  vi.stubGlobal("Audio", FakeAudio);
  const controller = await reload(memoryStorage());
  controller.setVolumeBoost(true);
  controller.setVolume(1.5);
  controller.playQueue({ tracks: [track("a", "A")], start: 0 });
  await flushMicrotasks();
  expect(createMediaElementSource).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
});

test("connectivity recovery reloads a track that paused due to missing offline cache", async () => {
  const fakeWindow = new EventTarget();
  vi.stubGlobal("window", fakeWindow);
  const created: Array<FakeAudio> = [];
  vi.stubGlobal(
    "Audio",
    class extends FakeAudio {
      constructor() {
        super();
        created.push(this);
      }
    },
  );
  vi.stubGlobal("caches", {
    open: async () => {
      throw new Error("cache storage unavailable");
    },
  });
  const controller = await reload(memoryStorage());
  controller.playQueue({ tracks: [track("a", "A")], start: 0 });
  await vi.waitFor(() => expect(created[0]?.src).toContain("/stream/a"));
  const deck = created[0];
  expect(deck).toBeDefined();
  if (deck === undefined) return;
  deck.currentTime = 12;

  deck.emit("error");
  await vi.waitFor(() => expect(controller.player.offlineFailover()).toBe("paused"));
  expect(controller.player.playing()).toBe(false);

  const loadsBefore = deck.loadCalls;
  fakeWindow.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(controller.player.offlineFailover()).toBe("none"));
  await vi.waitFor(() => expect(deck.loadCalls).toBeGreaterThan(loadsBefore));
});
