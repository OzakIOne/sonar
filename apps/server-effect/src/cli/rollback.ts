import { Effect } from "effect";
import { databaseLayer } from "../db/database.ts";
import { rollbackLatestMigration } from "../db/rollback.ts";
import { resolveCliPaths } from "./paths.ts";
import { runCli } from "./run-cli.ts";

const { dbPath: filename } = resolveCliPaths();

const program = Effect.gen(function* () {
  const migration = yield* rollbackLatestMigration();
  process.stdout.write(`rolled back ${migration}\n`);
});

runCli(program.pipe(Effect.provide(databaseLayer({ filename }))));
