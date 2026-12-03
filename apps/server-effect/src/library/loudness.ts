import { execFile } from "node:child_process";
import { Effect } from "effect";

export interface LoudnessMeasurement {
  readonly loudnessLufs: number | null;
  readonly loudnessPeakDb: number | null;
}

const emptyLoudness: LoudnessMeasurement = {
  loudnessLufs: null,
  loudnessPeakDb: null,
};

const FFMPEG_TIMEOUT_MS = 15_000;

const parseFiniteNumber = (raw: string | undefined): number | null => {
  if (raw === undefined) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 100) / 100;
};

export const parseEbuR128Summary = (stderr: string): LoudnessMeasurement => {
  const summaryIndex = stderr.lastIndexOf("Summary:");
  const section = summaryIndex >= 0 ? stderr.slice(summaryIndex) : stderr;
  const integratedMatch = /Integrated loudness:[\s\S]*?^\s*I:\s*(-?\d+(?:\.\d+)?)\s*LUFS\b/m.exec(
    section,
  );
  const peakMatch = /True peak:[\s\S]*?^\s*Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS\b/m.exec(section);
  return {
    loudnessLufs: parseFiniteNumber(integratedMatch?.[1]),
    loudnessPeakDb: parseFiniteNumber(peakMatch?.[1]),
  };
};

export const measureLoudness = (path: string): Effect.Effect<LoudnessMeasurement> =>
  Effect.callback<LoudnessMeasurement>((resume) => {
    const child = execFile(
      "ffmpeg",
      ["-nostats", "-hide_banner", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"],
      { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      (error, _stdout, stderr) => {
        if (error !== null) {
          resume(Effect.succeed(emptyLoudness));
          return;
        }
        resume(Effect.succeed(parseEbuR128Summary(stderr)));
      },
    );
    return Effect.sync(() => {
      child.kill();
    });
  }).pipe(Effect.withSpan("library.measureLoudness"));
