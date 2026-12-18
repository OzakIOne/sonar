import { MAX_NORMAL_VOLUME } from "./player-storage.ts";

const PRELOAD_LEAD_SECONDS = 15;
const MINIMUM_RATE = 0.25;

export const trackDurationSeconds = (input: {
  readonly elementDuration: number;
  readonly trackDurationMs: number | null;
}): number => {
  if (Number.isFinite(input.elementDuration) && input.elementDuration > 0) {
    return input.elementDuration;
  }
  if (input.trackDurationMs !== null && input.trackDurationMs > 0) {
    return input.trackDurationMs / 1000;
  }
  return 0;
};

export interface TransitionPlan {
  readonly preload: boolean;
  readonly fadeDuration: number | null;
}

export const transitionPlan = (input: {
  readonly durationSeconds: number;
  readonly currentTime: number;
  readonly rate: number;
  readonly crossfadeSeconds: number;
  readonly standbyHoldsNext: boolean;
  readonly standbyReady: boolean;
  readonly preloadingNext: boolean;
}): TransitionPlan => {
  if (input.durationSeconds <= 0) return { preload: false, fadeDuration: null };
  const rate = Math.max(MINIMUM_RATE, input.rate);
  const realRemaining = (input.durationSeconds - input.currentTime) / rate;
  const leadWindow = Math.max(PRELOAD_LEAD_SECONDS, input.crossfadeSeconds + 3);
  const preload = realRemaining <= leadWindow && !input.standbyHoldsNext && !input.preloadingNext;
  if (
    input.crossfadeSeconds <= 0 ||
    !input.standbyHoldsNext ||
    !input.standbyReady ||
    realRemaining <= 0
  ) {
    return { preload, fadeDuration: null };
  }
  const maxFade = Math.min(input.crossfadeSeconds, input.durationSeconds / 2 / rate);
  if (maxFade <= 0 || realRemaining > maxFade) return { preload, fadeDuration: null };
  return { preload, fadeDuration: Math.min(maxFade, realRemaining) };
};

export const fallbackFadeVolumes = (input: {
  readonly volume: number;
  readonly muted: boolean;
  readonly outgoingGain: number;
  readonly incomingGain: number;
  readonly progress: number;
}): { readonly outgoing: number; readonly incoming: number } => {
  const base = input.muted ? 0 : Math.min(MAX_NORMAL_VOLUME, Math.max(0, input.volume));
  const progress = Math.min(1, Math.max(0, input.progress));
  return {
    outgoing: Math.max(0, base * Math.min(1, input.outgoingGain) * (1 - progress)),
    incoming: Math.min(MAX_NORMAL_VOLUME, base * Math.min(1, input.incomingGain) * progress),
  };
};
