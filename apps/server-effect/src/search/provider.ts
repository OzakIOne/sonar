import { Effect, Schema } from "effect";
import { httpError, type HttpError } from "../http/problem.ts";

const TIMEOUT_MS = 8_000;

export const RemoteProviderName = Schema.Literals(["deezer", "musicbrainz", "discogs"]);
export type RemoteProviderName = typeof RemoteProviderName.Type;

export const RemoteSearchType = Schema.Literals(["track", "album", "artist"]);
export type RemoteSearchType = typeof RemoteSearchType.Type;

export interface RemoteTrackHit {
  readonly provider: RemoteProviderName;
  readonly providerId: string;
  readonly title: string;
  readonly artists: ReadonlyArray<string>;
  readonly album: string | null;
  readonly durationMs: number | null;
  readonly isrc: string | null;
  readonly url: string;
  readonly coverUrl: string | null;
}

export interface RemoteAlbumHit {
  readonly provider: RemoteProviderName;
  readonly providerId: string;
  readonly title: string;
  readonly artists: ReadonlyArray<string>;
  readonly year: number | null;
  readonly releaseType: string | null;
  readonly trackCount: number | null;
  readonly url: string;
  readonly coverUrl: string | null;
}

export interface RemoteArtistHit {
  readonly provider: RemoteProviderName;
  readonly providerId: string;
  readonly name: string;
  readonly disambiguation: string | null;
  readonly url: string;
  readonly imageUrl: string | null;
}

export interface RemoteHits {
  readonly tracks: ReadonlyArray<RemoteTrackHit>;
  readonly albums: ReadonlyArray<RemoteAlbumHit>;
  readonly artists: ReadonlyArray<RemoteArtistHit>;
}

export interface RemoteSearchInput {
  readonly query: string;
  readonly types: ReadonlyArray<RemoteSearchType>;
  readonly limit: number;
}

export interface SearchProvider {
  readonly search: (input: RemoteSearchInput) => Effect.Effect<RemoteHits, HttpError>;
}

export const providerUnavailable = (detail: string) =>
  httpError({ status: 503, code: "provider_unavailable", detail });

interface ThrottleRetry {
  readonly times: number;
  readonly delayMs: number;
}

const THROTTLED_STATUSES: ReadonlyArray<number> = [429, 503];

export const fetchJson = <S extends Schema.Top>(input: {
  readonly label: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly schema: S;
  readonly throttleRetry?: ThrottleRetry;
}): Effect.Effect<S["Type"], HttpError, S["DecodingServices"]> =>
  Effect.gen(function* () {
    const unreachable = () => providerUnavailable(`${input.label} is unreachable`);
    const request = (remaining: number): Effect.Effect<Response, HttpError> =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: (signal) =>
            fetch(input.url, {
              headers: { accept: "application/json", ...input.headers },
              signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
            }),
          catch: unreachable,
        });
        if (remaining === 0 || !THROTTLED_STATUSES.includes(response.status)) return response;
        yield* Effect.tryPromise({
          try: () => response.body?.cancel() ?? Promise.resolve(),
          catch: unreachable,
        });
        yield* Effect.sleep(input.throttleRetry?.delayMs ?? 0);
        return yield* request(remaining - 1);
      });
    const response = yield* request(input.throttleRetry?.times ?? 0);
    if (!response.ok) {
      return yield* Effect.fail(
        providerUnavailable(`${input.label} returned HTTP ${response.status}`),
      );
    }
    const payload = yield* Effect.tryPromise({ try: () => response.json(), catch: unreachable });
    return yield* Schema.decodeUnknownEffect(input.schema)(payload).pipe(
      Effect.mapError(() => providerUnavailable(`${input.label} sent an unexpected response`)),
    );
  });

export const wants = (input: {
  readonly types: ReadonlyArray<RemoteSearchType>;
  readonly type: RemoteSearchType;
}): boolean => input.types.length === 0 || input.types.includes(input.type);
