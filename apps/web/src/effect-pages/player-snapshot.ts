import { createTranslator } from "@sonar/i18n";
import type { CompactTrack } from "../lib/compact-track.ts";
import {
  player,
  previous,
  seekTo,
  type PlaybackStatus,
  type PlayerState,
  type RepeatMode,
} from "../lib/player.ts";
import { muteIcon, volumeHighIcon, volumeLowIcon } from "./player-icons.ts";

const t = createTranslator("fr");

const UpNextLimit = 12;

interface ArtistLink {
  readonly id: string;
  readonly name: string;
}

export interface NowPlayingTrack {
  readonly trackId: string;
  readonly title: string;
  readonly artists: ReadonlyArray<ArtistLink>;
  readonly albumId: string | null;
  readonly albumTitle: string | null;
  readonly coverId: string | null;
  readonly durationMs: number;
}

interface UpNext {
  readonly position: number;
  readonly trackId: string;
  readonly title: string;
  readonly artists: string;
  readonly durationMs: number;
}

export interface PlayerSnapshot {
  readonly track: NowPlayingTrack | null;
  readonly playing: boolean;
  readonly status: PlaybackStatus;
  readonly offlineFailover: PlayerState["offlineFailover"];
  readonly position: number;
  readonly buffered: number;
  readonly volume: number;
  readonly volumeBoost: boolean;
  readonly muted: boolean;
  readonly rate: number;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
  readonly upNext: ReadonlyArray<UpNext>;
  readonly queueLength: number;
  readonly currentIndex: number;
  readonly queueRemainingMs: number;
  readonly nextTitle: string | null;
}

const nowPlayingOf = (track: CompactTrack | null): NowPlayingTrack | null =>
  track === null
    ? null
    : {
        trackId: track.id,
        title: track.title,
        artists: track.artists.map((artist) => ({ id: artist.id, name: artist.name })),
        albumId: track.albumId.length > 0 ? track.albumId : null,
        albumTitle: track.albumTitle ?? null,
        coverId: track.coverId,
        durationMs: track.durationMs,
      };

const upNextOf = (state: PlayerState): ReadonlyArray<UpNext> =>
  state.order.slice(state.cursor + 1, state.cursor + 1 + UpNextLimit).flatMap((position) => {
    const track = state.queue[position];
    if (track === undefined) return [];
    return [
      {
        position,
        trackId: track.id,
        title: track.title,
        artists: track.artists.map((artist) => artist.name).join(" · "),
        durationMs: track.durationMs,
      },
    ];
  });

export const readPlayer = (state: PlayerState): PlayerSnapshot => {
  const track = state.queue[state.order[state.cursor] ?? -1] ?? null;
  return {
    track: nowPlayingOf(track),
    playing: state.playing,
    status: state.status,
    offlineFailover: state.offlineFailover,
    position: state.position,
    buffered: state.buffered,
    volume: state.volume,
    volumeBoost: state.volumeBoost,
    muted: state.muted,
    rate: state.rate,
    shuffle: state.shuffle,
    repeat: state.repeat,
    upNext: upNextOf(state),
    queueLength: state.queue.length,
    currentIndex: state.cursor >= 0 ? state.cursor + 1 : 0,
    queueRemainingMs: state.order
      .slice(state.cursor + 1)
      .reduce((total, position) => total + (state.queue[position]?.durationMs ?? 0), 0),
    nextTitle: state.queue[state.order[state.cursor + 1] ?? -1]?.title ?? null,
  };
};

export const fraction = (value: number, total: number): number => {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(1, Math.max(0, value / total));
};

export const restartOrPrevious = (): void => {
  if (player.position() > 3) seekTo(0);
  else if (!previous()) seekTo(0);
};

export const volumeIconOf = (muted: boolean, volume: number): ReadonlyArray<string> =>
  muted || volume === 0 ? muteIcon : volume < 0.5 ? volumeLowIcon : volumeHighIcon;

export const repeatLabel = (mode: RepeatMode): string => {
  switch (mode) {
    case "one":
      return t("player.repeatOne");
    case "all":
      return t("player.repeatAll");
    case "off":
      return t("player.repeatOff");
  }
};

export const rateNumber = (rate: number): string =>
  Number.isInteger(rate) ? String(rate) : String(rate).replace(".", ",");

export const rateLabel = (rate: number): string => `${rateNumber(rate)}×`;

export const statusLabel = (status: PlaybackStatus, playing: boolean): string => {
  if (status === "error") return t("player.failed");
  if (status === "loading") return t("player.buffering");
  return playing ? t("player.pause") : t("player.play");
};
