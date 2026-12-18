import { Effect } from "effect";
import type { PluginContext } from "../../../packages/contract/src/plugin.ts";
import type { MediaType, Source } from "./types.ts";

export type DownloadOutcome = {
  readonly url: string;
  readonly status: string;
  readonly files: ReadonlyArray<string>;
  readonly error: string | null;
  readonly source?: Source;
  readonly mediaType?: MediaType;
  readonly id?: string;
};

export const messageOf = <E>(error: E): string =>
  error instanceof Error ? error.message : String(error);

export const failure = <E>(url: string, error: E): DownloadOutcome => ({
  url,
  status: "failed",
  files: [],
  error: messageOf(error),
});

export const replayFailure = (input: {
  readonly id: string;
  readonly reason: string;
  readonly source?: Source;
  readonly mediaType?: MediaType;
}): DownloadOutcome => ({
  ...failure(input.id, input.reason),
  source: input.source,
  mediaType: input.mediaType,
  id: input.id,
});

export const scanWhenDownloaded = (input: {
  readonly context: PluginContext;
  readonly outcomes: ReadonlyArray<DownloadOutcome>;
}): Effect.Effect<void> =>
  input.outcomes.some((outcome) => outcome.status === "done")
    ? Effect.tryPromise({
        try: () => input.context.requestLibraryScan(),
        catch: messageOf,
      }).pipe(
        Effect.catch((message) =>
          Effect.sync(() => input.context.log(`Library scan request failed: ${message}`)),
        ),
      )
    : Effect.void;
