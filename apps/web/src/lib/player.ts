import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import {
  AUTOPLAY_SIMILAR_LIMIT,
  autoplaySeeds,
  freshCandidates,
  shouldExtendQueue,
} from "./autoplay.ts";
import { api } from "./client.ts";
import { compactTrack, type CompactTrack, type PlayableTrack } from "./compact-track.ts";
import { connectivity } from "./connectivity.ts";
import { offline } from "./offline.ts";
import { offlinePlaybackLocked } from "./offline-access.ts";
import { isRemoteServer } from "./servers.ts";
import { preload } from "./preload.ts";
import { computePreloadWindow } from "./preload-window.ts";
import {
  EQUALIZER_FREQUENCIES,
  EQUALIZER_PRESETS,
  clampBandGain,
  encodeEqualizerState,
  normalizeEqualizerBands,
  type BuiltinEqualizerPreset,
  type EqualizerState,
} from "./equalizer.ts";
import { normalizationLinearGain } from "./loudness.ts";
import { startBrowserMachine } from "./machine-runtime.ts";
import { createPlayerDspGraph, type AudioDeck } from "./player-dsp.ts";
import {
  lifecyclePlayingOf,
  lifecycleStatusOf,
  startPlayerLifecycleMachine,
} from "./player-lifecycle-machine.ts";
import {
  AUTOPLAY_KEY,
  CROSSFADE_KEY,
  EQUALIZER_KEY,
  GAPLESS_KEY,
  MAX_NORMAL_VOLUME,
  MUTED_KEY,
  NORMALIZATION_KEY,
  QUEUE_SAVE_DELAY_MS,
  RATES,
  RATE_KEY,
  REPEAT_KEY,
  SHUFFLE_KEY,
  VOLUME_BOOST_KEY,
  VOLUME_KEY,
  browserStorage,
  clampCrossfadeSeconds,
  clampPreloadAhead,
  clampRate,
  clampVolume,
  forget,
  identityOrder,
  persist,
  persistPreloadAhead,
  persistQueue,
  persistSleepTimer,
  shuffledOrder,
  storedAutoplay,
  storedCrossfadeSeconds,
  storedEqualizer,
  storedGapless,
  storedMuted,
  storedNormalization,
  storedPreloadAhead,
  storedQueue,
  storedRate,
  storedRepeat,
  storedShuffle,
  storedSleepTimer,
  storedVolume,
  storedVolumeBoost,
  type PreloadAhead,
  type QueueSnapshot,
  type RepeatMode,
} from "./player-storage.ts";
import { minuteMs, SleepMinutes, SleepTimer, sleepTimerOff } from "./sleep-timer.ts";
import { notifyTrackChange } from "./track-notifications.ts";

export type { PreloadAhead, QueueSnapshot, RepeatMode };

export type AdvanceResult = "changed" | "restart" | "stopped";

export type PlaybackStatus = "idle" | "loading" | "ready" | "error";

export type OfflineFailoverMode = "none" | "looping" | "paused";

export interface PlayerState {
  readonly queue: ReadonlyArray<CompactTrack>;
  readonly order: ReadonlyArray<number>;
  readonly cursor: number;
  readonly playing: boolean;
  readonly status: PlaybackStatus;
  readonly offlineFailover: OfflineFailoverMode;
  readonly position: number;
  readonly buffered: number;
  readonly volume: number;
  readonly volumeBoost: boolean;
  readonly equalizer: EqualizerState;
  readonly gapless: boolean;
  readonly crossfadeSeconds: number;
  readonly normalization: boolean;
  readonly muted: boolean;
  readonly rate: number;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
  readonly autoplay: boolean;
  readonly preloadAhead: PreloadAhead;
  readonly scrobbled: boolean;
}

const PRELOAD_LEAD_SECONDS = 15;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

const scrobbleThreshold = (track: CompactTrack): number => Math.min(240, track.durationMs / 2000);

const restored = storedQueue();
const initialBoost = storedVolumeBoost();

const initialState: PlayerState = {
  ...restored,
  playing: false,
  status: "idle",
  offlineFailover: "none",
  buffered: 0,
  volume: storedVolume(initialBoost),
  volumeBoost: initialBoost,
  equalizer: storedEqualizer(),
  gapless: storedGapless(),
  crossfadeSeconds: storedCrossfadeSeconds(),
  normalization: storedNormalization(),
  muted: storedMuted(),
  rate: storedRate(),
  shuffle: storedShuffle(),
  repeat: storedRepeat(),
  autoplay: storedAutoplay(),
  preloadAhead: storedPreloadAhead(),
  scrobbled: (() => {
    const track = restored.queue[restored.order[restored.cursor] ?? -1];
    return track !== undefined && restored.position >= scrobbleThreshold(track);
  })(),
};

const stateAtom = Atom.make(initialState).pipe(Atom.keepAlive);
const playerRegistry = AtomRegistry.make();
const sleepTimerAtom = Atom.make<SleepTimer>(storedSleepTimer()).pipe(Atom.keepAlive);
playerRegistry.mount(stateAtom);

const read = (): PlayerState => playerRegistry.get(stateAtom);

interface RoomPlayback {
  readonly personal: QueueSnapshot;
  readonly onEnded: () => void;
  readonly onLeft: () => void;
}

let roomPlayback: RoomPlayback | null = null;

let queueSave: ReturnType<typeof setTimeout> | undefined;

const saveQueue = (): void => {
  queueSave = undefined;
  persistQueue(read());
};

const scheduleQueueSave = (): void => {
  if (roomPlayback !== null || queueSave !== undefined || browserStorage() === undefined) return;
  queueSave = setTimeout(saveQueue, QUEUE_SAVE_DELAY_MS);
};

export const flushQueueSave = (): void => {
  if (queueSave === undefined) return;
  clearTimeout(queueSave);
  saveQueue();
};

if (typeof window !== "undefined") window.addEventListener("pagehide", flushQueueSave);

const writeTransient = (
  update: (state: PlayerState) => PlayerState,
  persistPosition = false,
): void => {
  playerRegistry.update(stateAtom, update);
  if (persistPosition) scheduleQueueSave();
};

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
  maybeExtendQueue(after);
  syncPreloadWindow(after);
};

let lastPreloadSignature = "";

const syncPreloadWindow = (state: PlayerState): void => {
  if (
    offlinePlaybackLocked() ||
    (state.preloadAhead.tracks <= 0 && state.preloadAhead.minutes <= 0) ||
    state.queue.length === 0
  ) {
    if (lastPreloadSignature !== "") {
      lastPreloadSignature = "";
      void preload.ensure([]);
    }
    return;
  }
  if (!state.playing) return;
  const windowTracks = computePreloadWindow({
    queue: state.queue,
    order: state.order,
    cursor: state.cursor,
    setting: state.preloadAhead,
    isOffline: offline.isDownloaded,
  });
  const signature = windowTracks.map((track) => track.id).join(",");
  if (signature === lastPreloadSignature) return;
  lastPreloadSignature = signature;
  void preload.ensure(windowTracks);
};

