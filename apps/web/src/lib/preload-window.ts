import type { CompactTrack } from "./compact-track.ts";
import type { PreloadAhead } from "./player-storage.ts";

const MS_PER_MINUTE = 60_000;

export interface PreloadWindowInput {
  readonly queue: ReadonlyArray<CompactTrack>;
  readonly order: ReadonlyArray<number>;
  readonly cursor: number;
  readonly setting: PreloadAhead;
  readonly isOffline: (trackId: string) => boolean;
}

export const computePreloadWindow = (input: PreloadWindowInput): ReadonlyArray<CompactTrack> => {
  const { queue, order, cursor, setting, isOffline } = input;
  if ((setting.tracks <= 0 && setting.minutes <= 0) || queue.length === 0 || cursor < 0) {
    return [];
  }

  const targetMs = setting.minutes > 0 ? setting.minutes * MS_PER_MINUTE : 0;
  const targetTracks = setting.tracks;
  const selected: Array<CompactTrack> = [];
  const seen = new Set<string>();
  let considered = 0;
  let accumulatedMs = 0;

  for (let position = cursor + 1; position < order.length; position += 1) {
    const trackIndex = order[position];
    if (trackIndex === undefined) continue;
    const track = queue[trackIndex];
    if (track === undefined) continue;

    if (considered >= targetTracks && accumulatedMs >= targetMs) break;

    considered += 1;
    accumulatedMs += Math.max(0, track.durationMs);
    if (isOffline(track.id) || seen.has(track.id)) continue;
    seen.add(track.id);
    selected.push(track);
  }

  return selected;
};
