import { Effect, Schema } from "effect";

const CHECK_TIMEOUT_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_CATALOG_PAGE_BYTES = 16 * 1024 * 1024;
const MAX_COVER_BYTES = 10 * 1024 * 1024;
const MAX_PAGE_ITEMS = 500;
const MAX_CURSOR_LENGTH = 64;

export class PeerUnreachableError extends Schema.TaggedError<
  PeerUnreachableError,
  { readonly brand: unique symbol }
>()("PeerUnreachableError", {
  message: Schema.String,
}) {}

export class PeerUnauthorizedError extends Schema.TaggedError<
  PeerUnauthorizedError,
  { readonly brand: unique symbol }
>()("PeerUnauthorizedError", {
  message: Schema.String,
}) {}

export class PeerInvalidResponseError extends Schema.TaggedError<
  PeerInvalidResponseError,
  { readonly brand: unique symbol }
>()("PeerInvalidResponseError", {
  message: Schema.String,
}) {}

export type PeerClientError =
  | PeerUnreachableError
  | PeerUnauthorizedError
  | PeerInvalidResponseError;

const SafeRemoteIdSchema = Schema.String.check(
  Schema.isBetweenLength(1, 128),
  Schema.isPattern(/^(?!\.\.?$)[^/\\?#\p{Cc}]+$/u),
);

const FederationAlbumSchema = Schema.Struct({
  title: Schema.String,
  artist: Schema.String,
  coverId: Schema.NullOr(SafeRemoteIdSchema),
});

const FederationTrackSchema = Schema.Struct({
  id: SafeRemoteIdSchema,
  title: Schema.String,
  artists: Schema.Array(Schema.String),
  album: Schema.NullOr(FederationAlbumSchema),
  trackNo: Schema.NullOr(Schema.Int),
  discNo: Schema.NullOr(Schema.Int),
  durationMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  format: Schema.Literals(["flac", "m4a", "mp3", "opus", "ogg", "wav"]),
  bitRate: Schema.NullOr(Schema.Int),
  sampleRate: Schema.NullOr(Schema.Int),
  channels: Schema.NullOr(Schema.Int),
  sizeBytes: Schema.NullOr(Schema.Int),
  contentHash: Schema.NullOr(Schema.String),
  explicit: Schema.Boolean,
  releaseDate: Schema.NullOr(Schema.String),
  loudnessLufs: Schema.NullOr(Schema.Number),
  loudnessPeakDb: Schema.NullOr(Schema.Number),
});

const FederationCatalogSchema = Schema.Struct({
  serverId: Schema.String,
  revision: Schema.String,
  items: Schema.Array(FederationTrackSchema),
  nextCursor: Schema.NullOr(Schema.String.check(Schema.isMaxLength(MAX_CURSOR_LENGTH))),
});

export type FederationAlbum = typeof FederationAlbumSchema.Type;
export type FederationTrack = typeof FederationTrackSchema.Type;
export type FederationCatalogPage = typeof FederationCatalogSchema.Type;

interface ReceivedCatalogPage extends FederationCatalogPage {
  readonly byteLength: number;
}

const unreachable = () => new PeerUnreachableError({ message: "Peer is unreachable" });

const invalid = () => new PeerInvalidResponseError({ message: "Peer sent an invalid response" });

const unauthorized = () => new PeerUnauthorizedError({ message: "Peer refused the token" });

interface ReadBodyResult {
  readonly kind: "ok" | "too_large" | "failed";
  readonly bytes: Uint8Array;
}

const cancelBody = (response: Response): Effect.Effect<void> =>
  Effect.promise(async () => {
    try {
      await response.body?.cancel();
    } catch {
      return;
    }
  });

const readBoundedBody = async (response: Response, maxBytes: number): Promise<ReadBodyResult> => {
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        return { kind: "too_large", bytes: new Uint8Array() };
      }
      return { kind: "too_large", bytes: new Uint8Array() };
    }
  }
  const body = response.body;
  if (body === null) return { kind: "ok", bytes: new Uint8Array() };
  const reader = body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { kind: "too_large", bytes: new Uint8Array() };
      }
      chunks.push(result.value);
    }
  } catch {
    return { kind: "failed", bytes: new Uint8Array() };
  }
  return { kind: "ok", bytes: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))) };
};

