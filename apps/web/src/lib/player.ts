import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { api } from "./client.ts";
import {
  CompactTrackSchema,
  compactTrack,
  type CompactTrack,
  type PlayableTrack,
} from "./compact-track.ts";
import { offline } from "./offline.ts";
import {
  EQUALIZER_FREQUENCIES,
  EQUALIZER_PRESETS,
  EQUALIZER_Q,
  clampBandGain,
  decodeEqualizerState,
  encodeEqualizerState,
  normalizeEqualizerBands,
  type BuiltinEqualizerPreset,
  type EqualizerState,
} from "./equalizer.ts";
import { minuteMs, SleepMinutes, SleepTimer, sleepTimerOff } from "./sleep-timer.ts";
import { notifyTrackChange } from "./track-notifications.ts";

export type RepeatMode = "off" | "all" | "one";

export type AdvanceResult = "changed" | "restart" | "stopped";

export type PlaybackStatus = "idle" | "loading" | "ready" | "error";

export interface PlayerState {
  readonly queue: ReadonlyArray<CompactTrack>;
  readonly order: ReadonlyArray<number>;
  readonly cursor: number;
  readonly playing: boolean;
  readonly status: PlaybackStatus;
  readonly position: number;
  readonly buffered: number;
  readonly volume: number;
  readonly volumeBoost: boolean;
  readonly equalizer: EqualizerState;
  readonly muted: boolean;
  readonly rate: number;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
  readonly scrobbled: boolean;
}

const VOLUME_KEY = "sonar.player.volume";
const VOLUME_BOOST_KEY = "sonar.player.volume-boost";
const EQUALIZER_KEY = "sonar.player.equalizer";
const MUTED_KEY = "sonar.player.muted";
const MAX_NORMAL_VOLUME = 1;
const MAX_BOOSTED_VOLUME = 2;
const RATE_KEY = "sonar.player.rate";
const SHUFFLE_KEY = "sonar.player.shuffle";
const REPEAT_KEY = "sonar.player.repeat";
const QUEUE_KEY = "sonar.player.queue";
const SLEEP_TIMER_KEY = "sonar.player.sleep-timer";
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
const QUEUE_SAVE_DELAY_MS = 1000;

const RATES: ReadonlyArray<number> = [1, 1.25, 1.5, 1.75, 2, 0.75];

const identityOrder = (length: number): ReadonlyArray<number> =>
  Array.from({ length }, (_, index) => index);

const shuffleIndices = (indices: ReadonlyArray<number>): ReadonlyArray<number> => {
  const shuffled = [...indices];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    const value = shuffled[index] ?? 0;
    shuffled[index] = shuffled[swap] ?? 0;
    shuffled[swap] = value;
  }
  return shuffled;
};

const shuffledOrder = (length: number, first: number): ReadonlyArray<number> => [
  first,
  ...shuffleIndices(identityOrder(length).filter((index) => index !== first)),
];

const maxVolumeFor = (boost: boolean): number => (boost ? MAX_BOOSTED_VOLUME : MAX_NORMAL_VOLUME);

const clampVolume = (value: number, boost: boolean): number =>
  Math.min(maxVolumeFor(boost), Math.max(0, value));

const clampRate = (value: number): number => (RATES.includes(value) ? value : 1);

const browserStorage = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

