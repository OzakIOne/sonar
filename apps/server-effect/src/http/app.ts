import { NodeFileSystem, NodeHttpClient, NodeHttpPlatform } from "@effect/platform-node";
import { Effect, Layer, Option, Result } from "effect";
import { HttpRouter, HttpServerRequest, type HttpServerResponse } from "effect/http";
import { LoginLimiter } from "../auth/login-limiter.ts";
import { ServerConfig, serverConfigLayer, type ServerConfigShape } from "../auth/server-config.ts";
import { reconcileServerKeyOnStartup } from "../auth/server-key.ts";
import { TokenLimiter } from "../auth/token-limiter.ts";
import { databaseLayer } from "../db/database.ts";
import { authRoutes } from "./auth-routes.ts";
import { libraryRoutes } from "./library-routes.ts";
import { discoverDiscogsRoute, remoteSearchRoute } from "./search-routes.ts";
import { RemoteSearch } from "../search/remote-search.ts";
import { mediaRoutes } from "./media-routes.ts";
import { videoRoutes } from "./video-routes.ts";
import { tagRoutes } from "./tag-routes.ts";
import { queryRoutes } from "./query-routes.ts";
import { playlistFolderRoutes } from "./playlist-folder-routes.ts";
import { playlistRoutes } from "./playlist-routes.ts";
import { acquisitionRoutes } from "./acquisition-routes.ts";
import { followRoutes } from "./follow-routes.ts";
import { scrobbleRoutes } from "./scrobble-routes.ts";
import { scrobblerRoutes } from "./scrobbler-routes.ts";
import { importRoutes } from "./import-routes.ts";
import { pluginRoutes } from "./plugin-routes.ts";
import { emptyPluginHost, PluginHost, type PluginHostShape } from "../plugins/host.ts";
import { jobsRoutes } from "./jobs-routes.ts";
import { libraryPathsRoutes } from "./library-paths-routes.ts";
import { playbackRoutes } from "./playback-routes.ts";
import { shareRoutes } from "./share-routes.ts";
import { backgroundRuntimeLayer } from "../background/runtime.ts";
import { systemRoutes } from "./system-routes.ts";
import { federationGrantRoutes } from "./federation-grant-routes.ts";
import { federationProviderRoutes } from "./federation-provider-routes.ts";
import { mixRoutes } from "./mix-routes.ts";
import { recommendationRoutes } from "./recommendation-routes.ts";
import { RecommendationEngine } from "../recommendation/service.ts";
import { MusicBrainzLimiter } from "../search/musicbrainz-limiter.ts";
import { socialRoutes } from "./social-routes.ts";
import { SocialRooms } from "../social/rooms.ts";
import { TasteBlends } from "../social/taste-blends.ts";
import { integrationsRoutes } from "./integrations-routes.ts";
import { subsonicSettingsRoutes } from "./subsonic-settings-routes.ts";
import { apiTokenRoutes } from "./api-token-routes.ts";
import { serverKeyRoutes } from "./server-key-routes.ts";
import { securityRoutes } from "./security-routes.ts";
import { annotationRoutes } from "./annotation-routes.ts";
import { appearanceRoutes } from "./appearance-routes.ts";
import { subsonicRoutes } from "./subsonic-routes.ts";
import { SubsonicNowPlaying } from "../subsonic/now-playing.ts";
import { limitRequestBody } from "./body-limit.ts";
import { bearerToken } from "./bearer-token.ts";
import { problemResponse, rateLimited } from "./problem.ts";
import { forwardedClientAddress } from "./trusted-proxies.ts";
import { federationRoutes } from "./federation-routes.ts";
import { federationPollingLayer } from "../federation/poll.ts";
import { releaseRefreshLayer, ReleaseRefreshSignal } from "../releases/refresh.ts";

const corsLayer = Layer.unwrap(
  Effect.map(ServerConfig, (config) =>
    config.allowedOrigins.length === 0
      ? Layer.empty
      : HttpRouter.cors({
          allowedOrigins: config.allowedOrigins,
          allowedMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
          allowedHeaders: ["Content-Type", "X-Sonar-CSRF", "Authorization"],
          credentials: true,
          maxAge: 86400,
        }),
  ),
);

