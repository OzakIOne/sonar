import { NodeFileSystem, NodeHttpPlatform } from "@effect/platform-node";
import { Layer } from "effect";
import { HttpRouter } from "effect/http";
import { serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { authRoutes } from "./auth-routes.ts";
import { libraryRoutes } from "./library-routes.ts";
import { mediaRoutes } from "./media-routes.ts";

export interface AppOptions {
  readonly filename: string;
  readonly secret?: string;
}

export const makeAppLayer = (options: AppOptions) =>
  Layer.merge(Layer.merge(authRoutes, libraryRoutes), mediaRoutes).pipe(
    HttpRouter.provideRequest(
      Layer.merge(
        Layer.merge(
          databaseLayer({ filename: options.filename }),
          serverConfigLayer(options.secret === undefined ? undefined : { secret: options.secret }),
        ),
        Layer.merge(NodeHttpPlatform.layer, NodeFileSystem.layer),
      ),
    ),
  );

export const createWebHandler = (options: AppOptions) =>
  HttpRouter.toWebHandler(makeAppLayer(options), { disableLogger: true });
