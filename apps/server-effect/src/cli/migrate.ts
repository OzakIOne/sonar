import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Effect } from "effect";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { resolveCliPaths } from "./paths.ts";
import { runCli } from "./run-cli.ts";

const { dbPath: filename } = resolveCliPaths();
mkdirSync(dirname(filename), { recursive: true });

const program = Effect.gen(function* () {
  const applied = yield* runMigrations;
  for (const [id, name] of applied) {
    process.stdout.write(`applied ${id}_${name}\n`);
  }
  if (applied.length === 0) process.stdout.write("database already up to date\n");
});

runCli(program.pipe(Effect.provide(databaseLayer({ filename }))));
