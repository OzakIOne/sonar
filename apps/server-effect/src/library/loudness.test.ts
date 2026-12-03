import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { measureLoudness, parseEbuR128Summary } from "./loudness.ts";

const makeSineWav = (seconds: number, amplitude: number): Buffer => {
  const sampleRate = 48_000;
  const channels = 1;
  const numSamples = Math.floor(sampleRate * seconds);
  const dataSize = numSamples * channels * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * 2, 28);
  buffer.writeUInt16LE(channels * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < numSamples; index += 1) {
    const sample = Math.sin((2 * Math.PI * 1000 * index) / sampleRate) * amplitude;
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + index * 2);
  }
  return buffer;
};

describe("EBU R128 loudness measurement", () => {
  test("parses integrated loudness and true peak from ffmpeg summary", () => {
    const stderr = [
      "[Parsed_ebur128_0 @ 0x1] Summary:",
      "",
      "  Integrated loudness:",
      "    I:         -11.4 LUFS",
      "    Threshold: -21.5 LUFS",
      "",
      "  Loudness range:",
      "    LRA:         4.2 LU",
      "",
      "  True peak:",
      "    Peak:       -0.8 dBFS",
    ].join("\n");
    expect(parseEbuR128Summary(stderr)).toEqual({
      loudnessLufs: -11.4,
      loudnessPeakDb: -0.8,
    });
  });

  test("returns nulls when summary is missing or silent (-inf)", () => {
    const silent = [
      "Summary:",
      "  Integrated loudness:",
      "    I:         -inf LUFS",
      "  True peak:",
      "    Peak:      -inf dBFS",
    ].join("\n");
    expect(parseEbuR128Summary(silent)).toEqual({
      loudnessLufs: null,
      loudnessPeakDb: null,
    });
    expect(parseEbuR128Summary("")).toEqual({
      loudnessLufs: null,
      loudnessPeakDb: null,
    });
  });

  test("measures real EBU R128 loudness on a WAV file via ffmpeg", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sonar-loudness-"));
    try {
      const wavPath = join(dir, "tone.wav");
      writeFileSync(wavPath, makeSineWav(1, 0.5));
      const measured = await Effect.runPromise(measureLoudness(wavPath));
      expect(measured.loudnessLufs).not.toBeNull();
      expect(measured.loudnessPeakDb).not.toBeNull();
      expect(measured.loudnessLufs ?? 0).toBeLessThan(-5);
      expect(measured.loudnessLufs ?? 0).toBeGreaterThan(-15);
      expect(measured.loudnessPeakDb ?? 0).toBeLessThan(-4);
      expect(measured.loudnessPeakDb ?? 0).toBeGreaterThan(-8);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("degrades gracefully to nulls on missing files", async () => {
    const measured = await Effect.runPromise(measureLoudness("/nonexistent/sonar-missing.wav"));
    expect(measured).toEqual({ loudnessLufs: null, loudnessPeakDb: null });
  });
});
