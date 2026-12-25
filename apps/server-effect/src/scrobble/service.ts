import { createHash } from "node:crypto";
import { Effect, Option, Schema } from "effect";
import { httpError } from "../http/problem.ts";
import type { ScrobblerHost } from "../plugins/scrobbler-host.ts";
import { listScrobbleConnections } from "../repositories/scrobble-connections.ts";
import * as scrobbles from "../repositories/scrobbles.ts";
import { encryptSecret } from "./crypto.ts";

export interface ScrobblingStatus {
  readonly enabled: boolean;
  readonly lastfmConnected: boolean;
  readonly lastfmUsername: string | null;
  readonly listenbrainzConnected: boolean;
  readonly listenbrainzUsername: string | null;
  readonly pendingScrobbles: number;
  readonly lastDeliveredAt: string | null;
  readonly lastError: string | null;
}

class LastfmApiError extends Schema.TaggedError<
  LastfmApiError,
  { readonly brand: unique symbol }
>()("LastfmApiError", {
  message: Schema.String,
}) {}

const LastfmErrorPayload = Schema.Struct({
  error: Schema.Number,
  message: Schema.optionalKey(Schema.String),
});

const LastfmTokenPayload = Schema.Struct({
  token: Schema.String,
});

const LastfmSessionPayload = Schema.Struct({
  session: Schema.Struct({
    key: Schema.String,
    name: Schema.String,
  }),
});

const decodeLastfmError = Schema.decodeUnknownOption(LastfmErrorPayload);

export const scrobblingStatus = (userId: string) =>
  Effect.gen(function* () {
    const settings = yield* scrobbles.readSettings(userId);
    const pending = yield* scrobbles.pendingCount(userId);
    const lastDelivered = yield* scrobbles.lastDeliveredAt(userId);
    const lastError = yield* scrobbles.lastOutboxError(userId);
    if (settings._tag === "None") {
      return {
        enabled: false,
        lastfmConnected: false,
        lastfmUsername: null,
        listenbrainzConnected: false,
        listenbrainzUsername: null,
        pendingScrobbles: pending,
        lastDeliveredAt: lastDelivered,
        lastError,
      } satisfies ScrobblingStatus;
    }
    const row = settings.value;
    return {
      enabled: row.lastfmEnabled || row.listenbrainzEnabled,
      lastfmConnected: row.lastfmSessionEnc !== null,
      lastfmUsername: row.lastfmUsername,
      listenbrainzConnected: row.listenbrainzTokenEnc !== null,
      listenbrainzUsername: row.listenbrainzUsername,
      pendingScrobbles: pending,
      lastDeliveredAt: lastDelivered,
      lastError,
    } satisfies ScrobblingStatus;
  });

export const updateScrobblingSettings = (input: {
  readonly userId: string;
  readonly secret: string;
  readonly enabled: boolean | undefined;
  readonly listenbrainzToken: string | null | undefined;
}) =>
  Effect.gen(function* () {
    if (input.listenbrainzToken !== null && input.listenbrainzToken !== undefined) {
      if (input.listenbrainzToken.trim().length === 0) {
        return yield* Effect.fail(
          httpError({ status: 422, code: "invalid_body", detail: "Token must not be empty" }),
        );
      }
      yield* scrobbles.writeSettings(input.userId, {
        lastfm: input.enabled,
        listenbrainz: input.enabled,
        listenbrainzTokenEnc: encryptSecret(input.secret, input.listenbrainzToken),
        listenbrainzUsername: null,
        lastfmSessionEnc: undefined,
        lastfmUsername: undefined,
      });
    } else if (input.listenbrainzToken === null) {
      yield* scrobbles.writeSettings(input.userId, {
        lastfm: input.enabled,
        listenbrainz: input.enabled,
        listenbrainzTokenEnc: null,
        listenbrainzUsername: null,
        lastfmSessionEnc: undefined,
        lastfmUsername: undefined,
      });
    } else if (input.enabled !== undefined) {
      yield* scrobbles.writeSettings(input.userId, {
        lastfm: input.enabled,
        listenbrainz: input.enabled,
        listenbrainzTokenEnc: undefined,
        listenbrainzUsername: undefined,
        lastfmSessionEnc: undefined,
        lastfmUsername: undefined,
      });
    }
    return yield* scrobblingStatus(input.userId);
  });

export const recordScrobble = (input: {
  readonly userId: string;
  readonly secret: string;
  readonly trackId: string;
  readonly playedAt: string;
  readonly durationPlayedMs: number;
  readonly source: "web" | "pwa" | "api";
  readonly scrobblers: ScrobblerHost;
}) =>
  Effect.gen(function* () {
    const track = yield* scrobbles.getTrackInfo(input.trackId);
    if (track._tag === "None") {
      return yield* Effect.fail(
        httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
      );
    }
    const threshold = Math.min(240_000, Math.floor(track.value.durationMs / 2));
    const play = yield* scrobbles.insertPlay({
      userId: input.userId,
      trackId: input.trackId,
      playedAt: input.playedAt,
      durationPlayedMs: input.durationPlayedMs,
      source: input.source,
    });
    if (input.durationPlayedMs < threshold) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "below_threshold",
          detail: "Play did not reach the scrobble threshold",
        }),
      );
    }
    const settings = yield* scrobbles.readSettings(input.userId);
    const services: Array<string> = [];
    if (settings._tag === "Some") {
      if (settings.value.lastfmEnabled && settings.value.lastfmSessionEnc !== null) {
        services.push("lastfm");
      }
      if (settings.value.listenbrainzEnabled && settings.value.listenbrainzTokenEnc !== null) {
        services.push("listenbrainz");
      }
      if (settings.value.lastfmEnabled || settings.value.listenbrainzEnabled) {
        const installed = new Set(input.scrobblers.list().map((entry) => entry.service));
        const connections = yield* listScrobbleConnections(input.userId);
        services.push(
          ...connections.map((entry) => entry.service).filter((service) => installed.has(service)),
        );
      }
    }
    yield* scrobbles.queueOutbox(play.id, services);
    return { play, queued: services.length };
  });

