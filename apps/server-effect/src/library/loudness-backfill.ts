import { Effect, Option } from "effect";
import * as jobs from "../repositories/jobs.ts";
import * as library from "../repositories/library.ts";
import { measureLoudness } from "./loudness.ts";

const CHUNK_SIZE = 128;
const MEASURE_CONCURRENCY = 8;

export interface LoudnessBackfillSummary {
  readonly jobId: string | null;
  readonly measured: number;
  readonly unavailable: number;
  readonly pending: number;
  readonly totalMillis: number;
}

const emptySummary = (pending: number): LoudnessBackfillSummary => ({
  jobId: null,
  measured: 0,
  unavailable: 0,
  pending,
  totalMillis: 0,
});

const measureOne = (candidate: library.LoudnessCandidate) =>
  measureLoudness(candidate.path).pipe(
    Effect.map((measured) =>
      measured.loudnessLufs === null
        ? null
        : {
            trackId: candidate.id,
            loudnessLufs: measured.loudnessLufs,
            loudnessPeakDb: measured.loudnessPeakDb,
          },
    ),
  );

export const backfillLoudness = Effect.fn("Library.backfillLoudness")(function* (
  options: { readonly jobId?: string } = {},
) {
  const running = yield* jobs.findRunningJob("backfill");
  if (options.jobId === undefined && Option.isSome(running)) {
    return emptySummary(yield* library.countTracksWithoutLoudness);
  }

  const pendingAtStart = yield* library.countTracksWithoutLoudness;
  if (pendingAtStart === 0) return emptySummary(0);

  const startedAt = performance.now();
  const jobId = options.jobId ?? (yield* library.startJob("backfill"));
  let measured = 0;
  let unavailable = 0;
  let processed = 0;
  let cursor = "";

  const run = Effect.gen(function* () {
    let chunk = yield* library.listTracksWithoutLoudness({ after: cursor, limit: CHUNK_SIZE });
    while (chunk.length > 0) {
      const results = yield* Effect.forEach(chunk, measureOne, {
        concurrency: MEASURE_CONCURRENCY,
      });
      const updates: Array<{
        readonly trackId: string;
        readonly loudnessLufs: number;
        readonly loudnessPeakDb: number | null;
      }> = [];
      for (const entry of results) {
        if (entry !== null) {
          updates.push(entry);
          measured += 1;
        } else {
          unavailable += 1;
        }
      }
      if (updates.length > 0) {
        yield* library.setTrackLoudnessBatch(updates);
      }
      processed += chunk.length;
      cursor = chunk[chunk.length - 1]?.id ?? cursor;
      yield* library.updateJobProgress(jobId, Math.min(1, processed / pendingAtStart));
      chunk = yield* library.listTracksWithoutLoudness({ after: cursor, limit: CHUNK_SIZE });
    }
  });

  const result = yield* Effect.result(run);
  const pending = yield* library.countTracksWithoutLoudness;
  const summary: LoudnessBackfillSummary = {
    jobId,
    measured,
    unavailable,
    pending,
    totalMillis: Math.round(performance.now() - startedAt),
  };

  if (result._tag === "Failure") {
    yield* library.finishJob({
      id: jobId,
      state: "failed",
      result: summary,
      errorCode: "loudness_backfill_failed",
    });
    return yield* Effect.fail(result.failure);
  }

  yield* library.finishJob({ id: jobId, state: "succeeded", result: summary, errorCode: null });
  return summary;
});
