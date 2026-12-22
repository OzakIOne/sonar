import { SonarApiError } from "@sonar/api-client";
import { Effect, Schedule, Stream } from "effect";
import { api } from "./client.ts";
import { nowPlaying } from "./now-playing.ts";

export const reportPresenceWhileConnected = (proof: string): Effect.Effect<void> =>
  nowPlaying().pipe(
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.runForEach((current) =>
      Effect.tryPromise({
        try: () => api.library.playback.updatePresence({ proof, body: current }),
        catch: (error) => (error instanceof Error ? error : new Error("presence_failed")),
      }).pipe(
        Effect.timeout("5 seconds"),
        Effect.retry({
          schedule: Schedule.spaced("2 seconds"),
          while: (error) => !(error instanceof SonarApiError && error.status < 500),
        }),
        Effect.ignore,
      ),
    ),
  );
