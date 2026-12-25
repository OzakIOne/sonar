import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  clearDiscogsSettings,
  clearLastfmSettings,
  clearLidarrSettings,
  clearListenbrainzSettings,
  clearLyricsSettings,
  clearSearchSettings,
  integrationsStatus,
  saveDiscogsSettings,
  saveLastfmSettings,
  saveLidarrSettings,
  saveListenbrainzSettings,
  saveLyricsSettings,
  saveSearchSettings,
} from "../auth/integration-settings.ts";
import { ServerConfig } from "../auth/server-config.ts";
import { ReleaseRefreshSignal } from "../releases/refresh.ts";
import { requireOwnerFullRead, withOwnerFullWritePolicy } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { readJsonOrNull } from "./request.ts";
import { respond } from "./respond.ts";

const boundedString = (maxLength: number) => Schema.String.check(Schema.isMaxLength(maxLength));
const nonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const LidarrSettingsRequest = Schema.Struct({
  url: boundedString(2048),
  apiKey: Schema.optional(boundedString(256)),
  rootFolder: Schema.optional(boundedString(4096)),
  qualityProfileId: Schema.optional(nonNegativeInt),
  metadataProfileId: Schema.optional(nonNegativeInt),
});

const LastfmSettingsRequest = Schema.Struct({
  apiKey: boundedString(256),
  sharedSecret: boundedString(256),
});

const DiscogsSettingsRequest = Schema.Struct({
  token: boundedString(256),
});

const SearchSettingsRequest = Schema.Struct({
  providers: Schema.Array(Schema.Literals(["deezer", "musicbrainz", "discogs"])),
  musicbrainzContact: Schema.optional(boundedString(256)),
});

const ListenbrainzSettingsRequest = Schema.Struct({
  apiUrl: boundedString(2048),
  labsUrl: boundedString(2048),
  recommendationsEnabled: Schema.Boolean,
});

const LyricsSettingsRequest = Schema.Struct({
  online: Schema.Boolean,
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
    return yield* withOwnerFullWritePolicy({ request, config, effect: effect(request) });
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
      yield* requireOwnerFullRead(request, yield* ServerConfig);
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

const putDiscogsRoute = HttpRouter.add(
  "PUT",
  "/api/v1/settings/integrations/discogs",
  respond(
    runOwnerMutation((request) =>
      Effect.gen(function* () {
        const body = yield* decodeBody({
          schema: DiscogsSettingsRequest,
          request,
          detail: "Invalid Discogs settings",
        });
        return yield* statusResponse(saveDiscogsSettings(body));
      }),
    ),
  ),
);

const deleteDiscogsRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/settings/integrations/discogs",
  respond(runOwnerMutation(() => statusResponse(clearDiscogsSettings()))),
);

const putSearchRoute = HttpRouter.add(
  "PUT",
  "/api/v1/settings/integrations/search",
  respond(
    runOwnerMutation((request) =>
      Effect.gen(function* () {
        const body = yield* decodeBody({
          schema: SearchSettingsRequest,
          request,
          detail: "Invalid search settings",
        });
        const response = yield* statusResponse(saveSearchSettings(body));
        yield* (yield* ReleaseRefreshSignal).request;
        return response;
      }),
    ),
  ),
);

const deleteSearchRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/settings/integrations/search",
  respond(
    runOwnerMutation(() =>
      Effect.gen(function* () {
        const response = yield* statusResponse(clearSearchSettings());
        yield* (yield* ReleaseRefreshSignal).request;
        return response;
      }),
    ),
  ),
);

const putListenbrainzRoute = HttpRouter.add(
  "PUT",
  "/api/v1/settings/integrations/listenbrainz",
  respond(
    runOwnerMutation((request) =>
      Effect.gen(function* () {
        const body = yield* decodeBody({
          schema: ListenbrainzSettingsRequest,
          request,
          detail: "Invalid ListenBrainz settings",
        });
        return yield* statusResponse(saveListenbrainzSettings(body));
      }),
    ),
  ),
);

const deleteListenbrainzRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/settings/integrations/listenbrainz",
  respond(runOwnerMutation(() => statusResponse(clearListenbrainzSettings()))),
);

const putLyricsRoute = HttpRouter.add(
  "PUT",
  "/api/v1/settings/integrations/lyrics",
  respond(
    runOwnerMutation((request) =>
      Effect.gen(function* () {
        const body = yield* decodeBody({
          schema: LyricsSettingsRequest,
          request,
          detail: "Invalid lyrics settings",
        });
        return yield* statusResponse(saveLyricsSettings(body));
      }),
    ),
  ),
);

const deleteLyricsRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/settings/integrations/lyrics",
  respond(runOwnerMutation(() => statusResponse(clearLyricsSettings()))),
);

export const integrationsRoutes = Layer.mergeAll(
  getIntegrationsRoute,
  putLidarrRoute,
  deleteLidarrRoute,
  putLastfmRoute,
  deleteLastfmRoute,
  putDiscogsRoute,
  deleteDiscogsRoute,
  putSearchRoute,
  deleteSearchRoute,
  putListenbrainzRoute,
  deleteListenbrainzRoute,
  putLyricsRoute,
  deleteLyricsRoute,
);