const requestPolicyLayer = HttpRouter.middleware(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const tokenLimiter = yield* TokenLimiter;
    const resolveClient = forwardedClientAddress(config.trustedProxies);
    const enforceBodyLimit = limitRequestBody({
      maxBodyBytes: config.maxBodyBytes,
      serverVersion: config.version,
    });
    const enforceTokenLimit = <E, R>(
      effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    ): Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      E,
      R | HttpServerRequest.HttpServerRequest
    > =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (bearerToken(request) === undefined) return yield* effect;
        const allowed = yield* Effect.result(
          tokenLimiter.assertAllowed({ address: Option.getOrNull(request.remoteAddress) }),
        );
        if (Result.isFailure(allowed)) {
          return problemResponse(
            rateLimited({
              detail: "Too many wrong API tokens from this address",
              retryAfterSeconds: allowed.failure.retryAfterSeconds,
            }),
          );
        }
        return yield* effect;
      });
    return (effect) => resolveClient(enforceTokenLimit(enforceBodyLimit(effect)));
  }),
  { global: true },
);

export interface AppOptions {
  readonly filename: string;
  readonly secret?: string;
  readonly config?: Partial<ServerConfigShape>;
  readonly plugins?: PluginHostShape;
  readonly backgroundPolling?: boolean;
}

const appLayer = (polling: boolean) =>
  Layer.mergeAll(
    authRoutes,
    libraryRoutes,
    annotationRoutes,
    remoteSearchRoute,
    discoverDiscogsRoute,
    followRoutes,
    mediaRoutes,
    videoRoutes,
    tagRoutes,
    queryRoutes,
    playlistRoutes,
    playlistFolderRoutes,
    acquisitionRoutes,
    scrobbleRoutes,
    scrobblerRoutes,
    importRoutes,
    pluginRoutes,
    jobsRoutes,
    libraryPathsRoutes,
    shareRoutes,
    playbackRoutes,
    systemRoutes,
    mixRoutes,
    recommendationRoutes,
    socialRoutes,
    subsonicSettingsRoutes,
    integrationsRoutes,
    apiTokenRoutes,
    serverKeyRoutes,
    securityRoutes,
    appearanceRoutes,
    subsonicRoutes,
    federationGrantRoutes,
    federationProviderRoutes,
    federationRoutes,
    requestPolicyLayer,
    corsLayer,
    polling ? Layer.merge(federationPollingLayer, releaseRefreshLayer) : Layer.empty,
  );

export const appServicesLayer = (options: AppOptions) => {
  const database = databaseLayer({ filename: options.filename });
  const secretOption = options.secret === undefined ? {} : { secret: options.secret };
  const config = serverConfigLayer({
    ...options.config,
    databasePath: options.filename,
    ...secretOption,
  });
  const musicbrainz = MusicBrainzLimiter.layer.pipe(Layer.provide(config));
  const serverKeyReconcile = Layer.effectDiscard(reconcileServerKeyOnStartup()).pipe(
    Layer.provide(Layer.merge(database, config)),
  );
  return Layer.mergeAll(
    database,
    Layer.merge(SocialRooms.layer, TasteBlends.layer).pipe(Layer.provide(database)),
    config,
    musicbrainz,
    ReleaseRefreshSignal.layer,
    RecommendationEngine.layer.pipe(Layer.provide(Layer.merge(config, musicbrainz))),
    RemoteSearch.layer.pipe(Layer.provide(Layer.merge(config, musicbrainz))),
    NodeHttpPlatform.layer,
    NodeFileSystem.layer,
    NodeHttpClient.layerNodeHttp,
    Layer.succeed(PluginHost, options.plugins ?? emptyPluginHost()),
    LoginLimiter.layer,
    TokenLimiter.layer,
    serverKeyReconcile,
    SubsonicNowPlaying.layer,
    backgroundRuntimeLayer({
      filename: options.filename,
      ...secretOption,
      ...(options.config === undefined ? {} : { config: options.config }),
    }).pipe(Layer.provide(database)),
  );
};

export const withAppServices = (options: AppOptions) => {
  const services = appServicesLayer(options);
  return appLayer(options.backgroundPolling === true).pipe(
    HttpRouter.provideRequest(services),
    Layer.provide(services),
  );
};

export const createWebHandler = (options: AppOptions) =>
  HttpRouter.toWebHandler(withAppServices(options), { disableLogger: true });
