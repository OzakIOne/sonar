import { createHash } from "node:crypto";
import { Effect } from "effect";
import { httpError } from "../http/problem.ts";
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
}

export const scrobblingStatus = (userId: string, _secret: string) =>
  Effect.gen(function* () {
    const settings = yield* scrobbles.readSettings(userId);
    const pending = yield* scrobbles.pendingCount(userId);
    const lastDelivered = yield* scrobbles.lastDeliveredAt(userId);
    if (settings._tag === "None") {
      return {
        enabled: false,
        lastfmConnected: false,
        lastfmUsername: null,
        listenbrainzConnected: false,
        listenbrainzUsername: null,
        pendingScrobbles: pending,
        lastDeliveredAt: lastDelivered,
      } satisfies ScrobblingStatus;
    }
    const row = settings.value;
    return {
      enabled: row.scrobble_lastfm === 1 || row.scrobble_listenbrainz === 1,
      lastfmConnected: row.lastfm_session_enc !== null,
      lastfmUsername: row.lastfm_username,
      listenbrainzConnected: row.listenbrainz_token_enc !== null,
      listenbrainzUsername: null,
      pendingScrobbles: pending,
      lastDeliveredAt: lastDelivered,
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
        return yield* Effect.fail(httpError(422, "invalid_body", "Token must not be empty"));
      }
      yield* scrobbles.writeSettings(input.userId, {
        lastfm: input.enabled === undefined ? undefined : input.enabled ? 1 : 0,
        listenbrainz: input.enabled === undefined ? undefined : input.enabled ? 1 : 0,
        listenbrainzTokenEnc: encryptSecret(input.secret, input.listenbrainzToken),
        lastfmSessionEnc: undefined,
        lastfmUsername: undefined,
      });
    } else if (input.listenbrainzToken === null) {
      yield* scrobbles.writeSettings(input.userId, {
        lastfm: input.enabled === undefined ? undefined : input.enabled ? 1 : 0,
        listenbrainz: input.enabled === undefined ? undefined : input.enabled ? 1 : 0,
        listenbrainzTokenEnc: null,
        lastfmSessionEnc: undefined,
        lastfmUsername: undefined,
      });
    } else if (input.enabled !== undefined) {
      yield* scrobbles.writeSettings(input.userId, {
        lastfm: input.enabled ? 1 : 0,
        listenbrainz: input.enabled ? 1 : 0,
        listenbrainzTokenEnc: undefined,
        lastfmSessionEnc: undefined,
        lastfmUsername: undefined,
      });
    }
    return yield* scrobblingStatus(input.userId, input.secret);
  });

export const recordScrobble = (input: {
  readonly userId: string;
  readonly secret: string;
  readonly trackId: string;
  readonly playedAt: string;
  readonly durationPlayedMs: number;
  readonly source: "web" | "pwa" | "api";
}) =>
  Effect.gen(function* () {
    const track = yield* scrobbles.getTrackInfo(input.trackId);
    if (track._tag === "None") {
      return yield* Effect.fail(httpError(404, "track_not_found", "Unknown track"));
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
        httpError(422, "below_threshold", "Play did not reach the scrobble threshold"),
      );
    }
    const settings = yield* scrobbles.readSettings(input.userId);
    const services: Array<"lastfm" | "listenbrainz"> = [];
    if (settings._tag === "Some") {
      if (settings.value.scrobble_lastfm === 1 && settings.value.lastfm_session_enc !== null) {
        services.push("lastfm");
      }
      if (
        settings.value.scrobble_listenbrainz === 1 &&
        settings.value.listenbrainz_token_enc !== null
      ) {
        services.push("listenbrainz");
      }
    }
    yield* scrobbles.queueOutbox(play.id, services);
    return { play, queued: services.length };
  });

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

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

const lastfmCall = (
  params: Readonly<Record<string, string>>,
  apiKey: string,
  sharedSecret: string,
): Promise<Record<string, unknown>> => {
  const payload = {
    ...params,
    api_key: apiKey,
    format: "json",
    api_sig: lastfmSignature({ ...params, api_key: apiKey }, sharedSecret),
  };
  return fetch("https://ws.audioscrobbler.com/2.0/", {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(payload).toString(),
  }).then(async (response) => {
    const body = (await response.json()) as Record<string, unknown>;
    if (!response.ok || typeof body["error"] === "number") {
      throw new Error(asString(body["message"]) || `Last.fm error ${response.status}`);
    }
    return body;
  });
};

export const lastfmAuthorizeUrl = (input: {
  readonly apiKey: string | undefined;
  readonly sharedSecret: string | undefined;
}) =>
  Effect.gen(function* () {
    if (input.apiKey === undefined || input.sharedSecret === undefined) {
      return yield* Effect.fail(
        httpError(503, "lastfm_not_configured", "Last.fm API keys are missing"),
      );
    }
    const body = yield* Effect.tryPromise({
      try: () =>
        lastfmCall(
          { method: "auth.getToken" },
          input.apiKey as string,
          input.sharedSecret as string,
        ),
      catch: () => httpError(502, "lastfm_unavailable", "Last.fm did not return a token"),
    });
    const token = asString(body["token"]);
    if (token.length === 0) {
      return yield* Effect.fail(
        httpError(502, "lastfm_unavailable", "Last.fm returned an empty token"),
      );
    }
    return { url: `https://www.last.fm/api/auth/?api_key=${input.apiKey}&token=${token}` };
  });

export const lastfmFinish = (input: {
  readonly userId: string;
  readonly secret: string;
  readonly apiKey: string | undefined;
  readonly sharedSecret: string | undefined;
  readonly token: string;
}) =>
  Effect.gen(function* () {
    if (input.apiKey === undefined || input.sharedSecret === undefined) {
      return yield* Effect.fail(
        httpError(503, "lastfm_not_configured", "Last.fm API keys are missing"),
      );
    }
    const body = yield* Effect.tryPromise({
      try: () =>
        lastfmCall(
          { method: "auth.getSession", token: input.token },
          input.apiKey as string,
          input.sharedSecret as string,
        ),
      catch: () => httpError(502, "lastfm_unavailable", "Last.fm session exchange failed"),
    });
    const session = body["session"];
    const sessionKey =
      typeof session === "object" && session !== null && "key" in session
        ? asString((session as { key?: unknown }).key)
        : "";
    const username =
      typeof session === "object" && session !== null && "name" in session
        ? asString((session as { name?: unknown }).name)
        : "";
    if (sessionKey.length === 0) {
      return yield* Effect.fail(
        httpError(502, "lastfm_unavailable", "Last.fm returned no session"),
      );
    }
    yield* scrobbles.writeSettings(input.userId, {
      lastfm: 1,
      listenbrainz: undefined,
      listenbrainzTokenEnc: undefined,
      lastfmSessionEnc: encryptSecret(input.secret, sessionKey),
      lastfmUsername: username,
    });
    return yield* scrobblingStatus(input.userId, input.secret);
  });

export const lastfmDisconnect = (userId: string) =>
  Effect.gen(function* () {
    yield* scrobbles.writeSettings(userId, {
      lastfm: 0,
      listenbrainz: undefined,
      listenbrainzTokenEnc: undefined,
      lastfmSessionEnc: null,
      lastfmUsername: null,
    });
  });
