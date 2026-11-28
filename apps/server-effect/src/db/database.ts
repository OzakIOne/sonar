import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Context, Layer } from "effect";

export interface DatabaseOptions {
  readonly filename: string;
}

export const databaseLayer = (options: DatabaseOptions) =>
  SqliteClient.layer({ filename: options.filename }).pipe(
    Layer.tap((context) =>
      Context.get(context, SqliteClient.SqliteClient).unsafe(
        "PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL",
      ),
    ),
  );
