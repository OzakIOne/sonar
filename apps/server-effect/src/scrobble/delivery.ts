import { Effect, Option, Schema } from "effect";
import type { ServerConfigShape } from "../auth/server-config.ts";
import * as scrobbles from "../repositories/scrobbles.ts";
import { decryptSecret } from "./crypto.ts";
import { lastfmSignature } from "./service.ts";

class ScrobbleDeliveryError extends Schema.TaggedError<ScrobbleDeliveryError>()(
  "ScrobbleDeliveryError",
  {
    service: Schema.Literals(["lastfm", "listenbrainz"]),
    message: Schema.String,
  },
) {}

const LastfmErrorBody = Schema.Struct({ error: Schema.Number });
const decodeLastfmError = Schema.decodeUnknownOption(LastfmErrorBody);

const seconds = (instant: string): number => Math.floor(Date.parse(instant) / 1000);

const listenbrainzSubmit = (input: {
  readonly baseUrl: string;
  readonly token: string;
  readonly pending: scrobbles.PendingScrobble;
}): Effect.Effect<void, ScrobbleDeliveryError> =>
  Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: () =>
        fetch(`${input.baseUrl}/1/submit-listens`, {
          method: "POST",
          signal: AbortSignal.timeout(10_000),
          headers: {
            "content-type": "application/json",
            Authorization: `Token ${input.token}`,
          },
          body: JSON.stringify({
            listen_type: "single",
            payload: [
              {
                listened_at: seconds(input.pending.playedAt),
                track_metadata: {
                  artist_name: input.pending.artist,
                  track_name: input.pending.title,
                  release_name: input.pending.album ?? undefined,
                },
              },
            ],
          }),
        }),
      catch: (error) =>
        new ScrobbleDeliveryError({
          service: "listenbrainz",
          message: error instanceof Error ? error.message : "listenbrainz failed",
        }),
    });
    if (!response.ok) {
      return yield* Effect.fail(
        new ScrobbleDeliveryError({
          service: "listenbrainz",
          message: `listenbrainz ${response.status}`,
        }),
      );
    }
  });

const lastfmScrobble = (input: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly sharedSecret: string;
  readonly sessionKey: string;
  readonly pending: scrobbles.PendingScrobble;
}): Effect.Effect<void, ScrobbleDeliveryError> =>
  Effect.gen(function* () {
    const params: Record<string, string> = {
      method: "track.scrobble",
      artist: input.pending.artist,
      track: input.pending.title,
      timestamp: String(seconds(input.pending.playedAt)),
      sk: input.sessionKey,
      api_key: input.apiKey,
    };
    const body = new URLSearchParams({
      ...params,
      format: "json",
      api_sig: lastfmSignature(params, input.sharedSecret),
    });
    const response = yield* Effect.tryPromise({
      try: () =>
        fetch(input.baseUrl, {
          method: "POST",
          signal: AbortSignal.timeout(10_000),
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: body.toString(),
        }),
      catch: (error) =>
        new ScrobbleDeliveryError({
          service: "lastfm",
          message: error instanceof Error ? error.message : "lastfm failed",
        }),
    });
    const parsed: unknown = yield* Effect.tryPromise({
      try: () => response.json(),
      catch: () =>
        new ScrobbleDeliveryError({ service: "lastfm", message: `lastfm ${response.status}` }),
    });
    if (!response.ok || Option.isSome(decodeLastfmError(parsed))) {
      return yield* Effect.fail(
        new ScrobbleDeliveryError({ service: "lastfm", message: `lastfm ${response.status}` }),
      );
    }
  });

export const deliverForUser = (input: {
  readonly userId: string;
  readonly config: ServerConfigShape;
}) =>
  Effect.gen(function* () {
    if (input.config.scrobbleOffline) return { delivered: 0, failed: 0 };
    const settings = yield* scrobbles.readSettings(input.userId);
    if (settings._tag === "None") return { delivered: 0, failed: 0 };
    const listenbrainzToken =
      settings.value.listenbrainzTokenEnc === null
        ? null
        : decryptSecret(input.config.secret, settings.value.listenbrainzTokenEnc);
    const lastfmSession =
      settings.value.lastfmSessionEnc === null
        ? null
        : decryptSecret(input.config.secret, settings.value.lastfmSessionEnc);
    const lastfmKey = input.config.lastfmApiKey;
    const lastfmSecret = input.config.lastfmSharedSecret;

    const pending = yield* scrobbles.pendingOutbox(input.userId);
    let delivered = 0;
    let failed = 0;
    for (const entry of pending) {
      switch (entry.service) {
        case "listenbrainz": {
          if (listenbrainzToken === null) {
            yield* scrobbles.markOutboxAttempt(entry.playId, entry.service);
            failed += 1;
            break;
          }
          const result = yield* Effect.result(
            listenbrainzSubmit({
              baseUrl: input.config.listenbrainzApiUrl,
              token: listenbrainzToken,
              pending: entry,
            }),
          );
          if (result._tag === "Success") {
            yield* scrobbles.markOutboxDelivered(entry.playId, entry.service);
            delivered += 1;
          } else {
            yield* scrobbles.markOutboxAttempt(entry.playId, entry.service);
            yield* scrobbles.markOutboxError({
              playId: entry.playId,
              service: entry.service,
              message: result.failure.message,
            });
            failed += 1;
          }
          break;
        }
        case "lastfm": {
          if (lastfmSession === null || lastfmKey === undefined || lastfmSecret === undefined) {
            yield* scrobbles.markOutboxAttempt(entry.playId, entry.service);
            failed += 1;
            break;
          }
          const result = yield* Effect.result(
            lastfmScrobble({
              baseUrl: input.config.lastfmApiUrl,
              apiKey: lastfmKey,
              sharedSecret: lastfmSecret,
              sessionKey: lastfmSession,
              pending: entry,
            }),
          );
          if (result._tag === "Success") {
            yield* scrobbles.markOutboxDelivered(entry.playId, entry.service);
            delivered += 1;
          } else {
            yield* scrobbles.markOutboxAttempt(entry.playId, entry.service);
            yield* scrobbles.markOutboxError({
              playId: entry.playId,
              service: entry.service,
              message: result.failure.message,
            });
            failed += 1;
          }
          break;
        }
        default: {
          const _exhaustive: never = entry.service;
          return _exhaustive;
        }
      }
    }
    return { delivered, failed };
  });
