import { Effect, Layer } from "effect";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { DownloadDb } from "./database.ts";
import { HttpClient } from "./http-client.ts";
import type { StreamripConfig } from "./types.ts";

const dbEnabled = (config: StreamripConfig): boolean =>
  config.database.downloadsEnabled || config.database.failedDownloadsEnabled;

export const servicesLayer = (input: {
  readonly config: StreamripConfig;
  readonly dbPath: string;
}) =>
  Layer.merge(
    dbEnabled(input.config)
      ? DownloadDb.Live(input.dbPath, {
          downloads: input.config.database.downloadsEnabled,
          failed: input.config.database.failedDownloadsEnabled,
        })
      : DownloadDb.Disabled,
    HttpClient.Live({
      requestsPerMinute: input.config.requestsPerMinute,
      verifySsl: input.config.verifySsl,
    }),
  );

export const runWithServices = async <A, E>(
  effect: Effect.Effect<A, E, DownloadDb | HttpClient>,
  input: { readonly config: StreamripConfig; readonly dbPath: string },
): Promise<A> => {
  if (dbEnabled(input.config)) {
    await mkdir(dirname(input.dbPath), { recursive: true });
  }
  return Effect.runPromise(Effect.provide(effect, servicesLayer(input)));
};