let autoplayAttempt: { readonly queue: ReadonlyArray<CompactTrack>; readonly tail: string } | null =
  null;
let autoplayInFlight = false;

const playOrderIds = (state: PlayerState): ReadonlyArray<string> =>
  state.order.flatMap((index) => {
    const track = state.queue[index];
    return track === undefined ? [] : [track.id];
  });

const tailOf = (state: PlayerState): string | undefined =>
  state.queue[state.order[state.order.length - 1] ?? -1]?.id;

const wantsMoreTracks = (state: PlayerState): boolean =>
  shouldExtendQueue({
    enabled: state.autoplay,
    playing: state.playing,
    repeat: state.repeat,
    sleepUntilTrackEnd: playerRegistry.get(sleepTimerAtom).mode === "track-end",
    offlinePlayback: offlinePlaybackId !== null,
    cursor: state.cursor,
    orderLength: state.order.length,
  });

const appendAutoplayTracks = (tracks: ReadonlyArray<PlayableTrack>): void => {
  const normalized = tracks.map(compactTrack);
  write((state) => {
    const queue = [...state.queue, ...normalized];
    const added = normalized.map((_, offset) => state.queue.length + offset);
    return { ...state, queue, order: [...state.order, ...added] };
  });
};

const extendQueue = async (seeds: ReadonlyArray<string>, tail: string): Promise<void> => {
  for (const seed of seeds) {
    const similar = await api.library
      .similarTracks(seed, { limit: AUTOPLAY_SIMILAR_LIMIT })
      .catch(() => null);
    if (similar === null) return;
    const state = read();
    if (!wantsMoreTracks(state) || tailOf(state) !== tail) {
      autoplayAttempt = null;
      return;
    }
    const fresh = freshCandidates({
      queuedIds: new Set(state.queue.map((track) => track.id)),
      candidates: similar.items,
    });
    if (fresh.length === 0) continue;
    appendAutoplayTracks(fresh);
    return;
  }
};

const maybeExtendQueue = (state: PlayerState): void => {
  if (roomPlayback !== null || autoplayInFlight || !wantsMoreTracks(state)) return;
  const tail = tailOf(state);
  if (tail === undefined) return;
  if (
    autoplayAttempt !== null &&
    autoplayAttempt.queue === state.queue &&
    autoplayAttempt.tail === tail
  )
    return;
  autoplayAttempt = { queue: state.queue, tail };
  autoplayInFlight = true;
  void extendQueue(autoplaySeeds(playOrderIds(state)), tail).finally(() => {
    autoplayInFlight = false;
    maybeExtendQueue(read());
  });
};

const queueIndexOf = (state: PlayerState): number => state.order[state.cursor] ?? -1;

const currentOf = (state: PlayerState): CompactTrack | null =>
  state.queue[queueIndexOf(state)] ?? null;

const at = ({
  state,
  order,
  cursor,
}: {
  readonly state: PlayerState;
  readonly order: ReadonlyArray<number>;
  readonly cursor: number;
}): PlayerState => ({
  ...state,
  order,
  cursor,
  position: 0,
  buffered: 0,
  status: "loading",
  offlineFailover: "none",
  scrobbled: false,
  playing: order.length > 0,
});

const dsp = createPlayerDspGraph();
let activeDeck: AudioDeck | undefined;
let standbyDeck: AudioDeck | undefined;
let outgoingDeck: AudioDeck | undefined;
let generation = 0;
let preloadGeneration = 0;
let preloadingTrackId: string | null = null;
let crossfadeTimer: ReturnType<typeof setTimeout> | undefined;
let crossfadeFallbackTimer: ReturnType<typeof setInterval> | undefined;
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

const lifecycle = startBrowserMachine(startPlayerLifecycleMachine());

const syncLifecycle = (): void => {
  const snapshot = lifecycle.state();
  const status = lifecycleStatusOf(snapshot);
  const playing = lifecyclePlayingOf(snapshot);
  write((current) =>
    current.status === status && current.playing === playing
      ? current
      : { ...current, status, playing },
  );
};

const markPlaying = (value: boolean): void => {
  if (value) {
    lifecycle.send.PlaybackStarted();
  } else {
    lifecycle.send.PlaybackPaused();
  }
  syncLifecycle();
  const mediaSession = mediaSessionOf();
  if (mediaSession === undefined) return;
  mediaSession.playbackState = value ? "playing" : "paused";
};

const connectDeckToGraph = (deck: AudioDeck): boolean =>
  dsp.connectDeck(deck, activeDeck?.deckGain !== undefined || standbyDeck?.deckGain !== undefined);

const needsAudioGraph = (state: PlayerState): boolean =>
  state.volume > MAX_NORMAL_VOLUME || state.equalizer.enabled || state.normalization;

const deckGainForTrack = (track: CompactTrack | null, state: PlayerState): number =>
  normalizationLinearGain(track, state.normalization);

const setDeckGainValue = (deck: AudioDeck, value: number): void => dsp.setDeckGain(deck, value);

const applyOutput = (state: PlayerState): void => {
  if (activeDeck === undefined) return;
  activeDeck.element.muted = state.muted;
  activeDeck.element.playbackRate = state.rate;
  if (outgoingDeck !== undefined) {
    outgoingDeck.element.muted = state.muted;
    outgoingDeck.element.playbackRate = state.rate;
  }
  if (needsAudioGraph(state) && activeDeck.deckGain === undefined) {
    connectDeckToGraph(activeDeck);
  }
  const trackGain = deckGainForTrack(currentOf(state), state);
  if (dsp.hasMasterGain() && activeDeck.deckGain !== undefined) {
    activeDeck.element.volume = MAX_NORMAL_VOLUME;
    dsp.applyEqualizer(state.equalizer);
    dsp.setMasterGain(state.muted ? 0 : state.volume);
    if (outgoingDeck === undefined) {
      setDeckGainValue(activeDeck, trackGain);
    }
    dsp.resume();
    return;
  }
  if (outgoingDeck === undefined) {
    const scaled = state.volume * Math.min(1, trackGain);
    activeDeck.element.volume = Math.min(MAX_NORMAL_VOLUME, Math.max(0, scaled));
  }
};

const releaseDeckSource = (deck: AudioDeck): void => {
  if (deck.sourceUrl !== undefined && deck.sourceUrl.startsWith("blob:")) {
    URL.revokeObjectURL(deck.sourceUrl);
  }
  deck.sourceUrl = undefined;
};

const resetDeck = (deck: AudioDeck): void => {
  deck.element.pause();
  deck.element.removeAttribute("src");
  deck.element.load();
  releaseDeckSource(deck);
  deck.trackId = null;
  deck.ready = false;
  setDeckGainValue(deck, 1);
};

