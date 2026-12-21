import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CompactTrackSchema, compactTrack, type CompactTrack } from "./compact-track.ts";
import { decodeEqualizerState, type EqualizerState } from "./equalizer.ts";
import { SleepTimer, sleepTimerOff } from "./sleep-timer.ts";

export type RepeatMode = "off" | "all" | "one";

export interface QueueSnapshot {
  readonly queue: ReadonlyArray<CompactTrack>;
  readonly order: ReadonlyArray<number>;
  readonly cursor: number;
  readonly position: number;
  readonly scrobbled: boolean;
}

export interface RestoredQueue {
  readonly queue: ReadonlyArray<CompactTrack>;
  readonly order: ReadonlyArray<number>;
  readonly cursor: number;
  readonly position: number;
}

export const VOLUME_KEY = "sonar.player.volume";
export const VOLUME_BOOST_KEY = "sonar.player.volume-boost";
export const EQUALIZER_KEY = "sonar.player.equalizer";
export const GAPLESS_KEY = "sonar.player.gapless";
export const CROSSFADE_KEY = "sonar.player.crossfade-seconds";
export const NORMALIZATION_KEY = "sonar.player.normalization";
export const MUTED_KEY = "sonar.player.muted";
export const RATE_KEY = "sonar.player.rate";
export const SHUFFLE_KEY = "sonar.player.shuffle";
export const REPEAT_KEY = "sonar.player.repeat";
export const QUEUE_KEY = "sonar.player.queue";
export const SLEEP_TIMER_KEY = "sonar.player.sleep-timer";
export const AUTOPLAY_KEY = "sonar.player.autoplay";
export const PRELOAD_KEY = "sonar.player.preload";

export const MAX_CROSSFADE_SECONDS = 12;
export const MAX_PRELOAD_TRACKS = 10;
export const MAX_PRELOAD_MINUTES = 60;
export const MAX_NORMAL_VOLUME = 1;
export const MAX_BOOSTED_VOLUME = 2;
export const QUEUE_SAVE_DELAY_MS = 1000;
export const MIN_RATE = 0.5;
export const MAX_RATE = 2;
export const RATE_STEP = 0.05;
export const PRESET_RATES: ReadonlyArray<number> = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export const identityOrder = (length: number): ReadonlyArray<number> =>
  Array.from({ length }, (_, index) => index);

export const shuffleIndices = (indices: ReadonlyArray<number>): ReadonlyArray<number> => {
  const shuffled = [...indices];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    const value = shuffled[index] ?? 0;
    shuffled[index] = shuffled[swap] ?? 0;
    shuffled[swap] = value;
  }
  return shuffled;
};

export const shuffledOrder = (length: number, first: number): ReadonlyArray<number> => [
  first,
  ...shuffleIndices(identityOrder(length).filter((index) => index !== first)),
];

export const maxVolumeFor = (boost: boolean): number =>
  boost ? MAX_BOOSTED_VOLUME : MAX_NORMAL_VOLUME;

export const clampVolume = (value: number, boost: boolean): number =>
  Math.min(maxVolumeFor(boost), Math.max(0, value));

export const clampRate = (value: number): number => {
  if (!Number.isFinite(value)) return 1;
  const bounded = Math.min(MAX_RATE, Math.max(MIN_RATE, value));
  return Number((Math.round(bounded / RATE_STEP) * RATE_STEP).toFixed(2));
};

export const clampCrossfadeSeconds = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_CROSSFADE_SECONDS, Math.max(0, Math.round(value)));
};

export const browserStorage = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

