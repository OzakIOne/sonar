import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  clearLastfmSettings,
  clearLidarrSettings,
  integrationsStatus,
  saveLastfmSettings,
  saveLidarrSettings,
} from "../auth/integration-settings.ts";
import { ServerConfig } from "../auth/server-config.ts";
import { requireOwner, withOwnerMutationPolicy } from "./guards.ts";
import { httpError } from "./problem.ts";
import { readJsonOrNull } from "./request.ts";
import { respond } from "./respond.ts";

const boundedString = (maxLength: number) => Schema.String.check(Schema.isMaxLength(maxLength));

const LidarrSettingsRequest = Schema.Struct({
  url: boundedString(2048),
  apiKey: Schema.optional(boundedString(256)),
  rootFolder: Schema.optional(boundedString(4096)),
});

const LastfmSettingsRequest = Schema.Struct({
  apiKey: boundedString(256),
  sharedSecret: boundedString(256),
});

const statusResponse = <A, E, R>(status: Effect.Effect<A, E, R>) =>
  status.pipe(
    Effect.flatMap(HttpServerResponse.json),
    Effect.map(HttpServerResponse.setHeader("cache-control", "no-store")),
  );

const runOwnerMutation = <A, E, R>(
  effect: (request: HttpServerRequest.HttpServerRequest) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const config = yield* ServerConfig;
    return yield* withOwnerMutationPolicy({ request, config, effect: effect(request) });
  });

const decodeBody = <S extends Schema.Decoder<unknown, never>>(input: {
  readonly schema: S;
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly detail: string;
}) =>
  Effect.gen(function* () {
    return yield* Schema.decodeUnknownEffect(input.schema, { onExcessProperty: "error" })(
      yield* readJsonOrNull(input.request),
    ).pipe(
      Effect.mapError(() => httpError({ status: 400, code: "invalid_body", detail: input.detail })),
    );
  });

const getIntegrationsRoute = HttpRouter.add(
  "GET",
  "/api/v1/settings/integrations",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      yield* requireOwner(request, yield* ServerConfig);
      return yield* statusResponse(integrationsStatus());
    }),
  ),
);

const putLidarrRoute = HttpRouter.add(
  "PUT",
  "/api/v1/settings/integrations/lidarr",
  respond(
    runOwnerMutation((request) =>
      Effect.gen(function* () {
        const body = yield* decodeBody({
          schema: LidarrSettingsRequest,
          request,
          detail: "Invalid Lidarr settings",
        });
        return yield* statusResponse(saveLidarrSettings(body));
      }),
    ),
  ),
);

const deleteLidarrRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/settings/integrations/lidarr",
  respond(runOwnerMutation(() => statusResponse(clearLidarrSettings()))),
);

const putLastfmRoute = HttpRouter.add(
  "PUT",
  "/api/v1/settings/integrations/lastfm",
  respond(
    runOwnerMutation((request) =>
      Effect.gen(function* () {
        const body = yield* decodeBody({
          schema: LastfmSettingsRequest,
          request,
          detail: "Invalid Last.fm settings",
        });
        return yield* statusResponse(saveLastfmSettings(body));
      }),
    ),
  ),
);

const deleteLastfmRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/settings/integrations/lastfm",
  respond(runOwnerMutation(() => statusResponse(clearLastfmSettings()))),
);

export const integrationsRoutes = Layer.mergeAll(
  getIntegrationsRoute,
  putLidarrRoute,
  deleteLidarrRoute,
  putLastfmRoute,
  deleteLastfmRoute,
);
