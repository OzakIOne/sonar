import { createSignal } from "solid-js";
import type { Track } from "@sonar/api-client";
import { api } from "./client.ts";

const [current, setCurrent] = createSignal<Track | null>(null);
const [playing, setPlaying] = createSignal(false);
const [position, setPosition] = createSignal(0);
const [duration, setDuration] = createSignal(0);
const [scrobbled, setScrobbled] = createSignal(false);

export const player = { current, playing, position, duration };

export const setDurationState = (value: number): void => {
  setDuration(value);
};

export const playTrack = (track: Track): void => {
  setCurrent(track);
  setPosition(0);
  setDuration(Math.round(track.durationMs / 1000));
  setScrobbled(false);
  setPlaying(true);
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

export const streamUrlFor = (track: Track): string => api.urls.stream(track.id, { format: "aac" });
