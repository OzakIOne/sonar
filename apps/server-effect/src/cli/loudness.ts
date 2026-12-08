import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { mkdirSync } from "node:fs";
import { serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { backfillLoudness } from "../library/loudness-backfill.ts";
import { resolveCliPaths } from "./paths.ts";

const { dataDirectory, dbPath: filename } = resolveCliPaths();
mkdirSync(dataDirectory, { recursive: true });

const program = Effect.gen(function* () {
  yield* runMigrations;
  const summary = yield* backfillLoudness();
  process.stdout.write(
    `measured=${summary.measured} unavailable=${summary.unavailable} pending=${summary.pending} millis=${summary.totalMillis}\n`,
  );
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
