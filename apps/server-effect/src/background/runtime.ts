import { NodeFileSystem, NodeHttpClient } from "@effect/platform-node";
import { Context, Effect, FileSystem, Layer, ManagedRuntime } from "effect";
import type { HttpClient } from "effect/http/HttpClient";
import { SqlClient } from "effect/sql";
import { serverConfigLayer, ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";

export type WorkerServices =
  | SqlClient.SqlClient
  | ServerConfig
  | FileSystem.FileSystem
  | HttpClient;

export interface BackgroundRuntimeShape {
  readonly spawn: <A, E>(effect: Effect.Effect<A, E, WorkerServices>) => Effect.Effect<void>;
  readonly fork: <A, E>(effect: Effect.Effect<A, E, WorkerServices>) => void;
}

export class BackgroundRuntime extends Context.Service<BackgroundRuntime, BackgroundRuntimeShape>()(
  "sonar/BackgroundRuntime",
) {}

export interface BackgroundRuntimeOptions {
  readonly filename: string;
  readonly secret?: string;
  readonly config?: Partial<ServerConfigShape>;
}

export const backgroundRuntimeLayer = (options: BackgroundRuntimeOptions) =>
  Layer.effect(
    BackgroundRuntime,
    Effect.acquireRelease(
      Effect.sync(() =>
        ManagedRuntime.make(
          Layer.mergeAll(
            databaseLayer({ filename: options.filename }),
            serverConfigLayer({
              ...options.config,
              databasePath: options.filename,
              ...(options.secret === undefined ? {} : { secret: options.secret }),
            }),
            NodeFileSystem.layer,
            NodeHttpClient.layerNodeHttp,
          ),
        ),
      ),
      (runtime) => Effect.promise(() => runtime.dispose()),
    ).pipe(
      Effect.map((runtime) => {
        const fork = <A, E>(effect: Effect.Effect<A, E, WorkerServices>): void => {
          runtime.runFork(
            effect.pipe(
              Effect.asVoid,
              Effect.catchCause((cause) => Effect.logError("background.task_failed", cause)),
            ),
          );
        };
        return { fork, spawn: (effect) => Effect.sync(() => fork(effect)) };
      }),
    ),
  );
