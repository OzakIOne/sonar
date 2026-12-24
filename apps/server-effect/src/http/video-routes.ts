import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { originalVideoContentType } from "../media/service.ts";
import { serveFile } from "../media/serve.ts";
import * as videos from "../repositories/videos.ts";
import { httpError } from "./problem.ts";
import { limitParam, offsetParam, textParam } from "./params.ts";
import { respond } from "./respond.ts";
import { requireReader } from "./access-guards.ts";
import { fileSize, requestUrl } from "./request.ts";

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
      yield* requireReader(request, config);
      const params = requestUrl(request).searchParams;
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
      yield* requireReader(request, config);
      const media = yield* videos.getVideoMedia(videoIdOf(requestUrl(request)));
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
