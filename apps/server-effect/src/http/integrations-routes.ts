import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { lidarrStatus } from "../acquisition/lidarr.ts";
import { ServerConfig } from "../auth/server-config.ts";
import { requireOwner } from "./guards.ts";
import { respond } from "./respond.ts";

const configuredValue = (value: string | undefined): boolean =>
  value !== undefined && value.length > 0;

export const integrationsRoutes = HttpRouter.add(
  "GET",
  "/api/v1/settings/integrations",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwner(request, config);
      return yield* HttpServerResponse.json({
        lidarr: yield* lidarrStatus(config),
        lastfm: {
          configured:
            configuredValue(config.lastfmApiKey) && configuredValue(config.lastfmSharedSecret),
        },
      }).pipe(Effect.map(HttpServerResponse.setHeader("cache-control", "no-store")));
    }),
  ),
);
