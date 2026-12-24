import { createServer } from "node:http";
import { NodeHttpPlatform, NodeHttpServer } from "@effect/platform-node";
import { ServiceMap } from "@slayers/effect-debug";
import { Effect, Layer } from "effect";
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
import { observabilityLayer } from "./observability/telemetry.ts";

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
    backgroundPolling: true,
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

const RuntimeLive = ServerLive.pipe(
  Layer.provide(
    observabilityLayer({
      otlpEndpoint: config.otlpEndpoint,
      logFormat: config.logFormat,
      debug: config.debug,
      serviceVersion: config.version,
    }),
  ),
);

const launchServer = config.debug
  ? ServiceMap.observe(Layer.launch(RuntimeLive))
  : Layer.launch(RuntimeLive);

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
    Effect.andThen(launchServer),
  ),
);
