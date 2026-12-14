import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { PluginHost } from "../plugins/host.ts";
import { ServerConfig } from "../auth/server-config.ts";
import { requireCsrf, requireUser, sessionToken } from "./guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const urlOf = (request: HttpServerRequest.HttpServerRequest): URL =>
  new URL(request.url, "http://localhost");

const readJson = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const parsed = yield* Effect.result(request.json);
    return parsed._tag === "Failure" ? null : parsed.success;
  });

const ActionRequest = Schema.Struct({
  input: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});

export const listPluginsRoute = HttpRouter.add(
  "GET",
  "/api/v1/plugins",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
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
      const session = yield* requireUser(request, config);
      const token = sessionToken(request, config) ?? "";
      yield* requireCsrf({ request, config, token });
      const parts = urlOf(request)
        .pathname.split("/")
        .filter((part) => part.length > 0);
      const pluginId = parts[3] ?? "";
      const action = parts[5] ?? "";
      const body = yield* Schema.decodeUnknownEffect(ActionRequest)(yield* readJson(request)).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid plugin action input" }),
        ),
      );
      const host = yield* PluginHost;
      const result = yield* host.run({
        pluginId,
        action,
        user: {
          id: session.user.id,
          username: session.user.username,
          role: session.user.role,
        },
        input: body.input ?? null,
      });
      return yield* HttpServerResponse.json({ ok: true, result });
    }),
  ),
);

export const pluginRoutes = Layer.mergeAll(listPluginsRoute, runPluginActionRoute);
