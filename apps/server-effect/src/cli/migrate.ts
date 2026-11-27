import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Effect } from "effect";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";

const dataDirectory = resolve(process.env.SONAR_DATA_DIR ?? "./data");
const filename = resolve(process.env.SONAR_DB_PATH ?? join(dataDirectory, "sonar.db"));
mkdirSync(dirname(filename), { recursive: true });

const program = Effect.gen(function* () {
  const applied = yield* runMigrations;
  for (const [id, name] of applied) {
    process.stdout.write(`applied ${id}_${name}\n`);
  }
  if (applied.length === 0) process.stdout.write("database already up to date\n");
});

Effect.runPromise(program.pipe(Effect.provide(databaseLayer({ filename })))).catch(
  (error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  },
);
