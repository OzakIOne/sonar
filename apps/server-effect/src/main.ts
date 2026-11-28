import { createServer } from "node:http";
import { NodeHttpServer, NodeHttpPlatform, NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { databaseLayer } from "./db/database.ts";
import { runMigrations } from "./db/migrate.ts";
import { recoverInterruptedJobs } from "./repositories/jobs.ts";
import { makeAppLayer } from "./http/app.ts";
import { loadPlugins } from "./plugins/loader.ts";

const dataDirectory = resolve(process.env["SONAR_DATA_DIR"] ?? "./data");
const filename = resolve(process.env["SONAR_DB_PATH"] ?? join(dataDirectory, "sonar.db"));
const port = Number(process.env["SONAR_PORT"] ?? 8080);
const host = process.env["SONAR_HOST"] ?? "127.0.0.1";
mkdirSync(dirname(filename), { recursive: true });

const pluginsDirectory = resolve(process.env["SONAR_PLUGINS_DIR"] ?? "./plugins");
const pluginHost = await loadPlugins({ directory: pluginsDirectory, dataDir: dataDirectory });

const ServerLive = HttpRouter.serve(makeAppLayer({ filename, plugins: pluginHost })).pipe(
  Layer.provide(NodeHttpServer.layer(() => createServer(), { port, host })),
  Layer.provide(Layer.merge(NodeHttpPlatform.layer, NodeFileSystem.layer)),
);

Effect.runPromise(
  Effect.provide(
    Effect.andThen(runMigrations, recoverInterruptedJobs),
    databaseLayer({ filename }),
  ),
)
  .then(() => {
    process.stdout.write(`sonar listening on http://${host}:${port}\n`);
    return Effect.runPromise(Layer.launch(ServerLive));
  })
  .catch((error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  });
