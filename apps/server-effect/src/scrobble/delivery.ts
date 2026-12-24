import { Array as Arr, Effect, Option, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { withStoredIntegrations } from "../auth/integration-settings.ts";
import { outboundUserAgent, type ServerConfigShape } from "../auth/server-config.ts";
import type { ScrobblerFailed, ScrobblerHost } from "../plugins/scrobbler-host.ts";
import {
  listScrobbleConnections,
  type ScrobbleConnection,
} from "../repositories/scrobble-connections.ts";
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
  yield* Effect.gen(function* () {
    const response = yield* client.execute(request);
    const refused = () =>
      new ScrobbleDeliveryError({ service: "lastfm", message: `lastfm ${response.status}` });
    const parsed = yield* response.json.pipe(Effect.mapError(refused));
    if (
      response.status < 200 ||
      response.status >= 300 ||
      Option.isSome(decodeLastfmError(parsed))
    ) {
      return yield* Effect.fail(refused());
    }
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.mapError((error) =>
      error._tag === "ScrobbleDeliveryError"
        ? error
        : new ScrobbleDeliveryError({ service: "lastfm", message: error.message }),
    ),
  );
});

const CredentialsJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const decodeCredentials = Schema.decodeUnknownOption(CredentialsJson);

type Sender = (
  entry: scrobbles.PendingScrobble,
) => Effect.Effect<void, ScrobbleDeliveryError | ScrobblerFailed, HttpClient.HttpClient>;

const coreSenders = (input: {
  readonly config: ServerConfigShape;
  readonly settings: scrobbles.ScrobbleSettings;
}): ReadonlyMap<string, Sender> => {
  const { config, settings } = input;
  const senders = new Map<string, Sender>();
  const listenbrainzToken =
    settings.listenbrainzTokenEnc === null
      ? null
      : decryptSecret(config.secret, settings.listenbrainzTokenEnc);
  if (listenbrainzToken !== null) {
    senders.set("listenbrainz", (pending) =>
      listenbrainzSubmit({
        baseUrl: config.listenbrainzApiUrl,
        token: listenbrainzToken,
        userAgent: outboundUserAgent(config),
        version: config.version,
        pending,
      }),
    );
  }
  const sessionKey =
    settings.lastfmSessionEnc === null
      ? null
      : decryptSecret(config.secret, settings.lastfmSessionEnc);
  const { lastfmApiKey: apiKey, lastfmSharedSecret: sharedSecret } = config;
  if (sessionKey !== null && apiKey !== undefined && sharedSecret !== undefined) {
    senders.set("lastfm", (pending) =>
      lastfmScrobble({ baseUrl: config.lastfmApiUrl, apiKey, sharedSecret, sessionKey, pending }),
    );
  }
  return senders;
};

const pluginSenders = (input: {
  readonly config: ServerConfigShape;
  readonly scrobblers: ScrobblerHost;
  readonly connections: ReadonlyArray<ScrobbleConnection>;
}): ReadonlyMap<string, Sender> =>
  new Map(
    input.connections.flatMap((connection): ReadonlyArray<readonly [string, Sender]> => {
      const credentials = decodeCredentials(
        decryptSecret(input.config.secret, connection.credentialsEnc),
      );
      if (Option.isNone(credentials)) return [];
      return [
        [
          connection.service,
          (pending) =>
            input.scrobblers.submit({
              service: connection.service,
              credentials: credentials.value,
              address: connection.address,
              version: input.config.version,
              scrobble: {
                playedAt: pending.playedAt,
                title: pending.title,
                artist: pending.artist,
                album: pending.album,
                durationMs: pending.durationMs,
                recordingMbid: pending.recordingMbid,
                releaseMbid: pending.releaseMbid,
                artistMbids: pending.artistMbids,
              },
            }),
        ],
      ];
    }),
  );

const deliverEntry = Effect.fn("Scrobble.deliverEntry")(function* (input: {
  readonly entry: scrobbles.PendingScrobble;
  readonly send: Sender | undefined;
}) {
  const { entry, send } = input;
  const claimed = yield* scrobbles.claimOutbox(entry.playId, entry.service);
  if (!claimed) return { delivered: 0, failed: 0 };
  if (send === undefined) {
    yield* scrobbles.markOutboxError({
      playId: entry.playId,
      service: entry.service,
      message: "service unavailable",
    });
    return { delivered: 0, failed: 1 };
  }
  const result = yield* Effect.result(send(entry));
  if (result._tag === "Success") {
    yield* scrobbles.markOutboxDelivered(entry.playId, entry.service);
    return { delivered: 1, failed: 0 };
  }
  yield* scrobbles.markOutboxError({
    playId: entry.playId,
    service: entry.service,
    message: result.failure.message,
  });
  return { delivered: 0, failed: 1 };
});

export const deliverForUser = Effect.fn("Scrobble.deliverForUser")(function* (input: {
  readonly userId: string;
  readonly config: ServerConfigShape;
  readonly scrobblers: ScrobblerHost;
}) {
  if (input.config.scrobbleOffline) return { delivered: 0, failed: 0 };
  const settings = yield* scrobbles.readSettings(input.userId);
  if (settings._tag === "None") return { delivered: 0, failed: 0 };
  const config = yield* withStoredIntegrations(input.config);
  const connections = yield* listScrobbleConnections(input.userId);
  const senders = new Map([
    ...coreSenders({ config, settings: settings.value }),
    ...pluginSenders({
      config: input.config,
      scrobblers: input.scrobblers,
      connections,
    }),
  ]);
  const pending = yield* scrobbles.pendingOutbox(input.userId);
  const byService = Object.entries(Arr.groupBy(pending, (entry) => entry.service));
  const results = yield* Effect.forEach(
    byService,
    ([service, entries]) =>
      Effect.forEach(entries, (entry) => deliverEntry({ entry, send: senders.get(service) })),
    { concurrency: "unbounded" },
  );
  const outcomes = results.flat();
  return {
    delivered: outcomes.reduce((total, outcome) => total + outcome.delivered, 0),
    failed: outcomes.reduce((total, outcome) => total + outcome.failed, 0),
  };
});
