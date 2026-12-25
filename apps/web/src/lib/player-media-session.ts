import { api } from "./client.ts";
import type { CompactTrack } from "./compact-track.ts";

export const mediaSessionOf = (): MediaSession | undefined => {
  if (typeof navigator === "undefined") return undefined;
  if (!("mediaSession" in navigator)) return undefined;
  return navigator.mediaSession;
};

export const setMediaSessionMetadata = (track: CompactTrack | null): void => {
  const mediaSession = mediaSessionOf();
  if (mediaSession === undefined) return;
  if (track === null) {
    mediaSession.metadata = null;
    mediaSession.playbackState = "none";
    return;
  }
  if (typeof MediaMetadata === "undefined") return;
  const artwork =
    track.coverId === null
      ? []
      : [{ src: api.urls.cover("album", track.coverId), sizes: "512x512" }];
  try {
    mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artists.map((artist) => artist.name).join(" · "),
      album: track.albumTitle ?? "",
      artwork,
    });
  } catch {
    return;
  }
};

export const setMediaSessionPosition = (input: {
  readonly track: CompactTrack | null;
  readonly position: number;
  readonly rate: number;
}): void => {
  const mediaSession = mediaSessionOf();
  if (mediaSession === undefined || input.track === null) return;
  const duration = input.track.durationMs / 1000;
  if (duration <= 0) return;
  try {
    mediaSession.setPositionState({
      duration,
      position: Math.min(Math.max(input.position, 0), duration),
      playbackRate: input.rate,
    });
  } catch {
    return;
  }
};

const safeActionHandler = (input: {
  readonly mediaSession: MediaSession;
  readonly action: MediaSessionAction;
  readonly handler: MediaSessionActionHandler | null;
}): void => {
  try {
    input.mediaSession.setActionHandler(input.action, input.handler);
  } catch {
    return;
  }
};

export const bindMediaSessionHandlers = (handlers: {
  readonly play: () => void;
  readonly pause: () => void;
  readonly next: () => void;
  readonly previous: () => void;
  readonly seekTo: (seconds: number) => void;
  readonly seekBy: (delta: number) => void;
}): void => {
  const mediaSession = mediaSessionOf();
  if (mediaSession === undefined) return;
  safeActionHandler({ mediaSession, action: "play", handler: handlers.play });
  safeActionHandler({ mediaSession, action: "pause", handler: handlers.pause });
  safeActionHandler({ mediaSession, action: "nexttrack", handler: handlers.next });
  safeActionHandler({ mediaSession, action: "previoustrack", handler: handlers.previous });
  safeActionHandler({
    mediaSession,
    action: "seekto",
    handler: ({ seekTime }) => {
      if (seekTime !== undefined) handlers.seekTo(seekTime);
    },
  });
  safeActionHandler({
    mediaSession,
    action: "seekbackward",
    handler: ({ seekOffset }) => {
      handlers.seekBy(-(seekOffset ?? 10));
    },
  });
  safeActionHandler({
    mediaSession,
    action: "seekforward",
    handler: ({ seekOffset }) => {
      handlers.seekBy(seekOffset ?? 10);
    },
  });
  safeActionHandler({ mediaSession, action: "stop", handler: handlers.pause });
};
