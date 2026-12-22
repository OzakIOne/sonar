import { Clock, Context, Effect, Layer, Ref, Semaphore } from "effect";
import { ServerConfig } from "../auth/server-config.ts";

/**
 * MusicBrainz allows one request per second per client and answers every further call with
 * `503` until the rate drops. One budget is shared by every MusicBrainz caller of the
 * server, so search and recommendation identity lookups cannot starve each other.
 */
export interface MusicBrainzThrottle {
  readonly throttle: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

export class MusicBrainzLimiter extends Context.Service<MusicBrainzLimiter, MusicBrainzThrottle>()(
  "sonar/search/MusicBrainzLimiter",
) {
  static readonly layer = Layer.effect(
    MusicBrainzLimiter,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const lock = yield* Semaphore.make(1);
      const lastCallAt = yield* Ref.make(Number.NEGATIVE_INFINITY);
      return {
        throttle: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            const wait = (yield* Ref.get(lastCallAt)) + config.musicbrainzIntervalMs - now;
            if (wait > 0) yield* Effect.sleep(wait);
            return yield* effect.pipe(
              Effect.ensuring(
                Effect.flatMap(Clock.currentTimeMillis, (at) => Ref.set(lastCallAt, at)),
              ),
            );
          }).pipe(Semaphore.withPermit(lock)),
      };
    }),
  );
}
