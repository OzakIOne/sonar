import { resolve } from "node:path";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { BackgroundRuntime } from "../background/runtime.ts";
import { scanAfterRunningScan } from "../background/scan-jobs.ts";
import { effectiveLibraryPaths } from "../library/library-paths.ts";
import { PluginHost } from "../plugins/host.ts";
import { ServerConfig } from "../auth/server-config.ts";
import { requireFullRead, requireFullWrite } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { pathSegments, readJsonOrNull, requestUrl } from "./request.ts";

const ActionRequest = Schema.Struct({
  input: Schema.optional(Schema.JsonObject),
});

export const listPluginsRoute = HttpRouter.add(
  "GET",
  "/api/v1/plugins",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireFullRead(request, config);
      const host = yield* PluginHost;
      const items = host.list();
      return yield* HttpServerResponse.json({
        items,
        total: items.length,
        limit: Math.max(items.length, 1),
        offset: 0,
      });
    }),
  ),
);

export const runPluginActionRoute = HttpRouter.add(
  "POST",
  "/api/v1/plugins/:pluginId/actions/:action",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireFullWrite(request, config);
      const parts = pathSegments(requestUrl(request));
      const pluginId = parts[3] ?? "";
      const action = parts[5] ?? "";
      const body = yield* Schema.decodeUnknownEffect(ActionRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid plugin action input" }),
        ),
      );
      const host = yield* PluginHost;
      const background = yield* BackgroundRuntime;
      const result = yield* host.run({
        pluginId,
        action,
        user: {
          id: session.user.id,
          username: session.user.username,
          role: session.user.role,
        },
        input: body.input ?? null,
        requestLibraryScan: async () => background.fork(scanAfterRunningScan),
        inboxDir: resolve((yield* effectiveLibraryPaths()).inboxDir),
      });
      return yield* HttpServerResponse.json({ ok: true, result });
    }),
  ),
);

export const pluginRoutes = Layer.mergeAll(listPluginsRoute, runPluginActionRoute);
