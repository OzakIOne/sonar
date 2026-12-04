export const AUTOPLAY_BATCH = 10;
export const AUTOPLAY_MAX_SEEDS = 4;
export const AUTOPLAY_SIMILAR_LIMIT = 20;

export interface AutoplayTrigger {
  readonly enabled: boolean;
  readonly playing: boolean;
  readonly repeat: "off" | "all" | "one";
  readonly sleepUntilTrackEnd: boolean;
  readonly offlinePlayback: boolean;
  readonly cursor: number;
  readonly orderLength: number;
}

export const shouldExtendQueue = (trigger: AutoplayTrigger): boolean =>
  trigger.enabled &&
  trigger.playing &&
  trigger.repeat === "off" &&
  !trigger.sleepUntilTrackEnd &&
  !trigger.offlinePlayback &&
  trigger.orderLength > 0 &&
  trigger.cursor === trigger.orderLength - 1;

export const autoplaySeeds = (playOrderIds: ReadonlyArray<string>): ReadonlyArray<string> => {
  const seeds: Array<string> = [];
  for (const id of playOrderIds.toReversed()) {
    if (seeds.includes(id)) continue;
    seeds.push(id);
    if (seeds.length >= AUTOPLAY_MAX_SEEDS) break;
  }
  return seeds;
};

export const freshCandidates = <Candidate extends { readonly id: string }>(options: {
  readonly queuedIds: ReadonlySet<string>;
  readonly candidates: ReadonlyArray<Candidate>;
}): ReadonlyArray<Candidate> => {
  const seen = new Set(options.queuedIds);
  const picked: Array<Candidate> = [];
  for (const candidate of options.candidates) {
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    picked.push(candidate);
    if (picked.length >= AUTOPLAY_BATCH) break;
  }
  return picked;
};
