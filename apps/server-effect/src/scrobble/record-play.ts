import { Effect, Metric } from "effect";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { BackgroundRuntime } from "../background/runtime.ts";
import { scrobbleDeliveries } from "../observability/metrics.ts";
import { PluginHost } from "../plugins/host.ts";
import { deliverForUser } from "./delivery.ts";
import { recordScrobble } from "./service.ts";

export const recordPlay = Effect.fn("Scrobble.recordPlay")(function* (input: {
  readonly userId: string;
  readonly config: ServerConfigShape;
  readonly trackId: string;
  readonly playedAt: string;
  readonly durationPlayedMs: number;
  readonly source: "web" | "pwa" | "api";
}) {
  const plugins = yield* PluginHost;
  const recorded = yield* recordScrobble({
    userId: input.userId,
    secret: input.config.secret,
    trackId: input.trackId,
    playedAt: input.playedAt,
    durationPlayedMs: input.durationPlayedMs,
    source: input.source,
    scrobblers: plugins.scrobblers,
  });
  yield* Effect.forkDetach(
    plugins
      .emit("play.recorded", {
        playId: recorded.play.id,
        trackId: recorded.play.trackId,
        userId: input.userId,
        playedAt: recorded.play.playedAt,
        durationPlayedMs: recorded.play.durationPlayedMs,
        source: recorded.play.source,
      })
      .pipe(Effect.timeout("2 seconds"), Effect.ignore),
  );
  if (recorded.queued > 0 && !input.config.scrobbleOffline) {
    const background = yield* BackgroundRuntime;
    yield* background.spawn(
      deliverForUser({
        userId: input.userId,
        config: input.config,
        scrobblers: plugins.scrobblers,
      }).pipe(
        Effect.withSpan("scrobble.deliver"),
        Effect.tap((result) => Metric.update(scrobbleDeliveries, result.delivered + result.failed)),
      ),
    );
  }
  return recorded.play;
});
