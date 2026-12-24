import { createServer } from "node:http";
import { NodeHttpPlatform, NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer, Logger } from "effect";
import { HttpRouter } from "effect/http";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { loadServerConfig } from "./auth/server-config.ts";
import { databaseLayer } from "./db/database.ts";
import { runMigrations } from "./db/migrate.ts";
import { runCli } from "./cli/run-cli.ts";
import { recoverInterruptedJobs } from "./repositories/jobs.ts";
import { withAppServices } from "./http/app.ts";
import { subsonicRedactionLayer } from "./http/subsonic-routes.ts";
import { loadPlugins } from "./plugins/loader.ts";
import { telemetryLayer } from "./observability/telemetry.ts";

const config = await Effect.runPromise(loadServerConfig());
mkdirSync(dirname(resolve(config.databasePath)), { recursive: true });

const pluginHost = await loadPlugins({
  directory: resolve(config.pluginsDir),
  dataDir: resolve(config.dataDir),
});

const ServerLive = HttpRouter.serve(
  withAppServices({
    filename: resolve(config.databasePath),
    config,
    plugins: pluginHost,
    federationPolling: true,
  }),
).pipe(
  Layer.provide(
    NodeHttpServer.layer(() => createServer(), {
      port: config.port,
      host: config.host,
    }),
  ),
  Layer.provide(NodeHttpPlatform.layer),
  Layer.provide(HttpRouter.disableLogger),
  Layer.provide(subsonicRedactionLayer),
);

const loggerLayer =
  config.logFormat === "json"
    ? Logger.layer([Logger.consoleJson])
    : Logger.layer([Logger.consolePretty({ colors: false })]);

const RuntimeLive = ServerLive.pipe(
  Layer.provide(loggerLayer),
  Layer.provide(telemetryLayer(config.otlpEndpoint)),
);

runCli(
  Effect.provide(
    Effect.andThen(runMigrations, recoverInterruptedJobs),
    databaseLayer({ filename: resolve(config.databasePath) }),
  ).pipe(
    Effect.andThen(
      Effect.sync(() => {
        process.stdout.write(`sonar listening on http://${config.host}:${config.port}\n`);
      }),
    ),
    Effect.andThen(Layer.launch(RuntimeLive)),
  ),
);
