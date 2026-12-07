import { Effect, Layer } from "effect";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { DownloadDb } from "./database.ts";
import { HttpClient } from "./http-client.ts";
import type { StreamripConfig } from "./types.ts";

export const servicesLayer = (input: {
  readonly config: StreamripConfig;
  readonly dbPath: string;
}) =>
  Layer.merge(
    input.config.database.downloadsEnabled ? DownloadDb.Live(input.dbPath) : DownloadDb.Disabled,
    HttpClient.Live({
      requestsPerMinute: input.config.requestsPerMinute,
      verifySsl: input.config.verifySsl,
    }),
  );

export const runWithServices = async <A, E>(
  effect: Effect.Effect<A, E, DownloadDb | HttpClient>,
  input: { readonly config: StreamripConfig; readonly dbPath: string },
): Promise<A> => {
  if (input.config.database.downloadsEnabled) {
    await mkdir(dirname(input.dbPath), { recursive: true });
  }
  return Effect.runPromise(Effect.provide(effect, servicesLayer(input)));
};
