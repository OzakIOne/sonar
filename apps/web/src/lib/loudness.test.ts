import { describe, expect, test } from "vitest";
import { normalizationGainDb, normalizationLinearGain } from "./loudness.ts";

describe("loudness normalization", () => {
  test("returns neutral gain when disabled or unmeasured", () => {
    expect(normalizationGainDb(null)).toBe(0);
    expect(normalizationGainDb({ loudnessLufs: null, loudnessPeakDb: null })).toBe(0);
    expect(normalizationLinearGain({ loudnessLufs: -8, loudnessPeakDb: -0.5 }, false)).toBe(1);
    expect(normalizationLinearGain({ loudnessLufs: null }, true)).toBe(1);
  });

  test("attenuates loud tracks toward -14 LUFS", () => {
    expect(normalizationGainDb({ loudnessLufs: -8, loudnessPeakDb: -0.5 })).toBe(-6);
    expect(normalizationLinearGain({ loudnessLufs: -8, loudnessPeakDb: -0.5 }, true)).toBeCloseTo(
      10 ** (-6 / 20),
      5,
    );
  });

  test("boosts quiet tracks while respecting true peak headroom to avoid clipping", () => {
    expect(normalizationGainDb({ loudnessLufs: -20, loudnessPeakDb: -8 })).toBe(6);
    expect(normalizationGainDb({ loudnessLufs: -20, loudnessPeakDb: -2 })).toBe(2);
    expect(normalizationGainDb({ loudnessLufs: -40, loudnessPeakDb: -20 })).toBe(12);
    expect(normalizationGainDb({ loudnessLufs: 5, loudnessPeakDb: 0 })).toBe(-12);
    expect(normalizationGainDb({ loudnessLufs: -15, loudnessPeakDb: 1.2 })).toBeCloseTo(-1.2, 5);
  });
});
