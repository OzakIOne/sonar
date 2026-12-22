import { Effect, Option, Schema } from "effect";

const TIMEOUT_MS = 8_000;

export class UpstreamError extends Schema.TaggedError<
  UpstreamError,
  { readonly brand: unique symbol }
>()("UpstreamError", {
  label: Schema.String,
  message: Schema.String,
}) {}

const failure = (label: string, message: string) => new UpstreamError({ label, message });

/**
 * Reads one JSON document from an upstream service. `204` and `404` mean "nothing to
 * read", which is how ListenBrainz answers an account without recommendations and how it
 * answers an unknown account; every other non-2xx status is a failure.
 */
export const getJson = <S extends Schema.Top>(input: {
  readonly label: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly schema: S;
}): Effect.Effect<Option.Option<S["Type"]>, UpstreamError, S["DecodingServices"]> =>
  Effect.gen(function* () {
    const unreachable = () => failure(input.label, `${input.label} is unreachable`);
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        fetch(input.url, {
          headers: { accept: "application/json", ...input.headers },
          signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        }),
      catch: unreachable,
    });
    if (response.status === 204 || response.status === 404) {
      yield* Effect.tryPromise({
        try: () => response.body?.cancel() ?? Promise.resolve(),
        catch: unreachable,
      }).pipe(Effect.ignore);
      return Option.none();
    }
    if (!response.ok) {
      return yield* Effect.fail(
        failure(input.label, `${input.label} returned HTTP ${response.status}`),
      );
    }
    const payload = yield* Effect.tryPromise({ try: () => response.json(), catch: unreachable });
    const decoded = yield* Schema.decodeUnknownEffect(input.schema)(payload).pipe(
      Effect.mapError(() => failure(input.label, `${input.label} sent an unexpected response`)),
    );
    return Option.some(decoded);
  });
