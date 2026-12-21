import { Effect, Option, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import type { ServerConfigShape } from "../auth/server-config.ts";
import * as scrobbles from "../repositories/scrobbles.ts";
import { decryptSecret } from "./crypto.ts";
import { lastfmSignature } from "./service.ts";

class ScrobbleDeliveryError extends Schema.TaggedError<
  ScrobbleDeliveryError,
  { readonly brand: unique symbol }
>()("ScrobbleDeliveryError", {
  service: Schema.Literals(["lastfm", "listenbrainz"]),
  message: Schema.String,
}) {}

const LastfmErrorBody = Schema.Struct({ error: Schema.Number });
const decodeLastfmError = Schema.decodeUnknownOption(LastfmErrorBody);

const seconds = (instant: string): number => Math.floor(Date.parse(instant) / 1000);

const retryPolicy = Schedule.exponential("50 millis").pipe(Schedule.jittered);

const scrobbleClient = Effect.gen(function* () {
  const base = yield* HttpClient.HttpClient;
  return base.pipe(HttpClient.retryTransient({ times: 2, schedule: retryPolicy }));
});

const listenbrainzSubmit = Effect.fn("Scrobble.listenbrainzSubmit")(function* (input: {
  readonly baseUrl: string;
  readonly token: string;
  readonly userAgent: string;
  readonly version: string;
  readonly pending: scrobbles.PendingScrobble;
}) {
  const client = yield* scrobbleClient;
  const request = yield* HttpClientRequest.post(`${input.baseUrl}/1/submit-listens`).pipe(
    HttpClientRequest.setHeader("Authorization", `Token ${input.token}`),
    HttpClientRequest.setHeader("User-Agent", input.userAgent),
    HttpClientRequest.bodyJson({
      listen_type: "single",
      payload: [
        {
          listened_at: seconds(input.pending.playedAt),
          track_metadata: {
            artist_name: input.pending.artist,
            track_name: input.pending.title,
            release_name: input.pending.album ?? undefined,
            additional_info: {
              submission_client: "Sonar",
              submission_client_version: input.version,
              duration_ms: input.pending.durationMs,
              recording_mbid: input.pending.recordingMbid ?? undefined,
              release_mbid: input.pending.releaseMbid ?? undefined,
              artist_mbids:
                input.pending.artistMbids.length === 0 ? undefined : input.pending.artistMbids,
            },
          },
        },
      ],
    }),
    Effect.mapError(
      () =>
        new ScrobbleDeliveryError({
          service: "listenbrainz",
          message: "listenbrainz encode failed",
        }),
    ),
  );
  const response = yield* client.execute(request).pipe(
    Effect.timeout("10 seconds"),
    Effect.mapError(
      (error) =>
        new ScrobbleDeliveryError({
          service: "listenbrainz",
          message: error instanceof Error ? error.message : "listenbrainz failed",
        }),
    ),
  );
  if (response.status < 200 || response.status >= 300) {
    return yield* Effect.fail(
      new ScrobbleDeliveryError({
        service: "listenbrainz",
        message: `listenbrainz ${response.status}`,
      }),
    );
  }
});

const lastfmScrobble = Effect.fn("Scrobble.lastfmScrobble")(function* (input: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly sharedSecret: string;
  readonly sessionKey: string;
  readonly pending: scrobbles.PendingScrobble;
}) {
  const client = yield* scrobbleClient;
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
  const request = HttpClientRequest.post(input.baseUrl).pipe(
    HttpClientRequest.bodyText(body.toString(), "application/x-www-form-urlencoded"),
  );
  const response = yield* client.execute(request).pipe(
    Effect.timeout("10 seconds"),
    Effect.mapError(
      (error) =>
        new ScrobbleDeliveryError({
          service: "lastfm",
          message: error instanceof Error ? error.message : "lastfm failed",
        }),
    ),
  );
  const parsed = yield* response.json.pipe(
    Effect.mapError(
      () => new ScrobbleDeliveryError({ service: "lastfm", message: `lastfm ${response.status}` }),
    ),
  );
  if (response.status < 200 || response.status >= 300 || Option.isSome(decodeLastfmError(parsed))) {
    return yield* Effect.fail(
      new ScrobbleDeliveryError({ service: "lastfm", message: `lastfm ${response.status}` }),
    );
  }
});

export const deliverForUser = Effect.fn("Scrobble.deliverForUser")(function* (input: {
  readonly userId: string;
  readonly config: ServerConfigShape;
}) {
  if (input.config.scrobbleOffline) return { delivered: 0, failed: 0 };
  const contact =
    input.config.musicbrainzContact.length > 0 ? ` ( ${input.config.musicbrainzContact} )` : "";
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
            userAgent: `Sonar/${input.config.version}${contact}`,
            version: input.config.version,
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
