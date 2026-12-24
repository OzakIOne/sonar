import { Duration, Effect, Metric, Option } from "effect";
import { backfillLoudness } from "../library/loudness-backfill.ts";
import { scanLibrary } from "../library/scan.ts";
import { scanDuration, scanRuns } from "../observability/metrics.ts";
import { claimScanJob } from "../repositories/jobs.ts";
import { BackgroundRuntime } from "./runtime.ts";

const RUNNING_SCAN_POLL = Duration.seconds(2);

const libraryScan = (input: { readonly jobId: string; readonly full: boolean }) =>
  Effect.timed(scanLibrary({ jobId: input.jobId, full: input.full })).pipe(
    Effect.withSpan("library.scan"),
    Effect.tap(([duration]) => Metric.update(scanDuration, Duration.toMillis(duration))),
    Effect.tap(() => Metric.update(scanRuns, 1)),
    Effect.asVoid,
    Effect.andThen(
      backfillLoudness().pipe(
        Effect.withSpan("library.loudness_backfill"),
        Effect.catchCause((cause) => Effect.logError("library.loudness_backfill_failed", cause)),
      ),
    ),
  );

export const scanAfterRunningScan = Effect.gen(function* () {
  let claimed = yield* claimScanJob;
  while (Option.isNone(claimed)) {
    yield* Effect.sleep(RUNNING_SCAN_POLL);
    claimed = yield* claimScanJob;
  }
  yield* libraryScan({ jobId: claimed.value, full: false });
}).pipe(Effect.withSpan("library.requested_scan"));

export const launchLibraryScan = (input: { readonly full: boolean }) =>
  Effect.gen(function* () {
    const claimed = yield* claimScanJob;
    if (Option.isNone(claimed)) return claimed;
    const background = yield* BackgroundRuntime;
    yield* background.spawn(libraryScan({ jobId: claimed.value, full: input.full }));
    return claimed;
  }).pipe(Effect.uninterruptible);
