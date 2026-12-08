import { Duration, Effect, Metric } from "effect";
import { backfillLoudness } from "../library/loudness-backfill.ts";
import { scanLibrary } from "../library/scan.ts";
import { scanDuration, scanRuns } from "../observability/metrics.ts";
import { BackgroundRuntime } from "./runtime.ts";

export const launchLibraryScan = (input: { readonly jobId: string; readonly full: boolean }) =>
  Effect.gen(function* () {
    const background = yield* BackgroundRuntime;
    yield* background.spawn(
      Effect.timed(scanLibrary({ jobId: input.jobId, full: input.full })).pipe(
        Effect.withSpan("library.scan"),
        Effect.tap(([duration]) => Metric.update(scanDuration, Duration.toMillis(duration))),
        Effect.tap(() => Metric.update(scanRuns, 1)),
        Effect.asVoid,
        Effect.andThen(
          backfillLoudness().pipe(
            Effect.withSpan("library.loudness_backfill"),
            Effect.catchCause((cause) =>
              Effect.logError("library.loudness_backfill_failed", cause),
            ),
          ),
        ),
      ),
    );
  });
