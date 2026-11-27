import * as SqliteMigrator from "@effect/sql-sqlite-node/SqliteMigrator";
import { migrations } from "./migrations.ts";

export const runMigrations = SqliteMigrator.run({
  loader: SqliteMigrator.fromRecord(migrations),
});