export const lastfmSignature = (
  params: Readonly<Record<string, string>>,
  secret: string,
): string => {
  const sorted = Object.keys(params)
    .sort()
    .map((key) => `${key}${params[key] ?? ""}`)
    .join("");
  return createHash("md5").update(`${sorted}${secret}`).digest("hex");
};

const lastfmCall = <S extends Schema.Decoder<unknown, never>>(input: {
  readonly params: Readonly<Record<string, string>>;
  readonly apiKey: string;
  readonly sharedSecret: string;
  readonly schema: S;
}): Effect.Effect<S["Type"], LastfmApiError> =>
  Effect.gen(function* () {
    const payload = {
      ...input.params,
      api_key: input.apiKey,
      format: "json",
      api_sig: lastfmSignature({ ...input.params, api_key: input.apiKey }, input.sharedSecret),
    };
    const response = yield* Effect.tryPromise({
      try: () =>
        fetch("https://ws.audioscrobbler.com/2.0/", {
          method: "POST",
          signal: AbortSignal.timeout(10_000),
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(payload).toString(),
        }),
      catch: (error) =>
        new LastfmApiError({ message: error instanceof Error ? error.message : "Last.fm failed" }),
    });
    const invalidJson = () =>
      new LastfmApiError({ message: `Last.fm invalid JSON (${response.status})` });
    const raw = yield* Effect.tryPromise({ try: () => response.json(), catch: invalidJson }).pipe(
      Effect.flatMap((payload: unknown) =>
        Schema.decodeUnknownEffect(Schema.Json)(payload).pipe(Effect.mapError(invalidJson)),
      ),
    );
    const apiError = decodeLastfmError(raw);
    if (!response.ok || Option.isSome(apiError)) {
      const message = Option.isSome(apiError)
        ? (apiError.value.message ?? `Last.fm error ${response.status}`)
        : `Last.fm error ${response.status}`;
      return yield* Effect.fail(new LastfmApiError({ message }));
    }
    return yield* Schema.decodeUnknownEffect(input.schema)(raw).pipe(
      Effect.mapError(() => new LastfmApiError({ message: "Unexpected Last.fm payload" })),
    );
  });

export const lastfmAuthorizeUrl = (input: {
  readonly apiKey: string | undefined;
  readonly sharedSecret: string | undefined;
}) =>
  Effect.gen(function* () {
    const { apiKey, sharedSecret } = input;
    if (apiKey === undefined || sharedSecret === undefined) {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "lastfm_not_configured",
          detail: "Last.fm API keys are missing",
        }),
      );
    }
    const body = yield* lastfmCall({
      params: { method: "auth.getToken" },
      apiKey,
      sharedSecret,
      schema: LastfmTokenPayload,
    }).pipe(
      Effect.mapError(() =>
        httpError({
          status: 502,
          code: "lastfm_unavailable",
          detail: "Last.fm did not return a token",
        }),
      ),
    );
    if (body.token.length === 0) {
      return yield* Effect.fail(
        httpError({
          status: 502,
          code: "lastfm_unavailable",
          detail: "Last.fm returned an empty token",
        }),
      );
    }
    return { url: `https://www.last.fm/api/auth/?api_key=${apiKey}&token=${body.token}` };
  });

export const lastfmFinish = (input: {
  readonly userId: string;
  readonly secret: string;
  readonly apiKey: string | undefined;
  readonly sharedSecret: string | undefined;
  readonly token: string;
}) =>
  Effect.gen(function* () {
    const { apiKey, sharedSecret } = input;
    if (apiKey === undefined || sharedSecret === undefined) {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "lastfm_not_configured",
          detail: "Last.fm API keys are missing",
        }),
      );
    }
    const body = yield* lastfmCall({
      params: { method: "auth.getSession", token: input.token },
      apiKey,
      sharedSecret,
      schema: LastfmSessionPayload,
    }).pipe(
      Effect.mapError(() =>
        httpError({
          status: 502,
          code: "lastfm_unavailable",
          detail: "Last.fm session exchange failed",
        }),
      ),
    );
    if (body.session.key.length === 0) {
      return yield* Effect.fail(
        httpError({
          status: 502,
          code: "lastfm_unavailable",
          detail: "Last.fm returned no session",
        }),
      );
    }
    yield* scrobbles.writeSettings(input.userId, {
      lastfm: true,
      listenbrainz: undefined,
      listenbrainzTokenEnc: undefined,
      listenbrainzUsername: undefined,
      lastfmSessionEnc: encryptSecret(input.secret, body.session.key),
      lastfmUsername: body.session.name,
    });
    return yield* scrobblingStatus(input.userId);
  });

export const lastfmDisconnect = (userId: string) =>
  Effect.gen(function* () {
    const connections = yield* listScrobbleConnections(userId);
    yield* scrobbles.writeSettings(userId, {
      lastfm: connections.length === 0 ? false : undefined,
      listenbrainz: undefined,
      listenbrainzTokenEnc: undefined,
      listenbrainzUsername: undefined,
      lastfmSessionEnc: null,
      lastfmUsername: null,
    });
  });
