import { spawn } from "node:child_process";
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
const MAX_STDERR_TAIL_CHARS = 16_384;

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
    let settled = false;
    let tail = "";
    const finish = (value: LoudnessMeasurement): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resume(Effect.succeed(value));
    };

    const child = spawn(
      "ffmpeg",
      [
        "-nostats",
        "-hide_banner",
        "-threads",
        "1",
        "-vn",
        "-sn",
        "-dn",
        "-i",
        path,
        "-af",
        "ebur128=peak=true:framelog=quiet",
        "-f",
        "null",
        "-",
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );

    const timer = setTimeout(() => {
      child.kill();
      finish(emptyLoudness);
    }, FFMPEG_TIMEOUT_MS);

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      tail = (tail + chunk).slice(-MAX_STDERR_TAIL_CHARS);
    });

    child.on("error", () => finish(emptyLoudness));
    child.on("close", (code) => {
      if (code !== 0) {
        finish(emptyLoudness);
        return;
      }
      finish(parseEbuR128Summary(tail));
    });

    return Effect.sync(() => {
      clearTimeout(timer);
      if (!settled) child.kill();
    });
  }).pipe(Effect.withSpan("library.measureLoudness"));
