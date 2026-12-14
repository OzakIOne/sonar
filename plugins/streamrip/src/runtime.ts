import { Deferred, Effect, Fiber, Layer, Schema, Scope } from "effect";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { ClientRegistry } from "./clients.ts";
import { defaultDbPath } from "./config.ts";
import { DownloadDb } from "./database.ts";
import { HttpClient } from "./http-client.ts";
import { sweepStalePartials } from "./media.ts";
import type { StreamripConfig } from "./types.ts";

export class RuntimeFailure extends Schema.TaggedError<
  RuntimeFailure,
  { readonly brand: unique symbol }
>()("streamrip/RuntimeFailure", {
  message: Schema.String,
}) {}

export type RuntimeServices = DownloadDb | HttpClient | ClientRegistry;

export interface WithRuntimeInput<A, E> {
  readonly config: StreamripConfig;
  readonly dbPath?: string;
  readonly program: Effect.Effect<A, E, RuntimeServices | Scope.Scope>;
}

const dbEnabled = (config: StreamripConfig): boolean =>
  config.database.downloadsEnabled || config.database.failedDownloadsEnabled;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const httpLayer = (config: StreamripConfig) =>
  Layer.merge(
    ClientRegistry.Live(config),
    HttpClient.Live({
      requestsPerMinute: config.requestsPerMinute,
      verifySsl: config.verifySsl,
    }),
  );

const servicesLayer = (input: { readonly config: StreamripConfig; readonly dbPath: string }) =>
  Layer.merge(
    dbEnabled(input.config)
      ? DownloadDb.Live(input.dbPath, {
          downloads: input.config.database.downloadsEnabled,
          failed: input.config.database.failedDownloadsEnabled,
        })
      : DownloadDb.Disabled,
    httpLayer(input.config),
  );

const resolveDbPath = (input: {
  readonly config: StreamripConfig;
  readonly dbPath?: string;
}): string => {
  const candidate = input.dbPath ?? input.config.database.path;
  return candidate !== undefined && candidate.length > 0 ? candidate : defaultDbPath();
};

const sigintLatch: Effect.Effect<Deferred.Deferred<void>, never, Scope.Scope> = Effect.gen(
  function* () {
    const latch = yield* Deferred.make<void>();
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const handler = () => {
          Deferred.doneUnsafe(latch, Effect.void);
        };
        process.on("SIGINT", handler);
        return handler;
      }),
      (handler) =>
        Effect.sync(() => {
          process.off("SIGINT", handler);
        }),
    );
    return latch;
  },
);

const prepareDatabaseFolder = (dbPath: string): Effect.Effect<void, RuntimeFailure> => {
  const folder = dirname(dbPath);
  return Effect.tryPromise({
    try: () => mkdir(folder, { recursive: true }),
    catch: (error) =>
      new RuntimeFailure({ message: `Cannot create ${folder}: ${messageOf(error)}` }),
  }).pipe(Effect.asVoid);
};

const runProgram = <A, E>(
  input: WithRuntimeInput<A, E>,
): Effect.Effect<A, E | RuntimeFailure, Scope.Scope> =>
  Effect.gen(function* () {
    yield* sweepStalePartials(input.config.downloadsFolder);
    const dbPath = resolveDbPath(input);
    if (dbEnabled(input.config)) yield* prepareDatabaseFolder(dbPath);
    const context = yield* Layer.build(servicesLayer({ config: input.config, dbPath })).pipe(
      Effect.mapError(
        (error) =>
          new RuntimeFailure({
            message: `Cannot start the streamrip services: ${messageOf(error)}`,
          }),
      ),
    );
    const latch = yield* sigintLatch;
    const fiber = yield* Effect.forkScoped(Effect.provide(input.program, context));
    return yield* Effect.raceFirst(
      Fiber.join(fiber),
      Effect.andThen(
        Deferred.await(latch),
        Effect.andThen(Fiber.interrupt(fiber), Effect.interrupt),
      ),
    );
  });

export const withRuntime = <A, E>(
  input: WithRuntimeInput<A, E>,
): Effect.Effect<A, E | RuntimeFailure, never> => Effect.scoped(runProgram(input));
