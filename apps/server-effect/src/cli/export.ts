import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { databaseLayer } from "../db/database.ts";
import { exportLibrary } from "../library/export.ts";
import { serverConfigLayer } from "../auth/server-config.ts";

const dataDirectory = resolve(process.env["SONAR_DATA_DIR"] ?? "./data");
const filename = resolve(process.env["SONAR_DB_PATH"] ?? join(dataDirectory, "sonar.db"));
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const target = process.argv[2] ?? join(dataDirectory, "exports", `sonar-export-${timestamp}.json`);

const program = Effect.gen(function* () {
  const payload = yield* exportLibrary();
  mkdirSync(resolve(target, ".."), { recursive: true });
  writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`);
  process.stdout.write(
    `export ok: ${target} (${payload.tracks.length} tracks, ${payload.tags.length} tags, ${payload.assertions.length} assertions, ${payload.playlists.length} playlists)\n`,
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
