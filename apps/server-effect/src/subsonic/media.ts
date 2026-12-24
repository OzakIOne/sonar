import { Effect, FileSystem, Option } from "effect";
import { type HttpServerRequest, HttpServerResponse } from "effect/http";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { peerUnavailable, relayPeerStream } from "../federation/relay.ts";
import { withStoredIntegrations } from "../auth/integration-settings.ts";
import { getTrackLyrics } from "../library/lyrics.ts";
import { isPeerTrackPath } from "../library/paths.ts";
import { serveFile } from "../media/serve.ts";
import {
  ensureResizedCover,
  ensureTranscode,
  originalContentType,
  type TranscodeFormat,
} from "../media/service.ts";
import * as repository from "../repositories/subsonic.ts";
import type { UserRow } from "../repositories/users.ts";
import {
  integerParam,
  notFound,
  offsetParam,
  requiredParam,
  type SubsonicParams,
} from "./model.ts";

interface MediaContext {
  readonly params: SubsonicParams;
  readonly user: UserRow;
  readonly config: ServerConfigShape;
  readonly request: HttpServerRequest.HttpServerRequest;
}

type StreamPlan =
  | { readonly kind: "original" }
  | { readonly kind: "transcode"; readonly format: TranscodeFormat; readonly bitrate: number };

const DEFAULT_TRANSCODE_KBPS = 256;
const COVER_SIZES = [64, 128, 256, 512, 1024];
const MAX_COVER_SIZE = 1024;
const OPUS_FORMATS = new Set(["opus", "ogg"]);

const planStream = (input: {
  readonly format: string | undefined;
  readonly maxBitRate: number;
  readonly sourceKbps: number | null;
}): StreamPlan => {
  const limited = input.maxBitRate > 0;
  const bitrate = Math.min(320, Math.max(64, limited ? input.maxBitRate : DEFAULT_TRANSCODE_KBPS));
  if (input.format === "raw") return { kind: "original" };
  if (input.format !== undefined && OPUS_FORMATS.has(input.format)) {
    return { kind: "transcode", format: "opus", bitrate };
  }
  if (input.format !== undefined) return { kind: "transcode", format: "aac", bitrate };
  if (limited && input.sourceKbps !== null && input.maxBitRate < input.sourceKbps) {
    return { kind: "transcode", format: "aac", bitrate };
  }
  return { kind: "original" };
};

const requireSource = (params: SubsonicParams) =>
  Effect.gen(function* () {
    const id = yield* requiredParam(params, "id");
    const source = yield* repository.streamSourceOf(id);
    if (Option.isNone(source)) return yield* notFound("Song");
    return source.value;
  });

const serveOriginal = (input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly source: repository.StreamSource;
  readonly disposition?: string;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(input.source.path);
    return yield* serveFile({
      method: input.request.method,
      path: input.source.path,
      size: Number(info.size),
      etag: `"${input.source.content_hash ?? input.source.id}-original"`,
      contentType: originalContentType(input.source.format),
      rangeHeader: input.request.headers["range"],
      ifNoneMatch: input.request.headers["if-none-match"],
      ...(input.disposition === undefined ? {} : { disposition: input.disposition }),
    });
  });

export const stream = Effect.fn("Subsonic.stream")(function* (context: MediaContext) {
  const source = yield* requireSource(context.params);
  const maxBitRate = yield* integerParam(context.params, {
    name: "maxBitRate",
    min: 0,
    max: 100_000,
  });
  const offsetSeconds = yield* offsetParam(context.params, "timeOffset");
  const plan = planStream({
    format: context.params.first("format"),
    maxBitRate: Option.getOrElse(maxBitRate, () => 0),
    sourceKbps: source.bit_rate === null ? null : Math.round(source.bit_rate / 1000),
  });
  if (source.peer_url !== null || isPeerTrackPath(source.path)) {
    if (source.peer_url === null || source.remote_id === null) {
      return yield* Effect.fail(peerUnavailable());
    }
    return yield* relayPeerStream({
      method: context.request.method === "HEAD" ? "HEAD" : "GET",
      peerUrl: source.peer_url,
      remoteId: source.remote_id,
      tokenEnc: source.peer_token_enc,
      secret: context.config.secret,
      rangeHeader: context.request.headers["range"],
      ifNoneMatch: context.request.headers["if-none-match"],
      format: plan.kind === "transcode" ? plan.format : undefined,
      maxBitrate: plan.kind === "transcode" ? String(plan.bitrate) : undefined,
      timeOffset: plan.kind === "transcode" ? offsetSeconds : 0,
    });
  }
  if (plan.kind === "original") return yield* serveOriginal({ request: context.request, source });
  const transcoded = yield* ensureTranscode({
    trackId: source.id,
    sourcePath: source.path,
    contentHash: source.content_hash ?? source.id,
    durationMs: source.duration_ms,
    format: plan.format,
    bitrate: plan.bitrate,
    offsetSeconds,
    cacheDir: context.config.cacheDir,
    maxBytes: context.config.transcodeCacheBytes,
    ffmpegPath: context.config.ffmpegPath,
  });
  return yield* serveFile({
    method: context.request.method,
    path: transcoded.path,
    size: transcoded.size,
    etag: transcoded.etag,
    contentType: transcoded.contentType,
    rangeHeader: context.request.headers["range"],
    ifNoneMatch: context.request.headers["if-none-match"],
  });
});