const clearStandby = (): void => {
  preloadGeneration += 1;
  preloadingTrackId = null;
  if (standbyDeck !== undefined && standbyDeck !== outgoingDeck) {
    resetDeck(standbyDeck);
  }
};

const finishCrossfade = (): void => {
  clearTimeout(crossfadeTimer);
  crossfadeTimer = undefined;
  clearInterval(crossfadeFallbackTimer);
  crossfadeFallbackTimer = undefined;
  const finished = outgoingDeck;
  outgoingDeck = undefined;
  if (finished !== undefined) {
    resetDeck(finished);
  }
  if (activeDeck !== undefined) {
    applyOutput(read());
  }
};

const cancelCrossfade = (): void => {
  if (outgoingDeck === undefined && crossfadeTimer === undefined) return;
  finishCrossfade();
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

let scrobbledEpoch: { readonly trackId: string; readonly epoch: number } | null = null;
let lastNetworkBufferedEnd = 0;

const completeScrobble = (track: CompactTrack, value: number): void => {
  const epoch = connectivity.epoch();
  const offlineLoop = !connectivity.online() || read().offlineFailover === "looping";
  if (offlineLoop && scrobbledEpoch?.trackId === track.id && scrobbledEpoch.epoch === epoch) {
    return;
  }
  scrobbledEpoch = { trackId: track.id, epoch };
  void api.scrobbles
    .create({
      trackId: track.id,
      playedAt: new Date().toISOString(),
      durationPlayedMs: Math.round(value * 1000),
      source: "pwa",
    })
    .catch(() => undefined);
};

let lastMediaPositionUpdateAt = 0;
const MEDIA_POSITION_THROTTLE_MS = 5000;

const recordPosition = (value: number): void => {
  const state = read();
  if (state.position === value) return;
  const track = currentOf(state);
  const crossed = track !== null && !state.scrobbled && value >= scrobbleThreshold(track);
  writeTransient(
    (current) => ({ ...current, position: value, scrobbled: current.scrobbled || crossed }),
    true,
  );
  if (crossed && track !== null) completeScrobble(track, value);
  const now = Date.now();
  if (now - lastMediaPositionUpdateAt >= MEDIA_POSITION_THROTTLE_MS) {
    lastMediaPositionUpdateAt = now;
    updateMediaPosition(value);
  }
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
  writeTransient((current) => ({ ...current, buffered: end }));
};

const setStatus = (status: PlaybackStatus): void => {
  switch (status) {
    case "idle":
      lifecycle.send.Reset();
      break;
    case "loading":
      lifecycle.send.LoadStarted();
      break;
    case "ready":
      lifecycle.send.BecameReady();
      break;
    case "error":
      lifecycle.send.PlaybackFailed();
      break;
  }
  syncLifecycle();
};

const playElement = (): void => {
  if (expireSleepTimer()) return;
  soughtToEnd = false;
  dsp.resume();
  const track = currentOf(read());
  if (awaitingSource && track !== null) {
    load({ track, startAt: read().position });
    return;
  }
  if (pendingLoad) return;
  const element = activeDeck?.element;
  if (element === undefined) return;
  void element.play().catch(() => markPlaying(false));
};

const restart = (): void => {
  cancelCrossfade();
  const current = currentOf(read());
  if (current === null) return;
  recordPosition(0);
  if (awaitingSource || activeDeck === undefined) {
    load({ track: current, startAt: 0 });
    return;
  }
  if (pendingLoad) return;
  activeDeck.element.currentTime = 0;
  playElement();
};

const stop = (): void => {
  cancelCrossfade();
  const element = activeDeck?.element;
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
  persistSleepTimer(timer);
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

const nextNaturalCursor = (state: PlayerState): number | null => {
  if (playerRegistry.get(sleepTimerAtom).mode === "track-end") return null;
  if (state.order.length === 0 || state.repeat === "one") return null;
  if (state.cursor + 1 < state.order.length) return state.cursor + 1;
  if (state.repeat === "all" && state.order.length > 1) return 0;
  return null;
};

const nextNaturalTrack = (state: PlayerState): CompactTrack | null => {
  const cursor = nextNaturalCursor(state);
  if (cursor === null) return null;
  return state.queue[state.order[cursor] ?? -1] ?? null;
};

const trackDurationSeconds = (element: HTMLAudioElement, track: CompactTrack | null): number => {
  if (Number.isFinite(element.duration) && element.duration > 0) return element.duration;
  if (track !== null && track.durationMs > 0) return track.durationMs / 1000;
  return 0;
};

export const advance = (): AdvanceResult => {
  if (expireSleepTimer()) return "stopped";
  if (playerRegistry.get(sleepTimerAtom).mode === "track-end") {
    cancelSleepTimer();
    stop();
    return "stopped";
  }
  if (roomPlayback !== null) {
    stop();
    roomPlayback.onEnded();
    return "stopped";
  }
  const state = read();
  if (state.order.length === 0) return "stopped";
  const before = currentOf(state)?.id ?? null;
  const move = (cursor: number): AdvanceResult => {
    const target = state.queue[state.order[cursor] ?? -1] ?? null;
    if (
      target !== null &&
      target.id !== before &&
      state.gapless &&
      standbyDeck !== undefined &&
      standbyDeck.trackId === target.id &&
      standbyDeck.ready &&
      outgoingDeck === undefined
    ) {
      promoteStandby({ nextTrack: target, nextCursor: cursor, fadeDuration: 0 });
      return "changed";
    }
    write((current) => at({ state: current, order: current.order, cursor }));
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

const isNetworkSource = (deck: AudioDeck): boolean =>
  deck.sourceUrl !== undefined && !deck.sourceUrl.startsWith("blob:");

const isFullyBuffered = (element: HTMLAudioElement, track: CompactTrack | null): boolean => {
  const duration = trackDurationSeconds(element, track);
  if (duration <= 0) return false;
  return bufferedEnd(element) >= duration - 0.5;
};

const resolveLocalUrl = async (trackId: string): Promise<string | null> => {
  if (!("caches" in globalThis)) return null;
  const preloaded = await preload.url(trackId);
  if (preloaded !== null) return preloaded;
  return offline.streamUrl(trackId);
};

const hasLocalAudio = async (trackId: string): Promise<boolean> => {
  if (offline.isDownloaded(trackId)) return true;
  return preload.has(trackId);
};

const setOfflineFailover = (mode: OfflineFailoverMode): void => {
  if (read().offlineFailover === mode) return;
  write((current) => ({ ...current, offlineFailover: mode }));
};

const restartOfflineLoop = (): void => {
  cancelCrossfade();
  const current = currentOf(read());
  if (current === null) return;
  setOfflineFailover("looping");
  if (activeDeck !== undefined && !awaitingSource && !pendingLoad) {
    activeDeck.element.currentTime = 0;
    write((state) => ({ ...state, position: 0 }));
    updateMediaPosition(0);
    playElement();
    return;
  }
  load({ track: current, startAt: 0 });
};

let failoverInFlight = false;

const attemptLocalFailover = async (
  deck: AudioDeck,
  options?: { readonly force?: boolean },
): Promise<void> => {
  if (failoverInFlight || deck !== activeDeck) return;
  const state = read();
  const track = currentOf(state);
  if (track === null || !isNetworkSource(deck)) return;
  if (options?.force !== true && isFullyBuffered(deck.element, track)) return;

  failoverInFlight = true;
  const token = generation;
  const savedPosition = Math.max(0, deck.element.currentTime || state.position);
  try {
    const localUrl = await resolveLocalUrl(track.id);
    if (token !== generation || deck !== activeDeck) {
      if (localUrl?.startsWith("blob:")) URL.revokeObjectURL(localUrl);
      return;
    }
    if (localUrl === null) {
      deck.element.pause();
      write((current) => ({
        ...current,
        position: savedPosition,
        status: "error",
        playing: false,
        offlineFailover: "paused",
      }));
      return;
    }
    releaseDeckSource(deck);
    deck.sourceUrl = localUrl;
    deck.trackId = track.id;
    deck.element.src = localUrl;
    if (savedPosition > 0) {
      deck.element.addEventListener(
        "loadedmetadata",
        () => {
          if (token !== generation || deck !== activeDeck) return;
          deck.element.currentTime = savedPosition;
        },
        { once: true },
      );
    }
    deck.element.load();
    applyOutput(read());
    write((current) => ({
      ...current,
      position: savedPosition,
      status: "ready",
      offlineFailover: "none",
    }));
    void deck.element.play().catch(() => markPlaying(false));
  } finally {
    failoverInFlight = false;
  }
};

const advanceOffline = async (): Promise<void> => {
  if (expireSleepTimer()) return;
  if (playerRegistry.get(sleepTimerAtom).mode === "track-end") {
    cancelSleepTimer();
    stop();
    return;
  }
  if (roomPlayback !== null) {
    stop();
    roomPlayback.onEnded();
    return;
  }
  const state = read();
  const current = currentOf(state);
  if (current === null) return;
  if (state.repeat === "one") {
    restartOfflineLoop();
    return;
  }
  const nextTrack = nextNaturalTrack(state);
  if (nextTrack !== null && (await hasLocalAudio(nextTrack.id))) {
    setOfflineFailover("none");
    advance();
    return;
  }
  restartOfflineLoop();
};

connectivity.subscribe((next) => {
  if (next.online) {
    if (read().offlineFailover !== "none") {
      setOfflineFailover("none");
    }
    lastPreloadSignature = "";
    syncPreloadWindow(read());
    return;
  }
  const deck = activeDeck;
  if (deck === undefined || !isNetworkSource(deck)) return;
  const state = read();
  if (!state.playing && state.status !== "loading") return;
  if (isFullyBuffered(deck.element, currentOf(state))) return;
  if (deck.element.readyState < 3 || state.status === "loading" || state.status === "error") {
    void attemptLocalFailover(deck);
  }
});

const createDeck = (): AudioDeck | undefined => {
  if (typeof Audio === "undefined") return undefined;
  const created = new Audio();
  if (isRemoteServer()) created.crossOrigin = "use-credentials";
  created.preload = "metadata";
  const deck: AudioDeck = {
    element: created,
    sourceUrl: undefined,
    trackId: null,
    ready: false,
    sourceNode: undefined,
    deckGain: undefined,
  };
  created.addEventListener("play", () => {
    if (deck !== activeDeck) return;
    if (created.paused || pendingLoad || awaitingSource || expireSleepTimer()) return;
    pausedAtDeadline = false;
    dsp.resume();
    markPlaying(true);
  });
  created.addEventListener("playing", () => {
    if (deck !== activeDeck) return;
    if (pendingLoad || awaitingSource) return;
    setStatus("ready");
    recordBuffered(created);
  });
  created.addEventListener("canplay", () => {
    if (deck === standbyDeck) {
      deck.ready = true;
      return;
    }
    if (deck !== activeDeck) return;
    if (pendingLoad || awaitingSource) return;
    setStatus("ready");
    recordBuffered(created);
  });
  created.addEventListener("canplaythrough", () => {
    if (deck === standbyDeck) deck.ready = true;
  });
  const markBuffering = (): void => {
    if (deck !== activeDeck) return;
    if (isNetworkSource(deck)) {
      if (!connectivity.online()) {
        void attemptLocalFailover(deck, { force: true });
        return;
      }
      connectivity.reportAudioStallStart();
    }
    if (!pendingLoad && !awaitingSource) setStatus("loading");
  };
  created.addEventListener("waiting", markBuffering);
  created.addEventListener("stalled", markBuffering);
  created.addEventListener("error", () => {
    if (deck === outgoingDeck) {
      finishCrossfade();
      return;
    }
    if (deck === standbyDeck) {
      clearStandby();
      return;
    }
    if (deck !== activeDeck) return;
    if (pendingLoad || awaitingSource || currentOf(read()) === null) return;
    if (isNetworkSource(deck)) {
      connectivity.reportAudioError();
      void attemptLocalFailover(deck, { force: true });
      return;
    }
    setStatus("error");
    markPlaying(false);
  });
  created.addEventListener("pause", () => {
    if (deck !== activeDeck) return;
    connectivity.cancelAudioStall();
    markPlaying(false);
  });
  created.addEventListener("timeupdate", () => {
    if (deck !== activeDeck) return;
    expireSleepTimer();
    if (pendingLoad || awaitingSource) return;
    recordPosition(created.currentTime);
    recordBuffered(created);
    maybeHandleTransition(deck);
  });
  created.addEventListener("progress", () => {
    if (deck !== activeDeck) return;
    const end = bufferedEnd(created);
    if (!pendingLoad && !awaitingSource && isNetworkSource(deck) && end > lastNetworkBufferedEnd) {
      lastNetworkBufferedEnd = end;
      connectivity.reportAudioProgress();
    }
    recordBuffered(created);
  });
  created.addEventListener("seeked", () => {
    if (deck !== activeDeck) return;
    if (pendingLoad || awaitingSource) return;
    recordPosition(created.currentTime);
    recordBuffered(created);
  });
  created.addEventListener("ended", () => {
    if (deck === outgoingDeck) {
      finishCrossfade();
      return;
    }
    if (deck !== activeDeck) return;
    if (!created.ended || pendingLoad || awaitingSource || pausedAtDeadline) return;
    if (soughtToEnd && playerRegistry.get(sleepTimerAtom).mode === "track-end") {
      stop();
      return;
    }
    if (!connectivity.online()) {
      void advanceOffline();
      return;
    }
    advance();
  });
  return deck;
};

const bindAudio = (): AudioDeck | undefined => {
  if (activeDeck !== undefined) return activeDeck;
  const created = createDeck();
  if (created === undefined) return undefined;
  activeDeck = created;
  applyOutput(read());
  bindMediaSession();
  return created;
};

const preloadNext = (track: CompactTrack): void => {
  if (standbyDeck === undefined) {
    standbyDeck = createDeck();
  }
  const deck = standbyDeck;
  if (deck === undefined) return;
  preloadGeneration += 1;
  const token = preloadGeneration;
  preloadingTrackId = track.id;
  void streamUrlFor(track)
    .then((url) => {
      if (
        token !== preloadGeneration ||
        url === null ||
        deck !== standbyDeck ||
        deck === outgoingDeck
      ) {
        if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
        if (token === preloadGeneration) preloadingTrackId = null;
        return;
      }
      preloadingTrackId = null;
      releaseDeckSource(deck);
      deck.sourceUrl = url;
      deck.trackId = track.id;
      deck.ready = false;
      deck.element.preload = "auto";
      deck.element.src = url;
      deck.element.load();
    })
    .catch(() => {
      if (token === preloadGeneration) preloadingTrackId = null;
    });
};

const promoteStandby = ({
  nextTrack,
  nextCursor,
  fadeDuration,
}: {
  readonly nextTrack: CompactTrack;
  readonly nextCursor: number;
  readonly fadeDuration: number;
}): void => {
  const incoming = standbyDeck;
  const previous = activeDeck;
  if (incoming === undefined || incoming.trackId !== nextTrack.id) return;
  const previousTrack = currentOf(read());
  activeDeck = incoming;
  standbyDeck = previous;
  loadedTrackId = nextTrack.id;
  awaitingSource = false;
  pendingLoad = false;
  soughtToEnd = false;
  pausedAtDeadline = false;
  if (fadeDuration > 0 && previous !== undefined) {
    outgoingDeck = previous;
  }
  write((current) => ({
    ...at({ state: current, order: current.order, cursor: nextCursor }),
    status: "ready",
  }));
  announceTrackChange(nextTrack);
  const mediaSession = mediaSessionOf();
  if (mediaSession !== undefined) mediaSession.metadata = metadata(nextTrack);
  updateMediaPosition(0);

  const state = read();
  const outgoingGain = deckGainForTrack(previousTrack, state);
  const incomingGain = deckGainForTrack(nextTrack, state);
  if (fadeDuration > 0 && previous !== undefined) {
    const connectedOut = connectDeckToGraph(previous);
    const connectedIn = connectDeckToGraph(incoming);
    incoming.element.muted = state.muted;
    incoming.element.playbackRate = state.rate;
    const audioContext = dsp.context();
    if (
      connectedOut &&
      connectedIn &&
      audioContext !== undefined &&
      previous.deckGain !== undefined &&
      incoming.deckGain !== undefined &&
      dsp.hasMasterGain()
    ) {
      previous.element.volume = MAX_NORMAL_VOLUME;
      incoming.element.volume = MAX_NORMAL_VOLUME;
      dsp.applyEqualizer(state.equalizer);
      dsp.setMasterGain(state.muted ? 0 : state.volume);
      const now = audioContext.currentTime;
      if (
        "setValueAtTime" in previous.deckGain.gain &&
        "linearRampToValueAtTime" in previous.deckGain.gain &&
        "setValueAtTime" in incoming.deckGain.gain &&
        "linearRampToValueAtTime" in incoming.deckGain.gain
      ) {
        previous.deckGain.gain.cancelScheduledValues?.(now);
        previous.deckGain.gain.setValueAtTime(outgoingGain, now);
        previous.deckGain.gain.linearRampToValueAtTime(0, now + fadeDuration);
        incoming.deckGain.gain.cancelScheduledValues?.(now);
        incoming.deckGain.gain.setValueAtTime(0, now);
        incoming.deckGain.gain.linearRampToValueAtTime(incomingGain, now + fadeDuration);
      } else {
        previous.deckGain.gain.value = 0;
        incoming.deckGain.gain.value = incomingGain;
      }
      dsp.resume();
    } else {
      const startedAt = Date.now();
      const durationMs = Math.max(50, fadeDuration * 1000);
      const outScale = Math.min(1, outgoingGain);
      const inScale = Math.min(1, incomingGain);
      incoming.element.volume = 0;
      crossfadeFallbackTimer = setInterval(() => {
        const live = read();
        const base = live.muted ? 0 : Math.min(MAX_NORMAL_VOLUME, Math.max(0, live.volume));
        const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
        previous.element.volume = Math.max(0, base * outScale * (1 - progress));
        incoming.element.volume = Math.min(MAX_NORMAL_VOLUME, base * inScale * progress);
      }, 50);
    }
    void incoming.element.play().catch(() => markPlaying(false));
    crossfadeTimer = setTimeout(finishCrossfade, Math.max(50, Math.round(fadeDuration * 1000)));
    return;
  }

  if (previous !== undefined && (previous.trackId !== null || previous.sourceUrl !== undefined)) {
    resetDeck(previous);
  }
  applyOutput(state);
  void incoming.element.play().catch(() => markPlaying(false));
};

const maybeHandleTransition = (deck: AudioDeck): void => {
  const state = read();
  if (!state.playing || outgoingDeck !== undefined || !connectivity.online()) return;
  if (!state.gapless && state.crossfadeSeconds <= 0) return;
  const nextCursor = nextNaturalCursor(state);
  const nextTrack =
    nextCursor === null ? null : (state.queue[state.order[nextCursor] ?? -1] ?? null);
  if (nextTrack === null || nextCursor === null) {
    clearStandby();
    return;
  }
  const duration = trackDurationSeconds(deck.element, currentOf(state));
  if (duration <= 0) return;
  const remaining = duration - deck.element.currentTime;
  const realRemaining = remaining / Math.max(0.25, state.rate);
  const leadWindow = Math.max(PRELOAD_LEAD_SECONDS, state.crossfadeSeconds + 3);
  if (
    realRemaining <= leadWindow &&
    standbyDeck?.trackId !== nextTrack.id &&
    preloadingTrackId !== nextTrack.id
  ) {
    preloadNext(nextTrack);
  }
  if (
    state.crossfadeSeconds > 0 &&
    standbyDeck !== undefined &&
    standbyDeck.trackId === nextTrack.id &&
    standbyDeck.ready &&
    realRemaining > 0
  ) {
    const maxFade = Math.min(state.crossfadeSeconds, duration / 2 / Math.max(0.25, state.rate));
    if (maxFade > 0 && realRemaining <= maxFade) {
      const fadeDuration = Math.min(maxFade, realRemaining);
      promoteStandby({ nextTrack, nextCursor, fadeDuration });
    }
  }
};

const silence = (): void => {
  connectivity.cancelAudioStall();
  lastNetworkBufferedEnd = 0;
  cancelCrossfade();
  clearStandby();
  generation += 1;
  awaitingSource = false;
  pendingLoad = false;
  lastNotifiedTrackId = null;
  if (activeDeck === undefined) return;
  resetDeck(activeDeck);
  write((current) => ({ ...current, status: "idle", buffered: 0, offlineFailover: "none" }));
  const mediaSession = mediaSessionOf();
  if (mediaSession !== undefined) mediaSession.metadata = null;
};

const load = ({
  track,
  startAt = 0,
  offlineUrl,
}: {
  readonly track: CompactTrack;
  readonly startAt?: number | undefined;
  readonly offlineUrl?: string | undefined;
}): void => {
  connectivity.cancelAudioStall();
  lastNetworkBufferedEnd = 0;
  cancelCrossfade();
  clearStandby();
  const deck = bindAudio();
  generation += 1;
  awaitingSource = false;
  pendingLoad = false;
  soughtToEnd = false;
  pausedAtDeadline = false;
  const token = generation;
  if (deck === undefined) {
    if (offlineUrl !== undefined) URL.revokeObjectURL(offlineUrl);
    return;
  }
  const element = deck.element;
  element.pause();
  setStatus("loading");
  pendingLoad = true;
  const resolved = offlineUrl === undefined ? streamUrlFor(track) : Promise.resolve(offlineUrl);
  const failed = (): void => {
    pendingLoad = false;
    if (offlinePlaybackId === track.id) {
      element.removeAttribute("src");
      releaseDeckSource(deck);
      deck.trackId = null;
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
      releaseDeckSource(deck);
      deck.sourceUrl = url;
      deck.trackId = track.id;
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
    load({ track, startAt: 0, offlineUrl });
    return;
  }
  if (id === loadedTrackId) {
    if (track !== null && state.playing && (awaitingSource || activeDeck === undefined)) {
      load({ track, startAt: state.position });
    } else {
      const expectedNextId = nextNaturalTrack(state)?.id ?? null;
      const stalePreload = preloadingTrackId !== null && preloadingTrackId !== expectedNextId;
      const staleStandby =
        standbyDeck !== undefined &&
        standbyDeck !== outgoingDeck &&
        standbyDeck.trackId !== null &&
        standbyDeck.trackId !== expectedNextId;
      if (stalePreload || staleStandby) {
        clearStandby();
      }
    }
    return;
  }
  loadedTrackId = id;
  if (track === null) {
    silence();
    return;
  }
  announceTrackChange(track);
  load({ track });
};

const fold = (state: PlayerState): CompactTrack | null => currentOf(state);
const folded = stateAtom.pipe(Atom.map(fold));
const volumeBoostAtom = stateAtom.pipe(Atom.map((state) => state.volumeBoost));
const equalizerAtom = stateAtom.pipe(Atom.map((state) => state.equalizer));
const transitionsAtom = stateAtom.pipe(
  Atom.map((state) => ({ gapless: state.gapless, crossfadeSeconds: state.crossfadeSeconds })),
);
const normalizationAtom = stateAtom.pipe(Atom.map((state) => state.normalization));
const autoplayAtom = stateAtom.pipe(Atom.map((state) => state.autoplay));
const preloadAheadAtom = stateAtom.pipe(Atom.map((state) => state.preloadAhead));

const snapshots = (): Stream.Stream<PlayerState> =>
  AtomRegistry.toStream(playerRegistry, stateAtom);

const streamUrlFor = async (track: CompactTrack): Promise<string | null> => {
  const offlineOnly = offlinePlaybackId === track.id;
  if ("caches" in globalThis) {
    const preloaded = await preload.url(track.id);
    if (preloaded !== null) return preloaded;
    const cached = await offline.streamUrl(track.id);
    if (cached !== null) return cached;
  }
  return offlineOnly ? null : api.urls.stream(track.id, { format: "aac" });
};

export const player = {
  state: (): PlayerState => read(),
  queue: (): ReadonlyArray<CompactTrack> => read().queue,
  index: (): number => queueIndexOf(read()),
  current: (): CompactTrack | null => playerRegistry.get(folded),
  playing: (): boolean => read().playing,
  status: (): PlaybackStatus => read().status,
  offlineFailover: (): OfflineFailoverMode => read().offlineFailover,
  position: (): number => read().position,
  buffered: (): number => read().buffered,
  volume: (): number => read().volume,
  volumeBoost: (): boolean => read().volumeBoost,
  volumeBoostChanges: (): Stream.Stream<boolean> =>
    AtomRegistry.toStream(playerRegistry, volumeBoostAtom),
  equalizer: (): EqualizerState => read().equalizer,
  equalizerChanges: (): Stream.Stream<EqualizerState> =>
    AtomRegistry.toStream(playerRegistry, equalizerAtom),
  gapless: (): boolean => read().gapless,
  crossfadeSeconds: (): number => read().crossfadeSeconds,
  transitionsChanges: (): Stream.Stream<{
    readonly gapless: boolean;
    readonly crossfadeSeconds: number;
  }> => AtomRegistry.toStream(playerRegistry, transitionsAtom),
  normalization: (): boolean => read().normalization,
  normalizationChanges: (): Stream.Stream<boolean> =>
    AtomRegistry.toStream(playerRegistry, normalizationAtom),
  muted: (): boolean => read().muted,
  rate: (): number => read().rate,
  shuffle: (): boolean => read().shuffle,
  repeat: (): RepeatMode => read().repeat,
  autoplay: (): boolean => read().autoplay,
  autoplayChanges: (): Stream.Stream<boolean> =>
    AtomRegistry.toStream(playerRegistry, autoplayAtom),
  preloadAhead: (): PreloadAhead => read().preloadAhead,
  preloadAheadChanges: (): Stream.Stream<PreloadAhead> =>
    AtomRegistry.toStream(playerRegistry, preloadAheadAtom),
  sleepTimer: (): SleepTimer => playerRegistry.get(sleepTimerAtom),
  sleepTimerChanges: (): Stream.Stream<SleepTimer> =>
    AtomRegistry.toStream(playerRegistry, sleepTimerAtom),
  changes: snapshots,
  states: (): Stream.Stream<CompactTrack | null> => AtomRegistry.toStream(playerRegistry, folded),
};

const dropRoomPlayback = (): void => {
  const current = roomPlayback;
  if (current === null) return;
  roomPlayback = null;
  current.onLeft();
};

const updatePersonalQueue = (update: (personal: QueueSnapshot) => QueueSnapshot): boolean => {
  if (roomPlayback === null) return false;
  const personal = update(roomPlayback.personal);
  roomPlayback = { ...roomPlayback, personal };
  persistQueue(personal);
  return true;
};

export const playRoomTrack = (input: {
  readonly track: PlayableTrack;
  readonly onEnded: () => void;
  readonly onLeft: () => void;
}): void => {
  if (roomPlayback === null) {
    flushQueueSave();
    roomPlayback = { personal: snapshotQueue(), onEnded: input.onEnded, onLeft: input.onLeft };
  } else {
    roomPlayback = { ...roomPlayback, onEnded: input.onEnded, onLeft: input.onLeft };
  }
  offlinePlaybackId = null;
  cancelCrossfade();
  clearStandby();
  const previousId = currentOf(read())?.id ?? null;
  write((state) =>
    at({ state: { ...state, queue: [compactTrack(input.track)] }, order: [0], cursor: 0 }),
  );
  if (previousId === input.track.id) restart();
};

const endRoomPlayback = (input: { readonly notify: boolean }): void => {
  const current = roomPlayback;
  if (current === null) return;
  roomPlayback = null;
  if (input.notify) current.onLeft();
  stop();
  if (current.personal.queue.length === 0) clearQueue();
  else restoreQueue(current.personal);
};

export const leaveRoomPlayback = (): void => endRoomPlayback({ notify: false });

export const stopForSignOut = (): void => {
  endRoomPlayback({ notify: true });
  stop();
  lastPreloadSignature = "";
  void preload.clear();
  silence();
  awaitingSource = currentOf(read()) !== null;
};

export interface HandoffPlaybackSnapshot {
  readonly trackIds: ReadonlyArray<string>;
  readonly currentIndex: number;
  readonly positionMs: number;
  readonly wasPlaying: boolean;
}

export const stopForHandoff = (): HandoffPlaybackSnapshot | null => {
  endRoomPlayback({ notify: true });
  const state = read();
  const ordered = state.order
    .map((index) => state.queue[index])
    .filter((item): item is CompactTrack => item !== undefined);
  if (ordered.length === 0) return null;
  const currentIndex = Math.min(Math.max(state.cursor, 0), ordered.length - 1);
  const current = ordered[currentIndex];
  const rawPositionMs = Math.max(0, Math.round(state.position * 1000));
  const maxDurationMs = current?.durationMs ?? 0;
  const positionMs = maxDurationMs > 0 ? Math.min(rawPositionMs, maxDurationMs) : rawPositionMs;
  const wasPlaying = state.playing;
  stop();
  silence();
  awaitingSource = true;
  return {
    trackIds: ordered.map((track) => track.id),
    currentIndex,
    positionMs,
    wasPlaying,
  };
};

export const applyHandoffSnapshot = ({
  tracks,
  currentIndex,
  positionMs,
  wasPlaying,
}: {
  readonly tracks: ReadonlyArray<PlayableTrack>;
  readonly currentIndex: number;
  readonly positionMs: number;
  readonly wasPlaying: boolean;
}): void => {
  if (tracks.length === 0) return;
  dropRoomPlayback();
  offlinePlaybackId = null;
  cancelCrossfade();
  clearStandby();
  const normalized = tracks.map(compactTrack);
  const clampedIndex = Math.min(Math.max(currentIndex, 0), normalized.length - 1);
  const positionSeconds = Math.max(0, positionMs / 1000);
  const target = normalized[clampedIndex] ?? null;
  loadedTrackId = wasPlaying ? null : (target?.id ?? null);
  lastNotifiedTrackId = target?.id ?? null;
  awaitingSource = !wasPlaying;
  pendingLoad = false;
  write((state) => ({
    ...state,
    queue: normalized,
    order: identityOrder(normalized.length),
    cursor: clampedIndex,
    position: positionSeconds,
    buffered: 0,
    shuffle: false,
    scrobbled: false,
    status: wasPlaying ? "loading" : "ready",
    playing: wasPlaying,
  }));
};

export const retry = (): void => {
  const state = read();
  const track = currentOf(state);
  if (track === null) return;
  loadedTrackId = track.id;
  write((current) => ({
    ...current,
    status: "loading",
    buffered: 0,
    offlineFailover: "none",
  }));
  load({ track, startAt: state.position });
};

export const playOfflineTrack = async (track: PlayableTrack): Promise<boolean> => {
  const token = generation;
  const url = await offline.streamUrl(track.id);
  if (url === null) return false;
  if (token !== generation) {
    URL.revokeObjectURL(url);
    return false;
  }
  dropRoomPlayback();
  offlinePlaybackId = track.id;
  write(
    (state) => at({ state: { ...state, queue: [compactTrack(track)] }, order: [0], cursor: 0 }),
    url,
  );
  return true;
};

export const playQueue = ({
  tracks,
  start,
  preserveOrder,
}: {
  readonly tracks: ReadonlyArray<PlayableTrack>;
  readonly start: number;
  readonly preserveOrder?: boolean | undefined;
}): void => {
  dropRoomPlayback();
  offlinePlaybackId = null;
  const previousId = currentOf(read())?.id ?? null;
  const normalized = tracks.map(compactTrack);
  write((state) => {
    const last = Math.max(normalized.length - 1, 0);
    const first = Math.min(Math.max(start, 0), last);
    const shuffle = state.shuffle && preserveOrder !== true;
    const order = shuffle
      ? shuffledOrder(normalized.length, first)
      : identityOrder(normalized.length);
    return at({
      state: { ...state, shuffle, queue: normalized },
      order,
      cursor: shuffle ? 0 : first,
    });
  });
  if (preserveOrder === true) persist(SHUFFLE_KEY, "false");
  if (previousId !== null && currentOf(read())?.id === previousId) restart();
};

export const enqueue = (track: PlayableTrack): void => {
  const normalized = compactTrack(track);
  const queuedAside = updatePersonalQueue((personal) =>
    personal.order.length === 0
      ? { ...personal, queue: [normalized], order: [0], cursor: 0, position: 0 }
      : {
          ...personal,
          queue: [...personal.queue, normalized],
          order: [...personal.order, personal.queue.length],
        },
  );
  if (queuedAside) return;
  write((state) => {
    const queue = [...state.queue, normalized];
    if (state.order.length === 0) return at({ state: { ...state, queue }, order: [0], cursor: 0 });
    return { ...state, queue, order: [...state.order, queue.length - 1] };
  });
};

export const enqueueNext = (track: PlayableTrack): void => {
  const normalized = compactTrack(track);
  const queuedAside = updatePersonalQueue((personal) =>
    personal.order.length === 0
      ? { ...personal, queue: [normalized], order: [0], cursor: 0, position: 0 }
      : {
          ...personal,
          queue: [...personal.queue, normalized],
          order: [
            ...personal.order.slice(0, personal.cursor + 1),
            personal.queue.length,
            ...personal.order.slice(personal.cursor + 1),
          ],
        },
  );
  if (queuedAside) return;
  write((state) => {
    const queue = [...state.queue, normalized];
    const appended = queue.length - 1;
    const order = [
      ...state.order.slice(0, state.cursor + 1),
      appended,
      ...state.order.slice(state.cursor + 1),
    ];
    if (state.order.length === 0)
      return at({ state: { ...state, queue }, order: [appended], cursor: 0 });
    return { ...state, queue, order };
  });
};

export const removeAt = (position: number): void => {
  if (roomPlayback !== null) return;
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
    return at({
      state: { ...state, queue },
      order,
      cursor: Math.min(state.cursor, order.length - 1),
    });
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
  if (roomPlayback !== null || snapshot.queue.length === 0) return;
  cancelCrossfade();
  clearStandby();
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
  if (roomPlayback !== null) return;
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
  if (roomPlayback !== null) return;
  const previousId = currentOf(read())?.id ?? null;
  write((state) => {
    const cursor = state.order.indexOf(position);
    if (cursor < 0) return state;
    return at({ state, order: state.order, cursor });
  });
  if (previousId !== null && currentOf(read())?.id === previousId) restart();
};

export const next = (): boolean => {
  if (roomPlayback !== null) {
    stop();
    roomPlayback.onEnded();
    return true;
  }
  const state = read();
  if (state.order.length === 0) return false;
  if (state.cursor + 1 < state.order.length) {
    write((current) => at({ state: current, order: current.order, cursor: current.cursor + 1 }));
    return true;
  }
  if (state.repeat === "all") {
    write((current) => at({ state: current, order: current.order, cursor: 0 }));
    return true;
  }
  return false;
};

export const previous = (): boolean => {
  const state = read();
  if (state.order.length === 0) return false;
  if (state.cursor > 0) {
    write((current) => at({ state: current, order: current.order, cursor: current.cursor - 1 }));
    return true;
  }
  if (state.repeat === "all") {
    write((current) =>
      at({ state: current, order: current.order, cursor: current.order.length - 1 }),
    );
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
  const before = read();
  const volume = clampVolume(value, before.volumeBoost);
  const muted = volume > 0 ? false : before.muted;
  persist(VOLUME_KEY, String(volume));
  if (muted !== before.muted) persist(MUTED_KEY, String(muted));
  write((state) => ({ ...state, volume, muted }));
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

export const setEqualizerBands = (bands: ReadonlyArray<number>): void => {
  updateEqualizer({ ...read().equalizer, bands: normalizeEqualizerBands(bands) });
};

export const resetEqualizer = (): void => {
  updateEqualizer({ ...read().equalizer, bands: [...EQUALIZER_PRESETS.flat] });
};

export const setGapless = (enabled: boolean): void => {
  persist(GAPLESS_KEY, String(enabled));
  write((state) => ({ ...state, gapless: enabled }));
  if (!enabled && read().crossfadeSeconds === 0) clearStandby();
};

export const setCrossfadeSeconds = (seconds: number): void => {
  const clamped = clampCrossfadeSeconds(seconds);
  if (clamped === 0) {
    forget(CROSSFADE_KEY);
    cancelCrossfade();
  } else {
    persist(CROSSFADE_KEY, String(clamped));
  }
  write((state) => ({ ...state, crossfadeSeconds: clamped }));
  if (clamped === 0 && !read().gapless) clearStandby();
};

export const setNormalization = (enabled: boolean): void => {
  if (enabled) persist(NORMALIZATION_KEY, "true");
  else forget(NORMALIZATION_KEY);
  write((state) => ({ ...state, normalization: enabled }));
  applyOutput(read());
};

export const setAutoplay = (enabled: boolean): void => {
  persist(AUTOPLAY_KEY, String(enabled));
  write((state) => ({ ...state, autoplay: enabled }));
};

export const setPreloadAhead = (setting: PreloadAhead): void => {
  const clamped = clampPreloadAhead(setting);
  persistPreloadAhead(clamped);
  write((state) => ({ ...state, preloadAhead: clamped }));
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
  const deck = bindAudio();
  if (deck === undefined) return;
  if (deck.element.paused) playElement();
  else {
    cancelCrossfade();
    deck.element.pause();
  }
};

export const seekTo = (value: number): void => {
  if (pendingLoad) return;
  cancelCrossfade();
  const target = Math.max(0, value);
  recordPosition(target);
  const element = activeDeck?.element;
  if (element === undefined || awaitingSource) return;
  soughtToEnd = target >= element.duration;
  element.currentTime = target;
};

export const seekBy = (delta: number): void => {
  const element = activeDeck?.element;
  if (element === undefined || awaitingSource) {
    seekTo(read().position + delta);
    return;
  }
  seekTo(element.currentTime + delta);
};

const reordered = <A>({
  items,
  from,
  to,
}: {
  readonly items: ReadonlyArray<A>;
  readonly from: number;
  readonly to: number;
}): ReadonlyArray<A> => {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return items;
  next.splice(to, 0, moved);
  return next;
};

export const move = (from: number, to: number): void => {
  if (roomPlayback !== null) return;
  write((state) => {
    const last = state.order.length - 1;
    if (from === to || from < 0 || to < 0 || from > last || to > last) return state;
    const playOrder = reordered({ items: state.order, from, to });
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

const buildInitialState = (): PlayerState => {
  const nextRestored = storedQueue();
  const nextBoost = storedVolumeBoost();
  return {
    ...nextRestored,
    playing: false,
    status: "idle",
    offlineFailover: "none",
    buffered: 0,
    volume: storedVolume(nextBoost),
    volumeBoost: nextBoost,
    equalizer: storedEqualizer(),
    gapless: storedGapless(),
    crossfadeSeconds: storedCrossfadeSeconds(),
    normalization: storedNormalization(),
    muted: storedMuted(),
    rate: storedRate(),
    shuffle: storedShuffle(),
    repeat: storedRepeat(),
    autoplay: storedAutoplay(),
    preloadAhead: storedPreloadAhead(),
    scrobbled: (() => {
      const track = nextRestored.queue[nextRestored.order[nextRestored.cursor] ?? -1];
      return track !== undefined && nextRestored.position >= scrobbleThreshold(track);
    })(),
  };
};

export const checkSleepTimer = (): boolean => expireSleepTimer();

export const reloadPlayerFromStorage = (): void => {
  clearTimeout(queueSave);
  queueSave = undefined;
  clearTimeout(sleepWakeup);
  sleepWakeup = undefined;
  cancelCrossfade();
  clearStandby();
  if (activeDeck !== undefined) {
    resetDeck(activeDeck);
  }
  activeDeck = undefined;
  standbyDeck = undefined;
  outgoingDeck = undefined;
  roomPlayback = null;
  generation += 1;
  preloadGeneration += 1;
  preloadingTrackId = null;
  lastPreloadSignature = "";
  autoplayAttempt = null;
  autoplayInFlight = false;
  pendingLoad = false;
  soughtToEnd = false;
  pausedAtDeadline = false;
  offlinePlaybackId = null;
  const fresh = buildInitialState();
  loadedTrackId = currentOf(fresh)?.id ?? null;
  lastNotifiedTrackId = loadedTrackId;
  awaitingSource = loadedTrackId !== null;
  playerRegistry.set(stateAtom, fresh);
  playerRegistry.set(sleepTimerAtom, storedSleepTimer());
  if (!expireSleepTimer()) scheduleSleepWakeup(player.sleepTimer());
};

if (!expireSleepTimer()) scheduleSleepWakeup(player.sleepTimer());
if (typeof window !== "undefined") {
  window.addEventListener("pageshow", expireSleepTimer);
  window.addEventListener("focus", expireSleepTimer);
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", expireSleepTimer);
}
