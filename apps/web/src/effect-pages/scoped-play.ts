import { Effect, Schema } from "effect";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";
import { session } from "../lib/session.ts";
import { apiFailure } from "./queries.ts";

export const SelectionScope = Schema.Struct({ userId: Schema.String, version: Schema.Number });
export type SelectionScope = typeof SelectionScope.Type;

export const ensureCurrent = (scope: SelectionScope) =>
  Effect.suspend(() => (session.isCurrent(scope) ? Effect.void : Effect.interrupt));

export const playTrackIds = (input: {
  readonly scope: SelectionScope;
  readonly trackIds: ReadonlyArray<string>;
}) =>
  Effect.forEach(
    input.trackIds,
    (id) =>
      ensureCurrent(input.scope).pipe(
        Effect.andThen(
          Effect.tryPromise({
            try: (signal) => api.library.track(id, signal),
            catch: apiFailure,
          }),
        ),
      ),
    { concurrency: 4 },
  ).pipe(
    Effect.flatMap((tracks) =>
      Effect.sync(() => {
        if (session.isCurrent(input.scope)) {
          playQueue({ tracks, start: 0, preserveOrder: true });
        }
      }),
    ),
  );
