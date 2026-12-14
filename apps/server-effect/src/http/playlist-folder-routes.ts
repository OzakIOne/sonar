import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import * as folders from "../repositories/playlist-folders.ts";
import { requireCsrf, requireUser, sessionToken } from "./guards.ts";
import { limitParam, offsetParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const FolderName = Schema.Trim.check(Schema.isBetweenLength(1, 200));
const FolderPosition = Schema.Finite;

const CreateFolderRequest = Schema.Struct({
  name: FolderName,
  position: Schema.optional(FolderPosition),
});

const UpdateFolderRequest = Schema.Struct({
  name: Schema.optional(FolderName),
  position: Schema.optional(FolderPosition),
});

const folderIdPath = HttpRouter.schemaPathParams(Schema.Struct({ folderId: Schema.String }));

const readBody = <S extends Schema.Decoder<unknown, never>>(
  request: HttpServerRequest.HttpServerRequest,
  schema: S,
) =>
  Effect.gen(function* () {
    const payload = yield* request.json.pipe(
      Effect.mapError(() =>
        httpError({ status: 400, code: "invalid_body", detail: "Body must be valid JSON" }),
      ),
    );
    return yield* Schema.decodeUnknownEffect(schema)(payload, { onExcessProperty: "error" }).pipe(
      Effect.mapError(() =>
        httpError({ status: 422, code: "invalid_body", detail: "Invalid playlist folder" }),
      ),
    );
  });

const sessionUser = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  const session = yield* requireUser(request, config);
  return { request, userId: session.user.id };
});

const mutatingUser = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  const session = yield* requireUser(request, config);
  yield* requireCsrf({ request, config, token: sessionToken(request, config) ?? "" });
  return { request, userId: session.user.id };
});

const orNotFound = <Value>(found: Option.Option<Value>) =>
  Option.match(found, {
    onNone: () => Effect.fail(folders.playlistFolderNotFound()),
    onSome: Effect.succeed,
  });

const listFoldersRoute = HttpRouter.add(
  "GET",
  "/api/v1/playlist-folders",
  respond(
    Effect.gen(function* () {
      const { request, userId } = yield* sessionUser;
      const params = new URL(request.url, "http://localhost").searchParams;
      const page = yield* folders.listFolders({
        ownerId: userId,
        limit: yield* limitParam(params),
        offset: yield* offsetParam(params),
      });
      return yield* HttpServerResponse.json(page);
    }),
  ),
);

const createFolderRoute = HttpRouter.add(
  "POST",
  "/api/v1/playlist-folders",
  respond(
    Effect.gen(function* () {
      const { request, userId } = yield* mutatingUser;
      const body = yield* readBody(request, CreateFolderRequest);
      const created = yield* folders.createFolder({
        ownerId: userId,
        name: body.name,
        position: body.position,
      });
      return yield* HttpServerResponse.json(created, { status: 201 });
    }),
  ),
);

const getFolderRoute = HttpRouter.add(
  "GET",
  "/api/v1/playlist-folders/:folderId",
  respond(
    Effect.gen(function* () {
      const { userId } = yield* sessionUser;
      const folder = yield* folders
        .getFolder({ ownerId: userId, folderId: (yield* folderIdPath).folderId })
        .pipe(Effect.flatMap(orNotFound));
      return yield* HttpServerResponse.json(folder);
    }),
  ),
);

const updateFolderRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/playlist-folders/:folderId",
  respond(
    Effect.gen(function* () {
      const { request, userId } = yield* mutatingUser;
      const body = yield* readBody(request, UpdateFolderRequest);
      if (body.name === undefined && body.position === undefined) {
        return yield* Effect.fail(
          httpError({ status: 422, code: "invalid_body", detail: "Nothing to update" }),
        );
      }
      const folder = yield* folders
        .updateFolder({
          ownerId: userId,
          folderId: (yield* folderIdPath).folderId,
          name: body.name,
          position: body.position,
        })
        .pipe(Effect.flatMap(orNotFound));
      return yield* HttpServerResponse.json(folder);
    }),
  ),
);

const deleteFolderRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/playlist-folders/:folderId",
  respond(
    Effect.gen(function* () {
      const { userId } = yield* mutatingUser;
      const removed = yield* folders.deleteFolder({
        ownerId: userId,
        folderId: (yield* folderIdPath).folderId,
      });
      if (!removed) return yield* Effect.fail(folders.playlistFolderNotFound());
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const playlistFolderRoutes = Layer.mergeAll(
  listFoldersRoute,
  createFolderRoute,
  getFolderRoute,
  updateFolderRoute,
  deleteFolderRoute,
);
