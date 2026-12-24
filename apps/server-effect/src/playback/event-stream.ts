import { Clock, Effect, Schedule, Stream, type Duration } from "effect";
import { SqlClient } from "effect/sql";
import { isPlayerSessionActive } from "../repositories/playback-handoff.ts";

const encoder = new TextEncoder();

export const keepPlaybackStreamWhileActive = Effect.fn("Playback.keepStreamWhileActive")(
  function* (input: {
    readonly events: Stream.Stream<Uint8Array>;
    readonly playerId: string;
    readonly heartbeat: Duration.Input;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const isActive = Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) => isPlayerSessionActive(input.playerId, now)),
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.orElseSucceed(() => false),
    );
    const heartbeats = Stream.fromSchedule(Schedule.spaced(input.heartbeat)).pipe(
      Stream.mapEffect(() => isActive),
      Stream.takeWhile((active) => active),
      Stream.map(() => encoder.encode(": ping\n\n")),
    );
    return Stream.merge(input.events, heartbeats, { haltStrategy: "either" });
  },
);
