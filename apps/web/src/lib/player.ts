import { createSignal } from "solid-js";
import type { Track } from "@sonar/api-client";
import { api } from "./client.ts";
import { offline } from "./offline.ts";

const [queue, setQueue] = createSignal<ReadonlyArray<Track>>([]);
const [index, setIndex] = createSignal(-1);
const [playing, setPlaying] = createSignal(false);
const [position, setPosition] = createSignal(0);
const [scrobbled, setScrobbled] = createSignal(false);

const current = () => queue()[index()] ?? null;

export const player = { queue, index, current, playing, position };

export const playQueue = (tracks: ReadonlyArray<Track>, start: number): void => {
  setQueue(tracks);
  setIndex(start);
  setPosition(0);
  setScrobbled(false);
  setPlaying(true);
};

export const enqueue = (track: Track): void => {
  setQueue((existing) => [...existing, track]);
};

export const removeAt = (position: number): void => {
  setQueue((existing) => existing.filter((_, itemIndex) => itemIndex !== position));
  setIndex((existing) => {
    if (position < existing) return existing - 1;
    if (position === existing)
      return existing === 0 && queue().length === 0 ? -1 : Math.max(0, existing - 1);
    return existing;
  });
  if (position === index() || queue().length === 0) {
    setPosition(0);
    setScrobbled(false);
  }
};

export const clearQueue = (): void => {
  setQueue([]);
  setIndex(-1);
  setPosition(0);
  setScrobbled(false);
};

export const next = (): boolean => {
  const upcoming = index() + 1;
  if (upcoming >= queue().length) return false;
  setIndex(upcoming);
  setPosition(0);
  setScrobbled(false);
  setPlaying(true);
  return true;
};

export const previous = (): boolean => {
  const earlier = index() - 1;
  if (earlier < 0) return false;
  setIndex(earlier);
  setPosition(0);
  setScrobbled(false);
  setPlaying(true);
  return true;
};

export const setPlayingState = (value: boolean): void => {
  setPlaying(value);
};

export const setPositionState = (value: number): void => {
  setPosition(value);
  const track = current();
  if (track === null || scrobbled()) return;
  const threshold = Math.min(240, track.durationMs / 2000);
  if (value >= threshold) {
    setScrobbled(true);
    void api.scrobbles
      .create({
        trackId: track.id,
        playedAt: new Date().toISOString(),
        durationPlayedMs: Math.round(value * 1000),
        source: "pwa",
      })
      .catch(() => undefined);
  }
};

export const streamUrlFor = async (track: Track): Promise<string> => {
  const cached = await offline.streamUrl(track.id);
  return cached ?? api.urls.stream(track.id, { format: "aac" });
};
