import { Effect } from "effect";
import type { ServerConfigShape } from "../auth/server-config.ts";
import * as scrobbles from "../repositories/scrobbles.ts";
import { decryptSecret } from "./crypto.ts";
import { lastfmSignature } from "./service.ts";

const seconds = (instant: string): number => Math.floor(Date.parse(instant) / 1000);

const listenbrainzSubmit = (input: {
  readonly baseUrl: string;
  readonly token: string;
  readonly pending: scrobbles.PendingScrobble;
}) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(`${input.baseUrl}/1/submit-listens`, {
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
      });
      if (!response.ok) {
        throw new Error(`listenbrainz ${response.status}`);
      }
      return { ok: true as const };
    },
    catch: (error) => (error instanceof Error ? error.message : "listenbrainz failed"),
  });

const lastfmScrobble = (input: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly sharedSecret: string;
  readonly sessionKey: string;
  readonly pending: scrobbles.PendingScrobble;
}) =>
  Effect.tryPromise({
    try: async () => {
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
      const response = await fetch(input.baseUrl, {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      const parsed = (await response.json()) as Record<string, unknown>;
      if (!response.ok || typeof parsed["error"] === "number") {
        throw new Error(`lastfm ${response.status}`);
      }
      return { ok: true as const };
    },
    catch: (error) => (error instanceof Error ? error.message : "lastfm failed"),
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
      settings.value.listenbrainz_token_enc === null
        ? null
        : decryptSecret(input.config.secret, settings.value.listenbrainz_token_enc);
    const lastfmSession =
      settings.value.lastfm_session_enc === null
        ? null
        : decryptSecret(input.config.secret, settings.value.lastfm_session_enc);
    const lastfmKey = input.config.lastfmApiKey;
    const lastfmSecret = input.config.lastfmSharedSecret;

    const pending = yield* scrobbles.pendingOutbox(input.userId);
    let delivered = 0;
    let failed = 0;
    for (const entry of pending) {
      if (entry.service === "listenbrainz") {
        if (listenbrainzToken === null) {
          yield* scrobbles.markOutboxAttempt(entry.playId, entry.service);
          failed += 1;
          continue;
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
          yield* scrobbles.markOutboxError(entry.playId, entry.service, result.failure);
          failed += 1;
        }
        continue;
      }

      if (lastfmSession === null || lastfmKey === undefined || lastfmSecret === undefined) {
        yield* scrobbles.markOutboxAttempt(entry.playId, entry.service);
        failed += 1;
        continue;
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
        yield* scrobbles.markOutboxError(entry.playId, entry.service, result.failure);
        failed += 1;
      }
    }
    return { delivered, failed };
  });
