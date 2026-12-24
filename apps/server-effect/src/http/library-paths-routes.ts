import { resolve } from "node:path";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import {
  effectiveLibraryPaths,
  folderAvailability,
  type LibraryPaths,
  updateLibraryPaths,
} from "../library/library-paths.ts";
import { requireOwnerFullRead, requireServerOperator } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { readJsonOrNull } from "./request.ts";
import { respond } from "./respond.ts";

const LibraryPathsRequest = Schema.Struct({
  inboxDir: Schema.optional(Schema.String),
  libraryDir: Schema.optional(Schema.String),
  folders: Schema.optional(Schema.Array(Schema.String)),
});

const describePaths = Effect.fn("LibraryPaths.describe")(function* (paths: LibraryPaths) {
  const config = yield* ServerConfig;
  const folders = yield* folderAvailability(paths.folders.map((folder) => resolve(folder)));
  return {
    inboxDir: resolve(paths.inboxDir),
    libraryDir: resolve(paths.libraryDir),
    folders,
    pinned: config.pinnedPaths,
  };
});

const getLibraryPathsRoute = HttpRouter.add(
  "GET",
  "/api/v1/library/paths",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerFullRead(request, config);
      const paths = yield* effectiveLibraryPaths();
      return yield* HttpServerResponse.json(yield* describePaths(paths));
    }),
  ),
);

const putLibraryPathsRoute = HttpRouter.add(
  "PUT",
  "/api/v1/library/paths",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireServerOperator(request, config);
      const body = yield* Schema.decodeUnknownEffect(LibraryPathsRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Invalid library paths" }),
        ),
      );
      const paths = yield* updateLibraryPaths(body).pipe(
        Effect.catchTag("LibraryPathError", (error) =>
          Effect.fail(
            httpError({
              status: error.code === "path_pinned" ? 409 : 422,
              code: error.code,
              detail: `${error.detail}: ${error.path}`,
            }),
          ),
        ),
      );
      return yield* HttpServerResponse.json(yield* describePaths(paths));
    }),
  ),
);

export const libraryPathsRoutes = Layer.merge(getLibraryPathsRoute, putLibraryPathsRoute);
