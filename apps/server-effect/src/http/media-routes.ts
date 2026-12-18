import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { coverDimensions, ensureTranscode, originalContentType } from "../media/service.ts";
import { serveFile } from "../media/serve.ts";
import * as media from "../repositories/media.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { requireUser } from "./guards.ts";
import { fileSize, requestUrl } from "./request.ts";

const OptionIsNone = Option.isNone;

const trackIdOf = (url: URL): string => {
  const parts = url.pathname.split("/");
  return parts[parts.length - 1] ?? "";
};

const bitrateParam = (params: URLSearchParams) =>
  Effect.gen(function* () {
    const raw = params.get("maxBitrate");
    if (raw === null) return 256;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 64 || value > 320) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_format", detail: "maxBitrate must be 64..320" }),
      );
    }
    return value;
  });

const streamRoute = HttpRouter.add(
  "GET",
  "/api/v1/stream/:trackId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const url = requestUrl(request);
      const params = url.searchParams;
      const track = yield* media.getTrackMedia(trackIdOf(url));
      if (OptionIsNone(track)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
        );
      }
      const t = track.value;
      const requested = params.get("format") ?? "original";
      if (requested !== "original" && requested !== "aac" && requested !== "opus") {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_format",
            detail: "format must be original, aac or opus",
          }),
        );
      }

      if (requested === "original") {
        const rangeHeader = request.headers["range"];
        const ifNoneMatch = request.headers["if-none-match"];
        return yield* serveFile({
          method: request.method,
          path: t.path,
          size: yield* fileSize(t.path),
          etag: `"${t.content_hash ?? t.id}-original"`,
          contentType: originalContentType(t.format),
          rangeHeader,
          ifNoneMatch,
        });
      }

      const bitrate = yield* bitrateParam(params);
      const transcoded = yield* ensureTranscode({
        trackId: t.id,
        sourcePath: t.path,
        contentHash: t.content_hash ?? t.id,
        format: requested,
        bitrate,
        cacheDir: config.cacheDir,
        maxBytes: config.transcodeCacheBytes,
        ffmpegPath: config.ffmpegPath,
      });
      return yield* serveFile({
        method: request.method,
        path: transcoded.path,
        size: transcoded.size,
        etag: transcoded.etag,
        contentType: transcoded.contentType,
        rangeHeader: request.headers["range"],
        ifNoneMatch: request.headers["if-none-match"],
      });
    }),
  ),
);

const downloadRoute = HttpRouter.add(
  "GET",
  "/api/v1/download/:trackId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const url = requestUrl(request);
      const track = yield* media.getTrackMedia(trackIdOf(url));
      if (OptionIsNone(track)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
        );
      }
      const t = track.value;
      return yield* serveFile({
        method: request.method,
        path: t.path,
        size: yield* fileSize(t.path),
        etag: `"${t.content_hash ?? t.id}-original"`,
        contentType: originalContentType(t.format),
        rangeHeader: request.headers["range"],
        ifNoneMatch: request.headers["if-none-match"],
        disposition: `attachment; filename="${t.id}.${t.format}"`,
      });
    }),
  ),
);

const coverRoute = HttpRouter.add(
  "GET",
  "/api/v1/cover/:kind/:coverId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const parts = requestUrl(request).pathname.split("/");
      const kind = parts[parts.length - 2] ?? "";
      const coverId = parts[parts.length - 1] ?? "";
      if (kind !== "album") {
        return yield* Effect.fail(
          httpError({
            status: 404,
            code: "cover_not_found",
            detail: "Only album covers are available",
          }),
        );
      }
      const blob = yield* media.findBlob(coverId);
      if (OptionIsNone(blob)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "cover_not_found", detail: "Unknown cover" }),
        );
      }
      const value = blob.value;
      if ((request.headers["accept"] ?? "").includes("application/json")) {
        const dimensions = yield* Effect.tryPromise({
          try: () => coverDimensions(value.path, config.ffprobePath),
          catch: () =>
            httpError({
              status: 500,
              code: "internal_error",
              detail: "Cannot read cover dimensions",
            }),
        });
        return yield* HttpServerResponse.json({
          id: value.id,
          kind: "album",
          mimeType: value.mime,
          width: dimensions.width,
          height: dimensions.height,
          sizeBytes: value.size_bytes,
          etag: `"${value.sha256}"`,
        });
      }
      return yield* serveFile({
        method: request.method,
        path: value.path,
        size: value.size_bytes,
        etag: `"${value.sha256}"`,
        contentType: value.mime,
        rangeHeader: request.headers["range"],
        ifNoneMatch: request.headers["if-none-match"],
      });
    }),
  ),
);

export const mediaRoutes = Layer.merge(streamRoute, Layer.merge(downloadRoute, coverRoute));