export const download = Effect.fn("Subsonic.download")(function* (context: MediaContext) {
  const source = yield* requireSource(context.params);
  const disposition = `attachment; filename="${source.id}.${source.format}"`;
  if (source.peer_url !== null || isPeerTrackPath(source.path)) {
    if (source.peer_url === null || source.remote_id === null) {
      return yield* Effect.fail(peerUnavailable());
    }
    return yield* relayPeerStream({
      method: context.request.method === "HEAD" ? "HEAD" : "GET",
      peerUrl: source.peer_url,
      remoteId: source.remote_id,
      tokenEnc: source.peer_token_enc,
      secret: context.config.secret,
      rangeHeader: context.request.headers["range"],
      ifNoneMatch: context.request.headers["if-none-match"],
      format: undefined,
      maxBitrate: undefined,
      disposition,
    });
  }
  return yield* serveOriginal({
    request: context.request,
    source,
    disposition,
  });
});

export const getCoverArt = Effect.fn("Subsonic.getCoverArt")(function* (context: MediaContext) {
  const id = yield* requiredParam(context.params, "id");
  const blob = yield* repository.coverBlobFor({ id, userId: context.user.id });
  if (Option.isNone(blob)) return yield* notFound("Cover art");
  const requested = yield* integerParam(context.params, { name: "size", min: 16, max: 2048 });
  const size = Option.map(
    requested,
    (value) => COVER_SIZES.find((candidate) => candidate >= value) ?? MAX_COVER_SIZE,
  );
  const image = Option.isNone(size)
    ? {
        path: blob.value.path,
        size: blob.value.size_bytes,
        contentType: blob.value.mime,
        etag: `"${blob.value.sha256}"`,
      }
    : yield* ensureResizedCover({
        sourcePath: blob.value.path,
        sha256: blob.value.sha256,
        size: size.value,
        cacheDir: context.config.cacheDir,
        ffmpegPath: context.config.ffmpegPath,
      });
  const response = yield* serveFile({
    method: context.request.method,
    path: image.path,
    size: image.size,
    etag: image.etag,
    contentType: image.contentType,
    rangeHeader: undefined,
    ifNoneMatch: context.request.headers["if-none-match"],
  });
  return HttpServerResponse.setHeader(response, "x-content-type-options", "nosniff");
});

export const getLyrics = Effect.fn("Subsonic.getLyrics")(function* (context: MediaContext) {
  const artist = context.params.first("artist")?.trim();
  const title = context.params.first("title")?.trim();
  const trackId = yield* repository.findTrackIdByArtistTitle({
    artist: artist !== undefined && artist.length > 0 ? artist : undefined,
    title: title !== undefined && title.length > 0 ? title : undefined,
  });
  if (Option.isNone(trackId)) return { lyrics: {} };
  const effective = yield* withStoredIntegrations(context.config);
  const lyrics = yield* getTrackLyrics({
    trackId: trackId.value,
    offline: effective.lyricsOffline,
  });
  if (lyrics === null || lyrics.lines.length === 0) return { lyrics: {} };
  return {
    lyrics: {
      artist: artist !== undefined && artist.length > 0 ? artist : undefined,
      title: title !== undefined && title.length > 0 ? title : undefined,
      value: lyrics.lines.map((line) => line.text).join("\n"),
    },
  };
});

export const getLyricsBySongId = Effect.fn("Subsonic.getLyricsBySongId")(function* (
  context: MediaContext,
) {
  const id = yield* requiredParam(context.params, "id");
  const effective = yield* withStoredIntegrations(context.config);
  const lyrics = yield* getTrackLyrics({ trackId: id, offline: effective.lyricsOffline });
  if (lyrics === null) return yield* notFound("Song");
  if (lyrics.lines.length === 0) return { lyricsList: { structuredLyrics: [] } };
  return {
    lyricsList: {
      structuredLyrics: [
        {
          lang: "und",
          synced: lyrics.synced,
          line: lyrics.lines.map((line) => ({
            start: lyrics.synced && line.timeMs !== null ? line.timeMs : undefined,
            value: line.text,
          })),
        },
      ],
    },
  };
});
