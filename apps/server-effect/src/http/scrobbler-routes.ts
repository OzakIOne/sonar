import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { PluginHost } from "../plugins/host.ts";
import { connectScrobbler, disconnectScrobbler, listScrobblers } from "../scrobble/connections.ts";
import { requireFullRead, requireFullWrite } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { readJsonOrNull } from "./request.ts";
import { respond } from "./respond.ts";

const Credential = Schema.String.check(Schema.isBetweenLength(1, 512));

const ConnectRequest = Schema.Struct({
  address: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 2048))),
  username: Schema.optionalKey(Credential),
  password: Schema.optionalKey(Credential),
  token: Schema.optionalKey(Credential),
});

const scrobblerPath = HttpRouter.schemaPathParams(
  Schema.Struct({ pluginId: Schema.String, scrobblerId: Schema.String }),
);

const listScrobblersRoute = HttpRouter.add(
  "GET",
  "/api/v1/settings/scrobblers",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireFullRead(request, config);
      const { scrobblers } = yield* PluginHost;
      const items = yield* listScrobblers({ userId: session.user.id, scrobblers });
      return yield* HttpServerResponse.json({ items });
    }),
  ),
);

const connectScrobblerRoute = HttpRouter.add(
  "PUT",
  "/api/v1/settings/scrobblers/:pluginId/:scrobblerId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireFullWrite(request, config);
      const path = yield* scrobblerPath;
      const body = yield* Schema.decodeUnknownEffect(ConnectRequest, {
        onExcessProperty: "error",
      })(yield* readJsonOrNull(request)).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid connection payload" }),
        ),
      );
      const { scrobblers } = yield* PluginHost;
      const view = yield* connectScrobbler({
        userId: session.user.id,
        isOwner: session.user.role === "owner",
        service: `${path.pluginId}/${path.scrobblerId}`,
        body,
        config,
        scrobblers,
      });
      return yield* HttpServerResponse.json(view);
    }),
  ),
);

const disconnectScrobblerRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/settings/scrobblers/:pluginId/:scrobblerId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireFullWrite(request, config);
      const path = yield* scrobblerPath;
      yield* disconnectScrobbler({
        userId: session.user.id,
        service: `${path.pluginId}/${path.scrobblerId}`,
      });
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const scrobblerRoutes = Layer.mergeAll(
  listScrobblersRoute,
  connectScrobblerRoute,
  disconnectScrobblerRoute,
);
