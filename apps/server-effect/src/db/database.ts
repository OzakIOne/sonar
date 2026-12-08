import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Context, Effect, Layer } from "effect";

export interface DatabaseOptions {
  readonly filename: string;
}

const connectionPragmas = [
  "PRAGMA foreign_keys = ON",
  "PRAGMA synchronous = NORMAL",
  "PRAGMA cache_size = -64000",
  "PRAGMA temp_store = MEMORY",
  "PRAGMA mmap_size = 268435456",
  "PRAGMA journal_size_limit = 67108864",
];

export const databaseLayer = (options: DatabaseOptions) =>
  SqliteClient.layer({
    filename: options.filename,
    busyTimeout: "5 seconds",
    prepareCacheSize: 1000,
  }).pipe(
    Layer.tap((context) =>
      Effect.forEach(
        connectionPragmas,
        (pragma) => Context.get(context, SqliteClient.SqliteClient).unsafe(pragma),
        { discard: true },
      ),
    ),
  );