const storedValue = (key: string): string | null => {
  try {
    return browserStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

const persist = (key: string, value: string): void => {
  try {
    browserStorage()?.setItem(key, value);
  } catch {
    return;
  }
};

const forget = (key: string): void => {
  try {
    browserStorage()?.removeItem(key);
  } catch {
    return;
  }
};

const storedVolumeBoost = (): boolean => storedValue(VOLUME_BOOST_KEY) === "true";

const storedEqualizer = (): EqualizerState => decodeEqualizerState(storedValue(EQUALIZER_KEY));

const storedVolume = (boost: boolean): number => {
  const raw = storedValue(VOLUME_KEY);
  if (raw === null) return 1;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampVolume(parsed, boost) : 1;
};

const storedMuted = (): boolean => storedValue(MUTED_KEY) === "true";

const storedShuffle = (): boolean => storedValue(SHUFFLE_KEY) === "true";

const storedRepeat = (): RepeatMode => {
  const raw = storedValue(REPEAT_KEY);
  return raw === "all" || raw === "one" ? raw : "off";
};

const storedRate = (): number => {
  const raw = storedValue(RATE_KEY);
  if (raw === null) return 1;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampRate(parsed) : 1;
};

const StoredQueue = Schema.fromJsonString(
  Schema.Struct({
    tracks: Schema.Array(Schema.Unknown),
    order: Schema.Array(Schema.Number),
    cursor: Schema.Number,
    position: Schema.Number,
  }),
);

const SleepTimerJson = Schema.fromJsonString(SleepTimer);
const decodeStoredQueue = Schema.decodeUnknownOption(StoredQueue);
const decodeTrack = Schema.decodeUnknownOption(CompactTrackSchema);
const decodeSleepTimer = Schema.decodeUnknownOption(SleepTimerJson);
const encodeSleepTimer = Schema.encodeSync(SleepTimerJson);

export interface QueueSnapshot {
  readonly queue: ReadonlyArray<CompactTrack>;
  readonly order: ReadonlyArray<number>;
  readonly cursor: number;
  readonly position: number;
  readonly scrobbled: boolean;
}

type RestoredQueue = Pick<PlayerState, "queue" | "order" | "cursor" | "position">;

const emptyQueue: RestoredQueue = { queue: [], order: [], cursor: -1, position: 0 };

const isPermutation = (order: ReadonlyArray<number>, length: number): boolean =>
  order.length === length && new Set(order).size === length;

const storedQueue = (): RestoredQueue => {
  const raw = storedValue(QUEUE_KEY);
  if (raw === null) return emptyQueue;
  const stored = decodeStoredQueue(raw);
  if (Option.isNone(stored)) return emptyQueue;
  const decoded = stored.value.tracks.map((candidate) => decodeTrack(candidate));
  const queue: Array<CompactTrack> = [];
  const renumbered = decoded.map((candidate) => {
    if (Option.isNone(candidate)) return -1;
    queue.push(candidate.value);
    return queue.length - 1;
  });
  if (queue.length === 0) return emptyQueue;
  const kept = stored.value.order.flatMap((index) => {
    const next = renumbered[index] ?? -1;
    return next < 0 ? [] : [next];
  });
  const order = isPermutation(kept, queue.length) ? kept : identityOrder(queue.length);
  const current = renumbered[stored.value.order[stored.value.cursor] ?? -1] ?? -1;
  const cursor = order.indexOf(current);
  if (cursor < 0) return { queue, order, cursor: 0, position: 0 };
  return { queue, order, cursor, position: Math.max(0, stored.value.position) };
};

const scrobbleThreshold = (track: CompactTrack): number => Math.min(240, track.durationMs / 2000);

const restored = storedQueue();
const initialBoost = storedVolumeBoost();

const initialState: PlayerState = {
  ...restored,
  playing: false,
  status: "idle",
  buffered: 0,
  volume: storedVolume(initialBoost),
  volumeBoost: initialBoost,
  equalizer: storedEqualizer(),
  muted: storedMuted(),
  rate: storedRate(),
  shuffle: storedShuffle(),
  repeat: storedRepeat(),
  scrobbled: (() => {
    const track = restored.queue[restored.order[restored.cursor] ?? -1];
    return track !== undefined && restored.position >= scrobbleThreshold(track);
  })(),
};

const stateAtom = Atom.make(initialState).pipe(Atom.keepAlive);
const playerRegistry = AtomRegistry.make();
const sleepTimerAtom = Atom.make<SleepTimer>(
  Option.getOrElse(decodeSleepTimer(storedValue(SLEEP_TIMER_KEY)), () => sleepTimerOff),
).pipe(Atom.keepAlive);
playerRegistry.mount(stateAtom);

const read = (): PlayerState => playerRegistry.get(stateAtom);

let queueSave: ReturnType<typeof setTimeout> | undefined;

const saveQueue = (): void => {
  queueSave = undefined;
  const state = read();
  if (state.queue.length === 0) {
    forget(QUEUE_KEY);
    return;
  }
  persist(
    QUEUE_KEY,
    JSON.stringify({
      tracks: state.queue.map(compactTrack),
      order: state.order,
      cursor: state.cursor,
      position: state.position,
    }),
  );
};

const scheduleQueueSave = (): void => {
  if (queueSave !== undefined || browserStorage() === undefined) return;
  queueSave = setTimeout(saveQueue, QUEUE_SAVE_DELAY_MS);
};

const flushQueueSave = (): void => {
  if (queueSave === undefined) return;
  clearTimeout(queueSave);
  saveQueue();
};

if (typeof window !== "undefined") window.addEventListener("pagehide", flushQueueSave);

const write = (update: (state: PlayerState) => PlayerState, offlineUrl?: string): void => {
  const before = read();
  playerRegistry.update(stateAtom, update);
  const after = read();
  if (
    before.queue !== after.queue ||
    before.order !== after.order ||
    before.cursor !== after.cursor ||
    before.position !== after.position
  ) {
    scheduleQueueSave();
  }
  syncAudio(offlineUrl);
};

const queueIndexOf = (state: PlayerState): number => state.order[state.cursor] ?? -1;

const currentOf = (state: PlayerState): CompactTrack | null =>
  state.queue[queueIndexOf(state)] ?? null;

const at = (state: PlayerState, order: ReadonlyArray<number>, cursor: number): PlayerState => ({
  ...state,
  order,
  cursor,
  position: 0,
  buffered: 0,
  status: "loading",
  scrobbled: false,
  playing: order.length > 0,
});

let audio: HTMLAudioElement | undefined;
let audioContext: AudioContext | undefined;
let eqFilters: ReadonlyArray<BiquadFilterNode> = [];
let gainNode: GainNode | undefined;
let source: string | undefined;
let generation = 0;
let loadedTrackId: string | null = currentOf(initialState)?.id ?? null;
let lastNotifiedTrackId: string | null = loadedTrackId;
let awaitingSource = loadedTrackId !== null;
let pendingLoad = false;
let soughtToEnd = false;
let pausedAtDeadline = false;
let offlinePlaybackId: string | null = null;

const mediaSessionOf = (): MediaSession | undefined => {
  if (typeof navigator === "undefined") return undefined;
  if (!("mediaSession" in navigator)) return undefined;
  return navigator.mediaSession;
};

const markPlaying = (value: boolean): void => {
  write((state) => (state.playing === value ? state : { ...state, playing: value }));
  const mediaSession = mediaSessionOf();
  if (mediaSession === undefined) return;
  mediaSession.playbackState = value ? "playing" : "paused";
};

const ensureAudioGraph = (element: HTMLAudioElement): GainNode | undefined => {
  if (gainNode !== undefined) return gainNode;
  if (typeof AudioContext === "undefined") return undefined;
  let context: AudioContext | undefined;
  try {
    context = new AudioContext();
    const mediaSource = context.createMediaElementSource(element);
    const gain = context.createGain();
    let tail: AudioNode = mediaSource;
    const filters: Array<BiquadFilterNode> = [];
    if (typeof context.createBiquadFilter === "function") {
      for (const frequency of EQUALIZER_FREQUENCIES) {
        const filter = context.createBiquadFilter();
        filter.type = "peaking";
        filter.frequency.value = frequency;
        filter.Q.value = EQUALIZER_Q;
        filter.gain.value = 0;
        tail.connect(filter);
        tail = filter;
        filters.push(filter);
      }
    }
    tail.connect(gain);
    gain.connect(context.destination);
    audioContext = context;
    eqFilters = filters;
    gainNode = gain;
    return gain;
  } catch {
    void context?.close().catch(() => undefined);
    return undefined;
  }
};

const resumeAudioContext = (): void => {
  if (audioContext?.state === "suspended") {
    void audioContext.resume().catch(() => undefined);
  }
};

const applyEqualizerFilters = (equalizer: EqualizerState): void => {
  for (let index = 0; index < eqFilters.length; index += 1) {
    const filter = eqFilters[index];
    if (filter === undefined) continue;
    filter.gain.value = equalizer.enabled ? (equalizer.bands[index] ?? 0) : 0;
  }
};

const needsAudioGraph = (state: PlayerState): boolean =>
  state.volume > MAX_NORMAL_VOLUME || state.equalizer.enabled;

const applyOutput = (state: PlayerState): void => {
  if (audio === undefined) return;
  audio.muted = state.muted;
  audio.playbackRate = state.rate;
  if (needsAudioGraph(state) && gainNode === undefined) {
    ensureAudioGraph(audio);
  }
  if (gainNode !== undefined) {
    audio.volume = MAX_NORMAL_VOLUME;
    applyEqualizerFilters(state.equalizer);
    gainNode.gain.value = state.muted ? 0 : state.volume;
    resumeAudioContext();
    return;
  }
  audio.volume = Math.min(MAX_NORMAL_VOLUME, Math.max(0, state.volume));
};

const releaseSource = (): void => {
  if (source !== undefined && source.startsWith("blob:")) URL.revokeObjectURL(source);
  source = undefined;
};

const updateMediaPosition = (position: number): void => {
  const mediaSession = mediaSessionOf();
  const state = read();
  const track = currentOf(state);
  if (mediaSession === undefined || track === null) return;
  const duration = track.durationMs / 1000;
  if (duration <= 0) return;
  try {
    mediaSession.setPositionState({
      duration,
      position: Math.min(Math.max(position, 0), duration),
      playbackRate: state.rate,
    });
  } catch {
    return;
  }
};

const completeScrobble = (track: CompactTrack, value: number): void => {
  void api.scrobbles
    .create({
      trackId: track.id,
      playedAt: new Date().toISOString(),
      durationPlayedMs: Math.round(value * 1000),
      source: "pwa",
    })
    .catch(() => undefined);
};

const recordPosition = (value: number): void => {
  const state = read();
  if (state.position === value) return;
  const track = currentOf(state);
  const crossed = track !== null && !state.scrobbled && value >= scrobbleThreshold(track);
  write((current) => ({ ...current, position: value, scrobbled: current.scrobbled || crossed }));
  if (crossed && track !== null) completeScrobble(track, value);
  updateMediaPosition(value);
};

const bufferedEnd = (element: HTMLAudioElement): number => {
  const ranges = element.buffered;
  for (let index = 0; index < ranges.length; index += 1) {
    const start = ranges.start(index);
    const end = ranges.end(index);
    if (element.currentTime >= start && element.currentTime <= end) return end;
  }
  return 0;
};

const recordBuffered = (element: HTMLAudioElement): void => {
  const end = bufferedEnd(element);
  if (read().buffered === end) return;
  write((current) => ({ ...current, buffered: end }));
};

const setStatus = (status: PlaybackStatus): void => {
  if (read().status === status) return;
  write((current) => ({ ...current, status }));
};

const playElement = (): void => {
  if (expireSleepTimer()) return;
  soughtToEnd = false;
  resumeAudioContext();
  const track = currentOf(read());
  if (awaitingSource && track !== null) {
    load(track, read().position);
    return;
  }
  if (pendingLoad) return;
  const element = audio;
  if (element === undefined) return;
  void element.play().catch(() => markPlaying(false));
};

const restart = (): void => {
  const current = currentOf(read());
  if (current === null) return;
  recordPosition(0);
  if (awaitingSource || audio === undefined) {
    load(current, 0);
    return;
  }
  if (pendingLoad) return;
  audio.currentTime = 0;
  playElement();
};

const stop = (): void => {
  const element = audio;
  markPlaying(false);
  if (element === undefined) return;
  element.pause();
};

let sleepWakeup: ReturnType<typeof setTimeout> | undefined;

const scheduleSleepWakeup = (timer: SleepTimer): void => {
  clearTimeout(sleepWakeup);
  sleepWakeup = undefined;
  if (timer.mode !== "deadline") return;
  sleepWakeup = setTimeout(
    () => {
      if (!expireSleepTimer()) scheduleSleepWakeup(playerRegistry.get(sleepTimerAtom));
    },
    Math.min(MAX_TIMEOUT_MS, Math.max(0, timer.deadline - Date.now())),
  );
};

const saveSleepTimer = (timer: SleepTimer): void => {
  if (timer.mode === "off") forget(SLEEP_TIMER_KEY);
  else persist(SLEEP_TIMER_KEY, encodeSleepTimer(timer));
  playerRegistry.set(sleepTimerAtom, timer);
  scheduleSleepWakeup(timer);
};

export const cancelSleepTimer = (): void => saveSleepTimer(sleepTimerOff);

export const armTrackEndSleepTimer = (): void => saveSleepTimer({ mode: "track-end" });

export const armTimedSleepTimer = (minutes: typeof SleepMinutes.Type): void =>
  saveSleepTimer({ mode: "deadline", deadline: Date.now() + minutes * minuteMs });

const expireSleepTimer = (): boolean => {
  const timer = playerRegistry.get(sleepTimerAtom);
  if (timer.mode !== "deadline" || timer.deadline > Date.now()) return false;
  cancelSleepTimer();
  pausedAtDeadline = true;
  const cancelledLoad = pendingLoad;
  if (cancelledLoad) {
    generation += 1;
    pendingLoad = false;
    awaitingSource = true;
  }
  stop();
  if (cancelledLoad) setStatus("idle");
  return true;
};

export const advance = (): AdvanceResult => {
  if (expireSleepTimer()) return "stopped";
  if (playerRegistry.get(sleepTimerAtom).mode === "track-end") {
    cancelSleepTimer();
    stop();
    return "stopped";
  }
  const state = read();
  if (state.order.length === 0) return "stopped";
  const before = currentOf(state)?.id ?? null;
  const move = (cursor: number): AdvanceResult => {
    write((current) => at(current, current.order, cursor));
    if ((currentOf(read())?.id ?? null) === before) {
      restart();
      return "restart";
    }
    return "changed";
  };
  if (state.repeat === "one") {
    restart();
    return "restart";
  }
  if (state.cursor + 1 < state.order.length) return move(state.cursor + 1);
  if (state.repeat !== "all") {
    stop();
    return "stopped";
  }
  if (state.order.length === 1) {
    restart();
    return "restart";
  }
  return move(0);
};

const metadata = (track: CompactTrack): MediaMetadata => {
  const artwork =
    track.coverId === null
      ? []
      : [{ src: api.urls.cover("album", track.coverId), sizes: "512x512" }];
  return new MediaMetadata({
    title: track.title,
    artist: track.artists.map((artist) => artist.name).join(" · "),
    album: track.albumTitle ?? "",
    artwork,
  });
};

const bindMediaSession = (): void => {
  const mediaSession = mediaSessionOf();
  if (mediaSession === undefined) return;
  mediaSession.setActionHandler("play", playElement);
  mediaSession.setActionHandler("pause", stop);
  mediaSession.setActionHandler("nexttrack", () => {
    next();
  });
  mediaSession.setActionHandler("previoustrack", () => {
    if (!previous()) seekTo(0);
  });
  mediaSession.setActionHandler("seekto", ({ seekTime }) => {
    if (seekTime !== undefined) seekTo(seekTime);
  });
  mediaSession.setActionHandler("seekbackward", ({ seekOffset }) => {
    seekBy(-(seekOffset ?? 10));
  });
  mediaSession.setActionHandler("seekforward", ({ seekOffset }) => {
    seekBy(seekOffset ?? 10);
  });
  mediaSession.setActionHandler("stop", stop);
};

const bindAudio = (): HTMLAudioElement | undefined => {
  if (typeof Audio === "undefined") return undefined;
  if (audio !== undefined) return audio;
  const created = new Audio();
  created.preload = "metadata";
  created.addEventListener("play", () => {
    if (created.paused || pendingLoad || awaitingSource || expireSleepTimer()) return;
    pausedAtDeadline = false;
    resumeAudioContext();
    markPlaying(true);
  });
  created.addEventListener("playing", () => {
    if (pendingLoad || awaitingSource) return;
    setStatus("ready");
    recordBuffered(created);
  });
  created.addEventListener("canplay", () => {
    if (pendingLoad || awaitingSource) return;
    setStatus("ready");
    recordBuffered(created);
  });
  const markBuffering = (): void => {
    if (!pendingLoad && !awaitingSource) setStatus("loading");
  };
  created.addEventListener("waiting", markBuffering);
  created.addEventListener("stalled", markBuffering);
  created.addEventListener("error", () => {
    if (pendingLoad || awaitingSource || currentOf(read()) === null) return;
    setStatus("error");
    markPlaying(false);
  });
  created.addEventListener("pause", () => markPlaying(false));
  created.addEventListener("timeupdate", () => {
    expireSleepTimer();
    if (pendingLoad || awaitingSource) return;
    recordPosition(created.currentTime);
    recordBuffered(created);
  });
  created.addEventListener("progress", () => recordBuffered(created));
  created.addEventListener("seeked", () => {
    if (pendingLoad || awaitingSource) return;
    recordPosition(created.currentTime);
    recordBuffered(created);
  });
  created.addEventListener("ended", () => {
    if (!created.ended || pendingLoad || awaitingSource || pausedAtDeadline) return;
    if (soughtToEnd && playerRegistry.get(sleepTimerAtom).mode === "track-end") {
      stop();
      return;
    }
    advance();
  });
  audio = created;
  applyOutput(read());
  bindMediaSession();
  return created;
};

const silence = (): void => {
  generation += 1;
  awaitingSource = false;
  pendingLoad = false;
  lastNotifiedTrackId = null;
  const element = audio;
  if (element === undefined) return;
  element.pause();
  element.removeAttribute("src");
  element.load();
  releaseSource();
  write((current) => ({ ...current, status: "idle", buffered: 0 }));
  const mediaSession = mediaSessionOf();
  if (mediaSession !== undefined) mediaSession.metadata = null;
};

const load = (track: CompactTrack, startAt = 0, offlineUrl?: string): void => {
  const element = bindAudio();
  generation += 1;
  awaitingSource = false;
  pendingLoad = false;
  soughtToEnd = false;
  pausedAtDeadline = false;
  const token = generation;
  if (element === undefined) {
    if (offlineUrl !== undefined) URL.revokeObjectURL(offlineUrl);
    return;
  }
  element.pause();
  setStatus("loading");
  pendingLoad = true;
  const resolved = offlineUrl === undefined ? streamUrlFor(track) : Promise.resolve(offlineUrl);
  const failed = (): void => {
    pendingLoad = false;
    if (offlinePlaybackId === track.id) {
      element.removeAttribute("src");
      releaseSource();
    }
    setStatus("error");
    markPlaying(false);
  };
  void resolved
    .then((url) => {
      if (token !== generation || expireSleepTimer()) {
        if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
        return;
      }
      if (url === null) return failed();
      pendingLoad = false;
      releaseSource();
      source = url;
      element.src = url;
      if (startAt > 0) {
        element.addEventListener(
          "loadedmetadata",
          () => {
            if (token !== generation) return;
            if (
              startAt >= element.duration &&
              playerRegistry.get(sleepTimerAtom).mode === "track-end"
            ) {
              element.currentTime = 0;
              return;
            }
            element.currentTime = startAt;
          },
          { once: true },
        );
      }
      element.load();
      applyOutput(read());
      void element.play().catch(() => markPlaying(false));
    })
    .catch(() => {
      if (token === generation) failed();
    });
  const mediaSession = mediaSessionOf();
  if (mediaSession !== undefined) mediaSession.metadata = metadata(track);
  updateMediaPosition(startAt);
};

const announceTrackChange = (track: CompactTrack): void => {
  if (lastNotifiedTrackId === track.id) return;
  lastNotifiedTrackId = track.id;
  notifyTrackChange(track);
};

const syncAudio = (offlineUrl?: string): void => {
  const state = read();
  const track = currentOf(state);
  const id = track?.id ?? null;
  if (id !== offlinePlaybackId) offlinePlaybackId = null;
  if (track !== null && offlineUrl !== undefined) {
    loadedTrackId = track.id;
    announceTrackChange(track);
    load(track, 0, offlineUrl);
    return;
  }
  if (id === loadedTrackId) {
    if (track !== null && state.playing && (awaitingSource || audio === undefined)) {
      load(track, state.position);
    }
    return;
  }
  loadedTrackId = id;
  if (track === null) {
    silence();
    return;
  }
  announceTrackChange(track);
  load(track);
};

const fold = (state: PlayerState): CompactTrack | null => currentOf(state);
const folded = stateAtom.pipe(Atom.map(fold));
const volumeBoostAtom = stateAtom.pipe(Atom.map((state) => state.volumeBoost));
const equalizerAtom = stateAtom.pipe(Atom.map((state) => state.equalizer));

const snapshots = (): Stream.Stream<PlayerState> =>
  AtomRegistry.toStream(playerRegistry, stateAtom);

const streamUrlFor = async (track: CompactTrack): Promise<string | null> => {
  const offlineOnly = offlinePlaybackId === track.id;
  const cached = await offline.streamUrl(track.id);
  return offlineOnly ? cached : (cached ?? api.urls.stream(track.id, { format: "aac" }));
};

export const player = {
  state: (): PlayerState => read(),
  queue: (): ReadonlyArray<CompactTrack> => read().queue,
  index: (): number => queueIndexOf(read()),
  current: (): CompactTrack | null => playerRegistry.get(folded),
  playing: (): boolean => read().playing,
  status: (): PlaybackStatus => read().status,
  position: (): number => read().position,
  buffered: (): number => read().buffered,
  volume: (): number => read().volume,
  volumeBoost: (): boolean => read().volumeBoost,
  volumeBoostChanges: (): Stream.Stream<boolean> =>
    AtomRegistry.toStream(playerRegistry, volumeBoostAtom),
  equalizer: (): EqualizerState => read().equalizer,
  equalizerChanges: (): Stream.Stream<EqualizerState> =>
    AtomRegistry.toStream(playerRegistry, equalizerAtom),
  muted: (): boolean => read().muted,
  rate: (): number => read().rate,
  shuffle: (): boolean => read().shuffle,
  repeat: (): RepeatMode => read().repeat,
  sleepTimer: (): SleepTimer => playerRegistry.get(sleepTimerAtom),
  sleepTimerChanges: (): Stream.Stream<SleepTimer> =>
    AtomRegistry.toStream(playerRegistry, sleepTimerAtom),
  changes: snapshots,
  states: (): Stream.Stream<CompactTrack | null> => AtomRegistry.toStream(playerRegistry, folded),
};

export const stopForSignOut = (): void => {
  stop();
  silence();
  awaitingSource = currentOf(read()) !== null;
};

export const retry = (): void => {
  loadedTrackId = null;
  write((state) => ({ ...state, status: "loading", buffered: 0 }));
};

export const playOfflineTrack = async (track: PlayableTrack): Promise<boolean> => {
  const token = generation;
  const url = await offline.streamUrl(track.id);
  if (url === null) return false;
  if (token !== generation) {
    URL.revokeObjectURL(url);
    return false;
  }
  offlinePlaybackId = track.id;
  write((state) => at({ ...state, queue: [compactTrack(track)] }, [0], 0), url);
  return true;
};

export const playQueue = (tracks: ReadonlyArray<PlayableTrack>, start: number): void => {
  offlinePlaybackId = null;
  const previousId = currentOf(read())?.id ?? null;
  const normalized = tracks.map(compactTrack);
  write((state) => {
    const last = Math.max(normalized.length - 1, 0);
    const first = Math.min(Math.max(start, 0), last);
    const order = state.shuffle
      ? shuffledOrder(normalized.length, first)
      : identityOrder(normalized.length);
    return at({ ...state, queue: normalized }, order, state.shuffle ? 0 : first);
  });
  if (previousId !== null && currentOf(read())?.id === previousId) restart();
};

export const enqueue = (track: PlayableTrack): void => {
  const normalized = compactTrack(track);
  write((state) => {
    const queue = [...state.queue, normalized];
    if (state.order.length === 0) return at({ ...state, queue }, [0], 0);
    return { ...state, queue, order: [...state.order, queue.length - 1] };
  });
};

export const enqueueNext = (track: PlayableTrack): void => {
  const normalized = compactTrack(track);
  write((state) => {
    const queue = [...state.queue, normalized];
    const appended = queue.length - 1;
    const order = [
      ...state.order.slice(0, state.cursor + 1),
      appended,
      ...state.order.slice(state.cursor + 1),
    ];
    if (state.order.length === 0) return at({ ...state, queue }, [appended], 0);
    return { ...state, queue, order };
  });
};

export const removeAt = (position: number): void => {
  write((state) => {
    if (position < 0 || position >= state.queue.length) return state;
    const queue = state.queue.filter((_, index) => index !== position);
    const order = state.order
      .filter((index) => index !== position)
      .map((index) => (index > position ? index - 1 : index));
    if (queue.length === 0) {
      return {
        ...state,
        queue,
        order: [],
        cursor: -1,
        position: 0,
        buffered: 0,
        status: "idle",
        scrobbled: false,
        playing: false,
      };
    }
    const removedCurrent = queueIndexOf(state) === position;
    if (!removedCurrent) {
      const current = queueIndexOf(state) - (position < queueIndexOf(state) ? 1 : 0);
      return { ...state, queue, order, cursor: Math.max(order.indexOf(current), 0) };
    }
    return at({ ...state, queue }, order, Math.min(state.cursor, order.length - 1));
  });
};

export const snapshotQueue = (): QueueSnapshot => {
  const state = read();
  return {
    queue: state.queue,
    order: state.order,
    cursor: state.cursor,
    position: state.position,
    scrobbled: state.scrobbled,
  };
};

export const restoreQueue = (snapshot: QueueSnapshot): void => {
  if (snapshot.queue.length === 0) return;
  const target = snapshot.queue[snapshot.order[snapshot.cursor] ?? -1] ?? null;
  loadedTrackId = target?.id ?? null;
  lastNotifiedTrackId = loadedTrackId;
  awaitingSource = target !== null;
  pendingLoad = false;
  write((state) => ({
    ...state,
    queue: snapshot.queue,
    order: snapshot.order,
    cursor: snapshot.cursor,
    position: snapshot.position,
    buffered: 0,
    status: "idle",
    scrobbled: snapshot.scrobbled,
    playing: false,
  }));
};

export const clearQueue = (): void => {
  write((state) => ({
    ...state,
    queue: [],
    order: [],
    cursor: -1,
    position: 0,
    buffered: 0,
    status: "idle",
    scrobbled: false,
    playing: false,
  }));
};

export const jumpTo = (position: number): void => {
  const previousId = currentOf(read())?.id ?? null;
  write((state) => {
    const cursor = state.order.indexOf(position);
    if (cursor < 0) return state;
    return at(state, state.order, cursor);
  });
  if (previousId !== null && currentOf(read())?.id === previousId) restart();
};

export const next = (): boolean => {
  const state = read();
  if (state.order.length === 0) return false;
  if (state.cursor + 1 < state.order.length) {
    write((current) => at(current, current.order, current.cursor + 1));
    return true;
  }
  if (state.repeat === "all") {
    write((current) => at(current, current.order, 0));
    return true;
  }
  return false;
};

export const previous = (): boolean => {
  const state = read();
  if (state.order.length === 0) return false;
  if (state.cursor > 0) {
    write((current) => at(current, current.order, current.cursor - 1));
    return true;
  }
  if (state.repeat === "all") {
    write((current) => at(current, current.order, current.order.length - 1));
    return true;
  }
  return false;
};

export const toggleShuffle = (): void => {
  write((state) => {
    if (state.queue.length === 0) return { ...state, shuffle: !state.shuffle };
    const current = queueIndexOf(state);
    if (state.shuffle) {
      return {
        ...state,
        shuffle: false,
        order: identityOrder(state.queue.length),
        cursor: current,
      };
    }
    return {
      ...state,
      shuffle: true,
      order: shuffledOrder(state.queue.length, current),
      cursor: 0,
    };
  });
  persist(SHUFFLE_KEY, String(read().shuffle));
};

export const cycleRepeat = (): void => {
  write((state) => ({
    ...state,
    repeat: state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off",
  }));
  persist(REPEAT_KEY, read().repeat);
};

export const setVolume = (value: number): void => {
  const volume = clampVolume(value, read().volumeBoost);
  persist(VOLUME_KEY, String(volume));
  write((state) => ({ ...state, volume, muted: volume > 0 ? false : state.muted }));
  applyOutput(read());
};

export const setVolumeBoost = (enabled: boolean): void => {
  if (enabled) persist(VOLUME_BOOST_KEY, "true");
  else forget(VOLUME_BOOST_KEY);
  const before = read();
  const volume = clampVolume(before.volume, enabled);
  if (volume !== before.volume) persist(VOLUME_KEY, String(volume));
  write((state) => ({ ...state, volumeBoost: enabled, volume }));
  applyOutput(read());
};

const updateEqualizer = (next: EqualizerState): void => {
  const normalized: EqualizerState = {
    enabled: next.enabled,
    bands: normalizeEqualizerBands(next.bands),
  };
  persist(EQUALIZER_KEY, encodeEqualizerState(normalized));
  write((state) => ({ ...state, equalizer: normalized }));
  applyOutput(read());
};

export const setEqualizerEnabled = (enabled: boolean): void => {
  updateEqualizer({ ...read().equalizer, enabled });
};

export const setEqualizerBand = (index: number, gainDb: number): void => {
  if (index < 0 || index >= EQUALIZER_FREQUENCIES.length) return;
  const current = read().equalizer;
  const bands = current.bands.map((value, bandIndex) =>
    bandIndex === index ? clampBandGain(gainDb) : value,
  );
  updateEqualizer({ ...current, bands });
};

export const applyEqualizerPreset = (preset: BuiltinEqualizerPreset): void => {
  updateEqualizer({ ...read().equalizer, bands: [...EQUALIZER_PRESETS[preset]] });
};

export const resetEqualizer = (): void => {
  updateEqualizer({ ...read().equalizer, bands: [...EQUALIZER_PRESETS.flat] });
};

export const toggleMute = (): void => {
  const muted = !read().muted;
  persist(MUTED_KEY, String(muted));
  write((state) => ({ ...state, muted }));
  applyOutput(read());
};

export const setRate = (value: number): void => {
  const rate = clampRate(value);
  persist(RATE_KEY, String(rate));
  write((state) => ({ ...state, rate }));
  applyOutput(read());
  updateMediaPosition(read().position);
};

export const cycleRate = (): void => {
  const current = RATES.indexOf(read().rate);
  setRate(RATES[(current + 1) % RATES.length] ?? 1);
};

export const togglePlay = (): void => {
  const element = bindAudio();
  if (element === undefined) return;
  if (element.paused) playElement();
  else element.pause();
};

export const seekTo = (value: number): void => {
  if (pendingLoad) return;
  const target = Math.max(0, value);
  recordPosition(target);
  const element = audio;
  if (element === undefined || awaitingSource) return;
  soughtToEnd = target >= element.duration;
  element.currentTime = target;
};

export const seekBy = (delta: number): void => {
  const element = audio;
  if (element === undefined || awaitingSource) {
    seekTo(read().position + delta);
    return;
  }
  seekTo(element.currentTime + delta);
};

const reordered = <A>(items: ReadonlyArray<A>, from: number, to: number): ReadonlyArray<A> => {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return items;
  next.splice(to, 0, moved);
  return next;
};

export const move = (from: number, to: number): void => {
  write((state) => {
    const last = state.order.length - 1;
    if (from === to || from < 0 || to < 0 || from > last || to > last) return state;
    const playOrder = reordered(state.order, from, to);
    const cursor = playOrder.indexOf(queueIndexOf(state));
    if (state.shuffle) return { ...state, order: playOrder, cursor };
    const queue = playOrder.flatMap((index) => {
      const track = state.queue[index];
      return track === undefined ? [] : [track];
    });
    return { ...state, queue, order: identityOrder(queue.length), cursor };
  });
};

export const moveToNext = (from: number): void => {
  const cursor = read().cursor;
  if (from === cursor) return;
  move(from, from < cursor ? cursor : cursor + 1);
};

if (!expireSleepTimer()) scheduleSleepWakeup(player.sleepTimer());
if (typeof window !== "undefined") {
  window.addEventListener("pageshow", expireSleepTimer);
  window.addEventListener("focus", expireSleepTimer);
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", expireSleepTimer);
}
