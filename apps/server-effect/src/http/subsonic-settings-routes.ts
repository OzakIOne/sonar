import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import {
  revokeSubsonicPassword,
  rotateSubsonicPassword,
  subsonicSettings,
} from "../subsonic/credentials.ts";
import { respond } from "./respond.ts";
import { requireUser, requireUserSession } from "./guards.ts";

const SETTINGS_PATH = "/api/v1/settings/subsonic";

const settingsActor = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  const session = yield* requireUserSession(request, config);
  return { user: session.user, sessionToken: session.token, secret: config.secret };
});

const getSettingsRoute = HttpRouter.add(
  "GET",
  SETTINGS_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      return yield* HttpServerResponse.json(yield* subsonicSettings(session.user));
    }),
  ),
);

const rotateRoute = HttpRouter.add(
  "PUT",
  SETTINGS_PATH,
  respond(
    Effect.gen(function* () {
      const actor = yield* settingsActor;
      const created = yield* rotateSubsonicPassword({
        user: actor.user,
        sessionToken: actor.sessionToken,
        secret: actor.secret,
      });
      return yield* HttpServerResponse.json(created).pipe(
        Effect.map(HttpServerResponse.setHeader("cache-control", "no-store")),
      );
    }),
  ),
);

const revokeRoute = HttpRouter.add(
  "DELETE",
  SETTINGS_PATH,
  respond(
    Effect.gen(function* () {
      const actor = yield* settingsActor;
      yield* revokeSubsonicPassword(actor.user.id);
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const subsonicSettingsRoutes = Layer.mergeAll(getSettingsRoute, rotateRoute, revokeRoute);
