import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import {
  revokeSubsonicPassword,
  rotateSubsonicPassword,
  subsonicSettings,
} from "../subsonic/credentials.ts";
import { requireFullRead, requireFullWrite } from "./access-guards.ts";
import { respond } from "./respond.ts";

const SETTINGS_PATH = "/api/v1/settings/subsonic";

const settingsActor = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  const session = yield* requireFullWrite(request, config);
  return {
    user: session.user,
    credential: session.credential,
    actor: session.actor,
    secret: config.secret,
  };
});

const getSettingsRoute = HttpRouter.add(
  "GET",
  SETTINGS_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireFullRead(request, config);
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
        credential: actor.credential,
        actor: actor.actor,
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
      yield* revokeSubsonicPassword({
        userId: actor.user.id,
        credential: actor.credential,
        actor: actor.actor,
      });
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const subsonicSettingsRoutes = Layer.mergeAll(getSettingsRoute, rotateRoute, revokeRoute);
