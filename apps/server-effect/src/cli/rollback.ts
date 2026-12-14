import { Effect } from "effect";
import { databaseLayer } from "../db/database.ts";
import { rollbackLatestMigration } from "../db/rollback.ts";
import { resolveCliPaths } from "./paths.ts";

const { dbPath: filename } = resolveCliPaths();

const program = Effect.gen(function* () {
  const migration = yield* rollbackLatestMigration();
  process.stdout.write(`rolled back ${migration}\n`);
});

Effect.runPromise(program.pipe(Effect.provide(databaseLayer({ filename })))).catch(
  (error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  },
);
