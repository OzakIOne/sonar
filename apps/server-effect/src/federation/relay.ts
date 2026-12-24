import { Effect, Stream } from "effect";
import { HttpServerResponse } from "effect/http";
import { httpError, type HttpError } from "../http/problem.ts";
import { decryptSecret } from "../scrobble/crypto.ts";

const HEADER_TIMEOUT_MS = 120_000;
const COPIED_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges", "etag"];
const LOCAL_CACHE_CONTROL = "private, max-age=0, must-revalidate";

export const peerUnavailable = (): HttpError =>
  httpError({
    status: 503,
    code: "peer_unavailable",
    detail: "The server hosting this track is unavailable",
  });

const peerTrackNotFound = (): HttpError =>
  httpError({ status: 404, code: "track_not_found", detail: "Unknown track" });

const isAllowedStatus = (status: number): boolean =>
  status === 200 || status === 206 || status === 304 || status === 416;

const isPlainBody = (headers: Headers): boolean => {
  const encoding = headers.get("content-encoding")?.trim().toLowerCase() ?? "";
  return encoding === "" || encoding === "identity";
};

const isAudioContentType = (value: string): boolean => {
  const essence = value.split(";")[0]?.trim().toLowerCase() ?? "";
  return essence.startsWith("audio/") || essence === "video/mp4" || essence === "application/ogg";
};

const copiedHeaders = (headers: Headers): Record<string, string> => {
  const copied: Record<string, string> = { "cache-control": LOCAL_CACHE_CONTROL };
  for (const name of COPIED_HEADERS) {
    const value = headers.get(name);
    if (value !== null) copied[name] = value;
  }
  return copied;
};

const discardResponse = (response: Response, controller: AbortController) =>
  Effect.promise(() => {
    controller.abort();
    return response.body?.cancel().catch(() => undefined) ?? Promise.resolve();
  });

export interface RelayPeerStreamInput {
  readonly method: "GET" | "HEAD";
  readonly peerUrl: string;
  readonly remoteId: string;
  readonly tokenEnc: string | null;
  readonly secret: string;
  readonly rangeHeader: string | undefined;
  readonly ifNoneMatch: string | undefined;
  readonly format: string | undefined;
  readonly maxBitrate: string | undefined;
  readonly timeOffset?: number;
  readonly disposition?: string;
}

export const relayPeerStream = Effect.fn("Federation.relayPeerStream")(function* (
  input: RelayPeerStreamInput,
) {
  const token =
    input.tokenEnc === null || input.tokenEnc.length === 0
      ? null
      : decryptSecret(input.secret, input.tokenEnc);
  if (token === null || token.length === 0) return yield* Effect.fail(peerUnavailable());

  const target = yield* Effect.try({
    try: () =>
      new URL(`${input.peerUrl}/api/v1/federation/stream/${encodeURIComponent(input.remoteId)}`),
    catch: peerUnavailable,
  });
  if (input.format !== undefined) target.searchParams.set("format", input.format);
  if (input.maxBitrate !== undefined) target.searchParams.set("maxBitrate", input.maxBitrate);
  if (input.timeOffset !== undefined && input.timeOffset > 0) {
    target.searchParams.set("timeOffset", String(input.timeOffset));
  }

  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    "accept-encoding": "identity",
  };
  if (input.rangeHeader !== undefined) headers["range"] = input.rangeHeader;
  if (input.ifNoneMatch !== undefined) headers["if-none-match"] = input.ifNoneMatch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEADER_TIMEOUT_MS);
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      fetch(target, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: AbortSignal.any([signal, controller.signal]),
      }),
    catch: peerUnavailable,
  }).pipe(Effect.ensuring(Effect.sync(() => clearTimeout(timer))));

  if (response.status === 404) {
    yield* discardResponse(response, controller);
    return yield* Effect.fail(peerTrackNotFound());
  }
  if (!isAllowedStatus(response.status) || !isPlainBody(response.headers)) {
    yield* discardResponse(response, controller);
    return yield* Effect.fail(peerUnavailable());
  }

  const headersToCopy = copiedHeaders(response.headers);
  if (input.disposition !== undefined) {
    headersToCopy["content-disposition"] = input.disposition;
  }

  if (response.status === 304 || response.status === 416) {
    delete headersToCopy["content-length"];
    yield* discardResponse(response, controller);
    return HttpServerResponse.empty({ status: response.status, headers: headersToCopy });
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!isAudioContentType(contentType)) {
    yield* discardResponse(response, controller);
    return yield* Effect.fail(peerUnavailable());
  }

  if (input.method === "HEAD") {
    yield* discardResponse(response, controller);
    return HttpServerResponse.empty({ status: response.status, headers: headersToCopy });
  }

  const body = response.body;
  const chunks =
    body === null
      ? Stream.empty
      : Stream.fromReadableStream({
          evaluate: () => body,
          onError: peerUnavailable,
        });
  const stream = chunks.pipe(Stream.ensuring(Effect.sync(() => controller.abort())));
  return HttpServerResponse.stream(stream, {
    status: response.status,
    headers: headersToCopy,
  });
});