const request = (input: {
  readonly url: string;
  readonly token: string;
  readonly accept: string;
  readonly timeoutMs: number;
}) =>
  Effect.tryPromise({
    try: (signal) =>
      fetch(input.url, {
        method: "GET",
        redirect: "manual",
        headers: {
          authorization: `Bearer ${input.token}`,
          accept: input.accept,
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(input.timeoutMs)]),
      }),
    catch: unreachable,
  });

const failureForStatus = (response: Response) =>
  Effect.gen(function* () {
    yield* cancelBody(response);
    if (response.status === 401 || response.status === 403) {
      return yield* Effect.fail(unauthorized());
    }
    if (response.status >= 300 && response.status < 400) return yield* Effect.fail(invalid());
    return yield* Effect.fail(unreachable());
  });

export const fetchFederationCatalogPage = (input: {
  readonly baseUrl: string;
  readonly token: string;
  readonly cursor: string | null;
  readonly limit: number;
  readonly timeoutMs?: number;
}): Effect.Effect<ReceivedCatalogPage, PeerClientError> =>
  Effect.gen(function* () {
    const params = new URLSearchParams();
    params.set("limit", String(input.limit));
    if (input.cursor !== null) params.set("cursor", input.cursor);
    const url = `${input.baseUrl}/api/v1/federation/catalog?${params.toString()}`;
    const response = yield* request({
      url,
      token: input.token,
      accept: "application/json",
      timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    if (!response.ok) return yield* failureForStatus(response);
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("application/json")) {
      yield* cancelBody(response);
      return yield* Effect.fail(invalid());
    }
    const read = yield* Effect.tryPromise({
      try: () => readBoundedBody(response, MAX_CATALOG_PAGE_BYTES),
      catch: unreachable,
    });
    if (read.kind === "too_large") return yield* Effect.fail(invalid());
    if (read.kind === "failed") return yield* Effect.fail(unreachable());
    const text = Buffer.from(read.bytes).toString("utf8");
    const decoded = yield* Schema.decodeUnknownEffect(
      Schema.fromJsonString(FederationCatalogSchema),
    )(text).pipe(Effect.mapError(invalid));
    if (decoded.items.length > MAX_PAGE_ITEMS) return yield* Effect.fail(invalid());
    return { ...decoded, byteLength: read.bytes.byteLength };
  });

const detectImageMime = (
  bytes: Uint8Array,
): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | null => {
  if (bytes.length >= 8) {
    const png =
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a;
    if (png) return "image/png";
    const gif = bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
    if (gif) return "image/gif";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
};

export const fetchFederationCover = (input: {
  readonly baseUrl: string;
  readonly token: string;
  readonly coverId: string;
  readonly timeoutMs?: number;
}): Effect.Effect<{ readonly mime: string; readonly data: Uint8Array }, PeerClientError> =>
  Effect.gen(function* () {
    const url = `${input.baseUrl}/api/v1/federation/covers/${encodeURIComponent(input.coverId)}`;
    const response = yield* request({
      url,
      token: input.token,
      accept: "image/*",
      timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    if (!response.ok) return yield* failureForStatus(response);
    const accept = response.headers.get("content-type") ?? "";
    const headerMime = (accept.split(";")[0] ?? "").trim().toLowerCase();
    if (!headerMime.startsWith("image/")) {
      yield* cancelBody(response);
      return yield* Effect.fail(invalid());
    }
    const read = yield* Effect.tryPromise({
      try: () => readBoundedBody(response, MAX_COVER_BYTES),
      catch: unreachable,
    });
    if (read.kind === "too_large" || read.kind === "failed") {
      return yield* Effect.fail(invalid());
    }
    const detectedMime = detectImageMime(read.bytes);
    if (detectedMime === null) return yield* Effect.fail(invalid());
    return { mime: detectedMime, data: read.bytes };
  });

export const PEER_CHECK_TIMEOUT_MS = CHECK_TIMEOUT_MS;
