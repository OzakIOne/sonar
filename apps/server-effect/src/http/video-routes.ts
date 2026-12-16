import { Effect, FileSystem, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { requireSession } from "../auth/service.ts";
import { originalVideoContentType } from "../media/service.ts";
import { serveFile } from "../media/serve.ts";
import * as videos from "../repositories/videos.ts";
import { httpError } from "./problem.ts";
import { limitParam, offsetParam, textParam } from "./params.ts";
import { respond } from "./respond.ts";

const fileSize = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(path);
    return Number(info.size);
  });

const urlOf = (request: HttpServerRequest.HttpServerRequest): URL =>
  new URL(request.url, "http://localhost");

const requireUser = (request: HttpServerRequest.HttpServerRequest, config: ServerConfigShape) =>
  Effect.gen(function* () {
    const token = request.cookies[config.sessionCookie];
    if (token === undefined) {
      return yield* Effect.fail(
        httpError({ status: 401, code: "unauthenticated", detail: "Session cookie required" }),
      );
    }
    return yield* requireSession(token);
  });

const videoIdOf = (url: URL): string => {
  const parts = url.pathname.split("/");
  return parts[parts.length - 2] ?? "";
};

const listVideosRoute = HttpRouter.add(
  "GET",
  "/api/v1/videos",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const params = urlOf(request).searchParams;
      const q = textParam(params, "q");
      const limit = yield* limitParam(params);
      const offset = yield* offsetParam(params);
      const result = yield* videos.listVideos({ q, limit, offset });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

const streamVideoRoute = HttpRouter.add(
  "GET",
  "/api/v1/videos/:videoId/stream",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const media = yield* videos.getVideoMedia(videoIdOf(urlOf(request)));
      if (Option.isNone(media)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "video_not_found", detail: "Unknown video" }),
        );
      }
      const value = media.value;
      return yield* serveFile({
        method: request.method,
        path: value.path,
        size: yield* fileSize(value.path),
        etag: `"${value.content_hash ?? value.id}-video"`,
        contentType: originalVideoContentType(value.format),
        rangeHeader: request.headers["range"],
        ifNoneMatch: request.headers["if-none-match"],
      });
    }),
  ),
);

export const videoRoutes = Layer.merge(listVideosRoute, streamVideoRoute);