export const storedValue = (key: string): string | null => {
  try {
    return browserStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

export const persist = (key: string, value: string): void => {
  try {
    browserStorage()?.setItem(key, value);
  } catch {
    return;
  }
};

export const forget = (key: string): void => {
  try {
    browserStorage()?.removeItem(key);
  } catch {
    return;
  }
};

export const storedVolumeBoost = (): boolean => storedValue(VOLUME_BOOST_KEY) === "true";

export const storedEqualizer = (): EqualizerState =>
  decodeEqualizerState(storedValue(EQUALIZER_KEY));

export const storedGapless = (): boolean => storedValue(GAPLESS_KEY) !== "false";

export const storedCrossfadeSeconds = (): number => {
  const raw = storedValue(CROSSFADE_KEY);
  if (raw === null) return 0;
  return clampCrossfadeSeconds(Number(raw));
};

export const storedNormalization = (): boolean => storedValue(NORMALIZATION_KEY) === "true";

export const storedVolume = (boost: boolean): number => {
  const raw = storedValue(VOLUME_KEY);
  if (raw === null) return 1;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampVolume(parsed, boost) : 1;
};

export const storedAutoplay = (): boolean => storedValue(AUTOPLAY_KEY) !== "false";

export const storedMuted = (): boolean => storedValue(MUTED_KEY) === "true";

export const storedShuffle = (): boolean => storedValue(SHUFFLE_KEY) === "true";

export const storedRepeat = (): RepeatMode => {
  const raw = storedValue(REPEAT_KEY);
  return raw === "all" || raw === "one" ? raw : "off";
};

export const storedRate = (): number => {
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

const emptyQueue: RestoredQueue = { queue: [], order: [], cursor: -1, position: 0 };

const isPermutation = (order: ReadonlyArray<number>, length: number): boolean =>
  order.length === length && new Set(order).size === length;

export const storedQueue = (): RestoredQueue => {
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

export const persistQueue = (state: RestoredQueue): void => {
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

export const PreloadAheadSchema = Schema.Struct({
  tracks: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_PRELOAD_TRACKS })),
  minutes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_PRELOAD_MINUTES })),
});
export type PreloadAhead = typeof PreloadAheadSchema.Type;

const LegacyPreloadAheadSchema = Schema.Union([
  Schema.Struct({
    unit: Schema.Literal("tracks"),
    value: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_PRELOAD_TRACKS })),
  }),
  Schema.Struct({
    unit: Schema.Literal("minutes"),
    value: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_PRELOAD_MINUTES })),
  }),
]);

export const DEFAULT_PRELOAD_AHEAD: PreloadAhead = { tracks: 3, minutes: 5 };

const PreloadAheadJson = Schema.fromJsonString(
  Schema.Union([PreloadAheadSchema, LegacyPreloadAheadSchema]),
);
const decodePreloadAheadJson = Schema.decodeUnknownOption(PreloadAheadJson);
const encodePreloadAheadJson = Schema.encodeSync(Schema.fromJsonString(PreloadAheadSchema));

export const clampPreloadAhead = (input: PreloadAhead): PreloadAhead => {
  if (!Number.isFinite(input.tracks) || !Number.isFinite(input.minutes)) {
    return DEFAULT_PRELOAD_AHEAD;
  }
  return {
    tracks: Math.min(MAX_PRELOAD_TRACKS, Math.max(0, Math.round(input.tracks))),
    minutes: Math.min(MAX_PRELOAD_MINUTES, Math.max(0, Math.round(input.minutes))),
  };
};

export const decodePreloadAhead = (raw: string | null): PreloadAhead => {
  if (raw === null) return DEFAULT_PRELOAD_AHEAD;
  const decoded = decodePreloadAheadJson(raw);
  if (Option.isNone(decoded)) return DEFAULT_PRELOAD_AHEAD;
  const value = decoded.value;
  if ("unit" in value) {
    return {
      tracks: value.unit === "tracks" ? value.value : 0,
      minutes: value.unit === "minutes" ? value.value : 0,
    };
  }
  return value;
};

export const storedPreloadAhead = (): PreloadAhead => decodePreloadAhead(storedValue(PRELOAD_KEY));

export const persistPreloadAhead = (setting: PreloadAhead): void => {
  persist(PRELOAD_KEY, encodePreloadAheadJson(clampPreloadAhead(setting)));
};

export const storedSleepTimer = (): SleepTimer =>
  Option.getOrElse(decodeSleepTimer(storedValue(SLEEP_TIMER_KEY)), () => sleepTimerOff);

export const persistSleepTimer = (timer: SleepTimer): void => {
  if (timer.mode === "off") forget(SLEEP_TIMER_KEY);
  else persist(SLEEP_TIMER_KEY, encodeSleepTimer(timer));
};
