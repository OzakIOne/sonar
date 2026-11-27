import { Layer } from "effect";
import { HttpRouter } from "effect/http";
import { serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { authRoutes } from "./auth-routes.ts";
import { libraryRoutes } from "./library-routes.ts";

export interface AppOptions {
  readonly filename: string;
  readonly secret?: string;
}

export const makeAppLayer = (options: AppOptions) =>
  Layer.merge(authRoutes, libraryRoutes).pipe(
    HttpRouter.provideRequest(
      Layer.merge(
        databaseLayer({ filename: options.filename }),
        serverConfigLayer(options.secret === undefined ? undefined : { secret: options.secret }),
      ),
    ),
  );

export const createWebHandler = (options: AppOptions) =>
  HttpRouter.toWebHandler(makeAppLayer(options), { disableLogger: true });
