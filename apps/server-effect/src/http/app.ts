import { NodeFileSystem, NodeHttpClient, NodeHttpPlatform } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { LoginLimiter } from "../auth/login-limiter.ts";
import { ServerConfig, serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { authRoutes } from "./auth-routes.ts";
import { libraryRoutes } from "./library-routes.ts";
import { mediaRoutes } from "./media-routes.ts";
import { videoRoutes } from "./video-routes.ts";
import { tagRoutes } from "./tag-routes.ts";
import { queryRoutes } from "./query-routes.ts";
import { playlistFolderRoutes } from "./playlist-folder-routes.ts";
import { playlistRoutes } from "./playlist-routes.ts";
import { acquisitionRoutes } from "./acquisition-routes.ts";
import { followRoutes } from "./follow-routes.ts";
import { scrobbleRoutes } from "./scrobble-routes.ts";
import { importRoutes } from "./import-routes.ts";
import { pluginRoutes } from "./plugin-routes.ts";
import { emptyPluginHost, PluginHost, type PluginHostShape } from "../plugins/host.ts";
import { jobsRoutes } from "./jobs-routes.ts";
import { playbackRoutes } from "./playback-routes.ts";
import { shareRoutes } from "./share-routes.ts";
import { backgroundRuntimeLayer } from "../background/runtime.ts";
import { systemRoutes } from "./system-routes.ts";
import { mixRoutes } from "./mix-routes.ts";
import { socialRoutes } from "./social-routes.ts";
import { SocialRooms } from "../social/rooms.ts";
import { TasteBlends } from "../social/taste-blends.ts";
import { subsonicSettingsRoutes } from "./subsonic-settings-routes.ts";
import { subsonicRoutes } from "./subsonic-routes.ts";
import { SubsonicNowPlaying } from "../subsonic/now-playing.ts";
import { limitRequestBody } from "./body-limit.ts";
import { forwardedClientAddress } from "./trusted-proxies.ts";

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
    const resolveClient = forwardedClientAddress(config.trustedProxies);
    const enforceBodyLimit = limitRequestBody({
      maxBodyBytes: config.maxBodyBytes,
      serverVersion: config.version,
    });
    return (effect) => resolveClient(enforceBodyLimit(effect));
  }),
  { global: true },
);

export interface AppOptions {
  readonly filename: string;
  readonly secret?: string;
  readonly config?: Partial<import("../auth/server-config.ts").ServerConfigShape>;
  readonly plugins?: PluginHostShape;
}

export const makeAppLayer = (_options: AppOptions) =>
  Layer.merge(
    Layer.merge(
      Layer.merge(authRoutes, Layer.merge(libraryRoutes, followRoutes)),
      Layer.merge(
        Layer.merge(mediaRoutes, Layer.merge(videoRoutes, tagRoutes)),
        Layer.merge(
          Layer.merge(
            Layer.merge(queryRoutes, Layer.merge(playlistRoutes, playlistFolderRoutes)),
            acquisitionRoutes,
          ),
          Layer.merge(Layer.merge(scrobbleRoutes, importRoutes), pluginRoutes),
        ),
      ),
    ),
    Layer.merge(
      Layer.merge(
        Layer.merge(jobsRoutes, shareRoutes),
        Layer.merge(
          Layer.merge(playbackRoutes, Layer.merge(systemRoutes, mixRoutes)),
          socialRoutes,
        ),
      ),
      Layer.merge(
        Layer.merge(subsonicSettingsRoutes, subsonicRoutes),
        Layer.merge(requestPolicyLayer, corsLayer),
      ),
    ),
  );

export const appServicesLayer = (options: AppOptions) => {
  const database = databaseLayer({ filename: options.filename });
  return Layer.merge(
    Layer.merge(
      Layer.merge(
        database,
        Layer.merge(SocialRooms.layer, TasteBlends.layer).pipe(Layer.provide(database)),
      ),
      serverConfigLayer({
        ...options.config,
        databasePath: options.filename,
        ...(options.secret === undefined ? {} : { secret: options.secret }),
      }),
    ),
    Layer.merge(
      Layer.merge(
        Layer.merge(
          Layer.merge(NodeHttpPlatform.layer, NodeFileSystem.layer),
          NodeHttpClient.layerNodeHttp,
        ),
        Layer.merge(
          Layer.succeed(PluginHost, options.plugins ?? emptyPluginHost()),
          Layer.merge(LoginLimiter.layer, SubsonicNowPlaying.layer),
        ),
      ),
      backgroundRuntimeLayer({
        filename: options.filename,
        ...(options.secret === undefined ? {} : { secret: options.secret }),
        ...(options.config === undefined ? {} : { config: options.config }),
      }),
    ),
  );
};

export const withAppServices = (options: AppOptions) => {
  const services = appServicesLayer(options);
  return makeAppLayer(options).pipe(HttpRouter.provideRequest(services), Layer.provide(services));
};

export const createWebHandler = (options: AppOptions) =>
  HttpRouter.toWebHandler(withAppServices(options), { disableLogger: true });
