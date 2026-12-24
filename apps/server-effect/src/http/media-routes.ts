import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { peerUnavailable, relayPeerStream } from "../federation/relay.ts";
import { isPeerTrackPath } from "../library/paths.ts";
import {
  coverDimensions,
  ensureTranscode,
  originalContentType,
  type TranscodeFormat,
} from "../media/service.ts";
import { serveFile } from "../media/serve.ts";
import * as federationMedia from "../repositories/federation-media.ts";
import * as media from "../repositories/media.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { requireReader } from "./access-guards.ts";
import { fileSize, requestUrl } from "./request.ts";

const OptionIsNone = Option.isNone;
const OptionIsSome = Option.isSome;

const trackIdOf = (url: URL): string => {
  const parts = url.pathname.split("/");
  return parts[parts.length - 1] ?? "";
};

const bitrateParam = (params: URLSearchParams) =>
  Effect.gen(function* () {
    const raw = params.get("maxBitrate");
    if (raw === null) return 256;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value < 64 || value > 320) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_format", detail: "maxBitrate must be 64..320" }),
      );
    }
    return value;
  });

const timeOffsetParam = (params: URLSearchParams) =>
  Effect.gen(function* () {
    const raw = params.get("timeOffset");
    if (raw === null) return 0;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value)) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_format",
          detail: "timeOffset must be a whole number of seconds",
        }),
      );
    }
    return value;
  });

type RequestedEncoding =
  | { readonly format: "original"; readonly bitrate: 0; readonly offsetSeconds: 0 }
  | {
      readonly format: TranscodeFormat;
      readonly bitrate: number;
      readonly offsetSeconds: number;
    };

const requestedEncoding = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const params = requestUrl(request).searchParams;
    const format = params.get("format") ?? "original";
    if (format !== "original" && format !== "aac" && format !== "opus") {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_format",
          detail: "format must be original, aac or opus",
        }),
      );
    }
    const encoding: RequestedEncoding =
      format === "original"
        ? { format, bitrate: 0, offsetSeconds: 0 }
        : {
            format,
            bitrate: yield* bitrateParam(params),
            offsetSeconds: yield* timeOffsetParam(params),
          };
    return encoding;
  });

export const streamTrackMedia = (input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly config: ServerConfigShape;
  readonly track: media.TrackMediaRow;
}) =>
  Effect.gen(function* () {
    const { request, config, track } = input;
    const { format: requested, bitrate, offsetSeconds } = yield* requestedEncoding(request);
    if (requested === "original") {
      const rangeHeader = request.headers["range"];
      const ifNoneMatch = request.headers["if-none-match"];
      return yield* serveFile({
        method: request.method,
        path: track.path,
        size: yield* fileSize(track.path),
        etag: `"${track.content_hash ?? track.id}-original"`,
        contentType: originalContentType(track.format),
        rangeHeader,
        ifNoneMatch,
      });
    }

    const transcoded = yield* ensureTranscode({
      trackId: track.id,
      sourcePath: track.path,
      contentHash: track.content_hash ?? track.id,
      durationMs: track.duration_ms,
      format: requested,
      bitrate,
      offsetSeconds,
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
  });

const streamRoute = HttpRouter.add(
  "GET",
  "/api/v1/stream/:trackId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireReader(request, config);
      const track = yield* media.getTrackMedia(trackIdOf(requestUrl(request)));
      if (OptionIsNone(track)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
        );
      }
      const peer = yield* federationMedia.findTrackPeerSource(track.value.id);
      if (OptionIsSome(peer)) {
        const encoding = yield* requestedEncoding(request);
        return yield* relayPeerStream({
          method: request.method === "HEAD" ? "HEAD" : "GET",
          peerUrl: peer.value.url,
          remoteId: peer.value.remoteId,
          tokenEnc: peer.value.tokenEnc,
          secret: config.secret,
          rangeHeader: request.headers["range"],
          ifNoneMatch: request.headers["if-none-match"],
          format: encoding.format,
          maxBitrate: encoding.format === "original" ? undefined : String(encoding.bitrate),
          timeOffset: encoding.offsetSeconds,
        });
      }
      if (isPeerTrackPath(track.value.path)) return yield* Effect.fail(peerUnavailable());
      return yield* streamTrackMedia({ request, config, track: track.value });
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
      yield* requireReader(request, config);
      const url = requestUrl(request);
      const trackId = trackIdOf(url);
      const track = yield* media.getTrackMedia(trackId);
      if (OptionIsNone(track)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
        );
      }
      const t = track.value;
      const peer = yield* federationMedia.findTrackPeerSource(trackId);
      if (OptionIsSome(peer)) {
        return yield* relayPeerStream({
          method: request.method === "HEAD" ? "HEAD" : "GET",
          peerUrl: peer.value.url,
          remoteId: peer.value.remoteId,
          tokenEnc: peer.value.tokenEnc,
          secret: config.secret,
          rangeHeader: request.headers["range"],
          ifNoneMatch: request.headers["if-none-match"],
          format: undefined,
          maxBitrate: undefined,
          disposition: `attachment; filename="${t.id}.${t.format}"`,
        });
      }
      if (isPeerTrackPath(t.path)) return yield* Effect.fail(peerUnavailable());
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
      yield* requireReader(request, config);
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
