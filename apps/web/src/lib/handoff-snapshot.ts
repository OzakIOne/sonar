import type { HandoffPlaybackSnapshot } from "./player.ts";

const MAX_SNAPSHOT_TRACKS = 200;
const KEPT_PREVIOUS_TRACKS = 20;

export const fitSnapshot = (snapshot: HandoffPlaybackSnapshot): HandoffPlaybackSnapshot => {
  const overflow = snapshot.trackIds.length - MAX_SNAPSHOT_TRACKS;
  if (overflow <= 0) return snapshot;
  const start = Math.min(Math.max(snapshot.currentIndex - KEPT_PREVIOUS_TRACKS, 0), overflow);
  return {
    trackIds: snapshot.trackIds.slice(start, start + MAX_SNAPSHOT_TRACKS),
    currentIndex: snapshot.currentIndex - start,
    positionMs: snapshot.positionMs,
    wasPlaying: snapshot.wasPlaying,
  };
};
