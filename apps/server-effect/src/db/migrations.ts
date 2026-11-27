import { readFileSync } from "node:fs";
import { SCHEMA_PATH } from "@sonar/contract";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { splitStatements } from "./split-statements.ts";

// The schema file is static: read once at module load so the migration effect only needs SqlClient.
const statements = splitStatements(readFileSync(SCHEMA_PATH, "utf8"));

const initialSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of statements) {
    yield* sql.unsafe(statement);
  }
});

export const migrations = { "1_initial_schema": initialSchema };
