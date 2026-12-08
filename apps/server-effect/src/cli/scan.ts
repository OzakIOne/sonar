import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { mkdirSync } from "node:fs";
import { serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { scanLibrary } from "../library/scan.ts";
import { resolveCliPaths } from "./paths.ts";

const { dataDirectory, dbPath: filename } = resolveCliPaths();
mkdirSync(dataDirectory, { recursive: true });

const program = Effect.gen(function* () {
  yield* runMigrations;
  const summary = yield* scanLibrary();
  process.stdout.write(
    `scanned=${summary.scanned} added=${summary.added} updated=${summary.updated} unchanged=${summary.unchanged} duplicates=${summary.duplicates} missing=${summary.missing} restored=${summary.restored} loudnessPending=${summary.loudnessPending} millis=${summary.timings.totalMillis}\n`,
  );
  if (summary.loudnessPending > 0) {
    process.stdout.write(
      "run `pnpm --filter @sonar/server-effect library:loudness` to measure loudness for pending tracks\n",
    );
  }
});

Effect.runPromise(
  program.pipe(
    Effect.provide(
      Layer.mergeAll(NodeFileSystem.layer, databaseLayer({ filename }), serverConfigLayer()),
    ),
  ),
).catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
