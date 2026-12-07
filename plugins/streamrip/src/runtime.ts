import { Effect, Exit, Layer, Scope } from "effect";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { ClientRegistry } from "./clients.ts";
import { DownloadDb } from "./database.ts";
import { HttpClient } from "./http-client.ts";
import type { StreamripConfig } from "./types.ts";

const dbEnabled = (config: StreamripConfig): boolean =>
  config.database.downloadsEnabled || config.database.failedDownloadsEnabled;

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

export type ServiceRunner<R> = <A, E>(effect: Effect.Effect<A, E, R>) => Promise<A>;

export interface StreamripRuntime {
  readonly config: StreamripConfig;
  readonly run: ServiceRunner<DownloadDb | HttpClient | ClientRegistry>;
}

export interface HttpRuntime {
  readonly config: StreamripConfig;
  readonly run: ServiceRunner<HttpClient | ClientRegistry>;
}

const runScoped = async <R, A>(input: {
  readonly layer: Layer.Layer<R, unknown, never>;
  readonly body: (run: ServiceRunner<R>) => Promise<A>;
}): Promise<A> => {
  const scope = await Effect.runPromise(Scope.make());
  try {
    const context = await Effect.runPromise(Scope.provide(scope)(Layer.build(input.layer)));
    return await input.body(<X, E>(effect: Effect.Effect<X, E, R>) =>
      Effect.runPromise(Effect.provideContext(effect, context)),
    );
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.succeed(undefined)));
  }
};

export const runWithRuntime = async <A>(input: {
  readonly config: StreamripConfig;
  readonly dbPath: string;
  readonly body: (runtime: StreamripRuntime) => Promise<A>;
}): Promise<A> => {
  if (dbEnabled(input.config)) {
    await mkdir(dirname(input.dbPath), { recursive: true });
  }
  return runScoped({
    layer: servicesLayer({ config: input.config, dbPath: input.dbPath }),
    body: (run) => input.body({ config: input.config, run }),
  });
};

export const runWithHttp = async <A>(input: {
  readonly config: StreamripConfig;
  readonly body: (runtime: HttpRuntime) => Promise<A>;
}): Promise<A> =>
  runScoped({
    layer: httpLayer(input.config),
    body: (run) => input.body({ config: input.config, run }),
  });
