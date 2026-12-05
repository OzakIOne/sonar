import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Context, Effect, Layer } from "effect";

export interface DatabaseOptions {
  readonly filename: string;
}

const connectionPragmas = ["PRAGMA foreign_keys = ON", "PRAGMA synchronous = NORMAL"];

export const databaseLayer = (options: DatabaseOptions) =>
  SqliteClient.layer({ filename: options.filename, busyTimeout: "5 seconds" }).pipe(
    Layer.tap((context) =>
      Effect.forEach(
        connectionPragmas,
        (pragma) => Context.get(context, SqliteClient.SqliteClient).unsafe(pragma),
        { discard: true },
      ),
    ),
  );
