import { describe, expect, test } from "vitest";
import {
  EQUALIZER_FREQUENCIES,
  EQUALIZER_PRESETS,
  clampBandGain,
  decodeEqualizerState,
  defaultEqualizerState,
  detectEqualizerPreset,
  encodeEqualizerState,
  formatFrequency,
  formatGainDb,
} from "./equalizer.ts";

describe("equalizer", () => {
  test("clamps gains to [-12, 12] in 0.5 dB steps", () => {
    expect(clampBandGain(20)).toBe(12);
    expect(clampBandGain(-20)).toBe(-12);
    expect(clampBandGain(3.3)).toBe(3.5);
    expect(clampBandGain(Number.NaN)).toBe(0);
  });

  test("round-trips persisted state and handles invalid payloads safely", () => {
    const encoded = encodeEqualizerState({
      enabled: true,
      bands: [...EQUALIZER_PRESETS.bass],
    });
    expect(decodeEqualizerState(encoded)).toEqual({
      enabled: true,
      bands: [...EQUALIZER_PRESETS.bass],
    });
    expect(decodeEqualizerState(null)).toEqual(defaultEqualizerState);
    expect(decodeEqualizerState("not-json")).toEqual(defaultEqualizerState);
    expect(decodeEqualizerState(JSON.stringify({ enabled: true, bands: [99, -99] }))).toEqual({
      enabled: true,
      bands: [12, -12, 0, 0, 0, 0, 0, 0, 0, 0],
    });
  });

  test("detects built-in presets and falls back to custom", () => {
    expect(detectEqualizerPreset(EQUALIZER_PRESETS.flat)).toBe("flat");
    expect(detectEqualizerPreset(EQUALIZER_PRESETS.bass)).toBe("bass");
    expect(detectEqualizerPreset(EQUALIZER_PRESETS.night)).toBe("night");
    expect(detectEqualizerPreset([1, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe("custom");
  });

  test("formats band frequencies and gain labels", () => {
    expect(EQUALIZER_FREQUENCIES).toHaveLength(10);
    expect(formatFrequency(64)).toBe("64 Hz");
    expect(formatFrequency(4000)).toBe("4 kHz");
    expect(formatGainDb(0)).toBe("0 dB");
    expect(formatGainDb(-0)).toBe("0 dB");
    expect(formatGainDb(4.5)).toBe("+4.5 dB");
    expect(formatGainDb(-3)).toBe("-3 dB");
  });
});
