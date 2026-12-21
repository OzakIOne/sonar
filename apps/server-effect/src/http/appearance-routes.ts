import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { readTheme, writeTheme } from "../repositories/user-appearance.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { requireUser, requireUserSession } from "./guards.ts";
import { readJsonOrNull } from "./request.ts";

const APPEARANCE_PATH = "/api/v1/settings/appearance";

const ThemeId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9:._-]{0,127}$/));

const AppearanceUpdate = Schema.Struct({ theme: Schema.NullOr(ThemeId) });

const getAppearanceRoute = HttpRouter.add(
  "GET",
  APPEARANCE_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      return yield* HttpServerResponse.json({ theme: yield* readTheme(session.user.id) });
    }),
  ),
);

const updateAppearanceRoute = HttpRouter.add(
  "PUT",
  APPEARANCE_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUserSession(request, config);
      const body = yield* Schema.decodeUnknownEffect(AppearanceUpdate)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid appearance settings" }),
        ),
      );
      const theme = yield* writeTheme({ userId: session.user.id, theme: body.theme });
      return yield* HttpServerResponse.json({ theme });
    }),
  ),
);

export const appearanceRoutes = Layer.mergeAll(getAppearanceRoute, updateAppearanceRoute);
