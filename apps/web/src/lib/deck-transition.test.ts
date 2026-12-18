import { describe, expect, test } from "vitest";
import { fallbackFadeVolumes, trackDurationSeconds, transitionPlan } from "./deck-transition.ts";

const base = {
  durationSeconds: 200,
  currentTime: 0,
  rate: 1,
  crossfadeSeconds: 6,
  standbyHoldsNext: false,
  standbyReady: false,
  preloadingNext: false,
};

describe("trackDurationSeconds", () => {
  test("prefers the element duration", () => {
    expect(trackDurationSeconds({ elementDuration: 120, trackDurationMs: 9000 })).toBe(120);
  });

  test("falls back to the catalogue duration", () => {
    expect(trackDurationSeconds({ elementDuration: Number.NaN, trackDurationMs: 9000 })).toBe(9);
    expect(trackDurationSeconds({ elementDuration: Infinity, trackDurationMs: null })).toBe(0);
  });
});

describe("transitionPlan", () => {
  test("does nothing without a known duration", () => {
    expect(transitionPlan({ ...base, durationSeconds: 0 })).toEqual({
      preload: false,
      fadeDuration: null,
    });
  });

  test("preloads inside the lead window only", () => {
    expect(transitionPlan({ ...base, currentTime: 100 }).preload).toBe(false);
    expect(transitionPlan({ ...base, currentTime: 186 }).preload).toBe(true);
    expect(transitionPlan({ ...base, currentTime: 186, preloadingNext: true }).preload).toBe(false);
    expect(transitionPlan({ ...base, currentTime: 186, standbyHoldsNext: true }).preload).toBe(
      false,
    );
  });

  test("widens the lead window for long crossfades", () => {
    expect(transitionPlan({ ...base, crossfadeSeconds: 20, currentTime: 178 }).preload).toBe(true);
  });

  test("scales remaining time by playback rate", () => {
    expect(transitionPlan({ ...base, currentTime: 170, rate: 2 }).preload).toBe(true);
  });

  test("fades once the ready standby is within the fade window", () => {
    const ready = { ...base, standbyHoldsNext: true, standbyReady: true };
    expect(transitionPlan({ ...ready, currentTime: 190 }).fadeDuration).toBeNull();
    expect(transitionPlan({ ...ready, currentTime: 196 }).fadeDuration).toBe(4);
    expect(transitionPlan({ ...ready, currentTime: 200 }).fadeDuration).toBeNull();
  });

  test("never fades longer than half the track", () => {
    const short = { ...base, durationSeconds: 8, standbyHoldsNext: true, standbyReady: true };
    expect(transitionPlan({ ...short, currentTime: 3 }).fadeDuration).toBeNull();
    expect(transitionPlan({ ...short, currentTime: 5 }).fadeDuration).toBe(3);
  });

  test("skips fading when crossfade is off or standby is not ready", () => {
    const end = { ...base, currentTime: 197, standbyHoldsNext: true };
    expect(transitionPlan({ ...end, standbyReady: false }).fadeDuration).toBeNull();
    expect(
      transitionPlan({ ...end, standbyReady: true, crossfadeSeconds: 0 }).fadeDuration,
    ).toBeNull();
  });
});

describe("fallbackFadeVolumes", () => {
  const fade = { volume: 0.8, muted: false, outgoingGain: 1, incomingGain: 1 };

  test("moves volume from the outgoing to the incoming deck", () => {
    expect(fallbackFadeVolumes({ ...fade, progress: 0 })).toEqual({ outgoing: 0.8, incoming: 0 });
    expect(fallbackFadeVolumes({ ...fade, progress: 0.5 })).toEqual({
      outgoing: 0.4,
      incoming: 0.4,
    });
    expect(fallbackFadeVolumes({ ...fade, progress: 3 })).toEqual({ outgoing: 0, incoming: 0.8 });
  });

  test("stays silent when muted and caps boosted gains", () => {
    expect(fallbackFadeVolumes({ ...fade, muted: true, progress: 0.5 })).toEqual({
      outgoing: 0,
      incoming: 0,
    });
    expect(fallbackFadeVolumes({ ...fade, volume: 2, incomingGain: 3, progress: 1 }).incoming).toBe(
      1,
    );
  });
});
