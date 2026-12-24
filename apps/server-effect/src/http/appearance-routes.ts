import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { readAppearance, writeAppearance } from "../repositories/user-appearance.ts";
import { requireFullRead, requireFullWrite } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { readJsonOrNull } from "./request.ts";

const APPEARANCE_PATH = "/api/v1/settings/appearance";

const ThemeId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9:._-]{0,127}$/));

const LocaleId = Schema.Literals(["fr", "en"]);

const AppearanceUpdate = Schema.Struct({
  theme: Schema.optionalKey(Schema.NullOr(ThemeId)),
  locale: Schema.optionalKey(Schema.NullOr(LocaleId)),
});

const getAppearanceRoute = HttpRouter.add(
  "GET",
  APPEARANCE_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireFullRead(request, config);
      return yield* HttpServerResponse.json(yield* readAppearance(session.user.id));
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
      const session = yield* requireFullWrite(request, config);
      const body = yield* Schema.decodeUnknownEffect(AppearanceUpdate)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid appearance settings" }),
        ),
      );
      const current = yield* readAppearance(session.user.id);
      const appearance = yield* writeAppearance({
        userId: session.user.id,
        appearance: {
          theme: body.theme === undefined ? current.theme : body.theme,
          locale: body.locale === undefined ? current.locale : body.locale,
        },
      });
      return yield* HttpServerResponse.json(appearance);
    }),
  ),
);

export const appearanceRoutes = Layer.mergeAll(getAppearanceRoute, updateAppearanceRoute);
