import { NodeFileSystem, NodeHttpPlatform } from "@effect/platform-node";
import { Layer } from "effect";
import { HttpRouter } from "effect/http";
import { serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { authRoutes } from "./auth-routes.ts";
import { libraryRoutes } from "./library-routes.ts";
import { mediaRoutes } from "./media-routes.ts";
import { tagRoutes } from "./tag-routes.ts";
import { queryRoutes } from "./query-routes.ts";
import { playlistRoutes } from "./playlist-routes.ts";
import { acquisitionRoutes } from "./acquisition-routes.ts";
import { scrobbleRoutes } from "./scrobble-routes.ts";
import { importRoutes } from "./import-routes.ts";
import { pluginRoutes } from "./plugin-routes.ts";
import { emptyPluginHost, PluginHost, type PluginHostShape } from "../plugins/host.ts";
import { jobsRoutes } from "./jobs-routes.ts";
import { systemRoutes } from "./system-routes.ts";

export interface AppOptions {
  readonly filename: string;
  readonly secret?: string;
  readonly config?: Partial<import("../auth/server-config.ts").ServerConfigShape>;
  readonly plugins?: PluginHostShape;
}

export const makeAppLayer = (options: AppOptions) =>
  Layer.merge(
    Layer.merge(
      Layer.merge(authRoutes, libraryRoutes),
      Layer.merge(
        Layer.merge(mediaRoutes, tagRoutes),
        Layer.merge(
          Layer.merge(Layer.merge(queryRoutes, playlistRoutes), acquisitionRoutes),
          Layer.merge(Layer.merge(scrobbleRoutes, importRoutes), pluginRoutes),
        ),
      ),
    ),
    Layer.merge(jobsRoutes, systemRoutes),
  ).pipe(
    HttpRouter.provideRequest(
      Layer.merge(
        Layer.merge(
          databaseLayer({ filename: options.filename }),
          serverConfigLayer({
            ...options.config,
            databasePath: options.filename,
            ...(options.secret === undefined ? {} : { secret: options.secret }),
          }),
        ),
        Layer.merge(
          Layer.merge(NodeHttpPlatform.layer, NodeFileSystem.layer),
          Layer.succeed(PluginHost, options.plugins ?? emptyPluginHost()),
        ),
      ),
    ),
  );

export const createWebHandler = (options: AppOptions) =>
  HttpRouter.toWebHandler(makeAppLayer(options), { disableLogger: true });
