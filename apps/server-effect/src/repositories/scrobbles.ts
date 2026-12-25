import type { PlaySource } from "@sonar/contract/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso, uuidv7 } from "../ids.ts";

export interface ScrobbleSettings {
  readonly lastfmEnabled: boolean;
  readonly listenbrainzEnabled: boolean;
  readonly listenbrainzTokenEnc: string | null;
  readonly listenbrainzUsername: string | null;
  readonly lastfmSessionEnc: string | null;
  readonly lastfmUsername: string | null;
}

const SettingsRowSchema = Schema.Struct({
  scrobble_lastfm: Schema.Number,
  scrobble_listenbrainz: Schema.Number,
  listenbrainz_token_enc: Schema.NullOr(Schema.String),
  listenbrainz_username: Schema.NullOr(Schema.String),
  lastfm_session_enc: Schema.NullOr(Schema.String),
  lastfm_username: Schema.NullOr(Schema.String),
});

const PendingRowSchema = Schema.Struct({
  play_id: Schema.String,
  service: Schema.String,
  attempts: Schema.Number,
  played_at: Schema.String,
  title: Schema.String,
  album_title: Schema.NullOr(Schema.String),
  artist: Schema.NullOr(Schema.String),
  duration_ms: Schema.Number,
  recording_mbid: Schema.NullOr(Schema.String),
  release_mbid: Schema.NullOr(Schema.String),
  artist_mbids: Schema.NullOr(Schema.fromJsonString(Schema.Array(Schema.String))),
  next_attempt_at: Schema.NullOr(Schema.String),
});

export interface Play {
  readonly id: string;
  readonly userId: string;
  readonly trackId: string;
  readonly playedAt: string;
  readonly durationPlayedMs: number;
  readonly source: PlaySource;
  readonly scrobbled: boolean;
}

export interface TrackInfo {
  readonly id: string;
  readonly title: string;
  readonly durationMs: number;
  readonly artist: string;
  readonly album: string | null;
}

export const getTrackInfo = (trackId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      id: string;
      title: string;
      duration_ms: number;
      album_title: string | null;
      artist: string | null;
    }>`
      SELECT t.id, t.title, t.duration_ms, al.title AS album_title,
        (SELECT MIN(a.name) FROM track_artists ta JOIN artists a ON a.id = ta.artist_id WHERE ta.track_id = t.id) AS artist
      FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
      WHERE t.id = ${trackId}`;
    const row = rows[0];
    if (row === undefined) return Option.none<TrackInfo>();
    return Option.some({
      id: row.id,
      title: row.title,
      durationMs: row.duration_ms,
      artist: row.artist ?? "Unknown Artist",
      album: row.album_title,
    });
  });

export const insertPlay = (input: {
  readonly userId: string;
  readonly trackId: string;
  readonly playedAt: string;
  readonly durationPlayedMs: number;
  readonly source: "web" | "pwa" | "api";
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = uuidv7();
    yield* sql`
      INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source, scrobbled, created_at)
      VALUES (${id}, ${input.userId}, ${input.trackId}, ${input.playedAt}, ${input.durationPlayedMs},
        ${input.source}, 0, ${nowIso()})`;
    return {
      id,
      userId: input.userId,
      trackId: input.trackId,
      playedAt: input.playedAt,
      durationPlayedMs: input.durationPlayedMs,
      source: input.source,
      scrobbled: false,
    } satisfies Play;
  });

export const listPlays = (input: {
  readonly userId: string;
  readonly trackId: string | undefined;
  readonly from: string | undefined;
  readonly to: string | undefined;
  readonly sort: string;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const direction = input.sort === "playedAt" ? "ASC" : "DESC";
    const rows = yield* sql<{
      id: string;
      user_id: string;
      track_id: string;
      played_at: string;
      duration_played_ms: number;
      source: "web" | "pwa" | "api";
      scrobbled: number;
    }>`
      SELECT id, user_id, track_id, played_at, duration_played_ms, source, scrobbled
      FROM plays WHERE user_id = ${input.userId}
        AND (${input.trackId ?? null} IS NULL OR track_id = ${input.trackId ?? null})
        AND (${input.from ?? null} IS NULL OR played_at >= ${input.from ?? null})
        AND (${input.to ?? null} IS NULL OR played_at <= ${input.to ?? null})
      ORDER BY played_at ${sql.unsafe(direction)}, id ${sql.unsafe(direction)}
      LIMIT ${input.limit} OFFSET ${input.offset}`;
    const total = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM plays WHERE user_id = ${input.userId}
        AND (${input.trackId ?? null} IS NULL OR track_id = ${input.trackId ?? null})
        AND (${input.from ?? null} IS NULL OR played_at >= ${input.from ?? null})
        AND (${input.to ?? null} IS NULL OR played_at <= ${input.to ?? null})`;
    return {
      items: rows.map((row) => ({
        id: row.id,
        userId: row.user_id,
        trackId: row.track_id,
        playedAt: row.played_at,
        durationPlayedMs: row.duration_played_ms,
        source: row.source,
        scrobbled: row.scrobbled === 1,
      })),
      total: total[0]?.total ?? 0,
      limit: input.limit,
      offset: input.offset,
    };
  });

export const queueOutbox = (playId: string, services: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (services.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    for (const service of services) {
      yield* sql`
        INSERT OR IGNORE INTO scrobble_outbox (play_id, service, attempts, next_attempt_at)
        VALUES (${playId}, ${service}, 0, ${nowIso()})`;
    }
  });

export const pendingCount = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM scrobble_outbox o
      JOIN plays p ON p.id = o.play_id
      WHERE p.user_id = ${userId} AND o.delivered_at IS NULL`;
    return rows[0]?.total ?? 0;
  });

export const lastDeliveredAt = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ delivered_at: string | null }>`
      SELECT MAX(o.delivered_at) AS delivered_at FROM scrobble_outbox o
      JOIN plays p ON p.id = o.play_id WHERE p.user_id = ${userId}`;
    return rows[0]?.delivered_at ?? null;
  });

export const lastOutboxError = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ last_error: string | null }>`
      SELECT o.last_error FROM scrobble_outbox o
      JOIN plays p ON p.id = o.play_id
      WHERE p.user_id = ${userId} AND o.delivered_at IS NULL AND o.last_error IS NOT NULL
      ORDER BY p.played_at DESC, o.play_id DESC LIMIT 1`;
    return rows[0]?.last_error ?? null;
  });

export const resetRetrySchedule = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE scrobble_outbox SET next_attempt_at = ${nowIso()}
      WHERE delivered_at IS NULL AND last_error IS NOT NULL
        AND play_id IN (SELECT id FROM plays WHERE user_id = ${userId})`;
  });

export const readSettings = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT scrobble_lastfm, scrobble_listenbrainz, listenbrainz_token_enc, listenbrainz_username,
        lastfm_session_enc, lastfm_username
      FROM user_settings WHERE user_id = ${userId}`;
    const row = yield* decodeRowOption(SettingsRowSchema, rows[0]);
    return Option.map(row, (value): ScrobbleSettings => ({
      lastfmEnabled: value.scrobble_lastfm === 1,
      listenbrainzEnabled: value.scrobble_listenbrainz === 1,
      listenbrainzTokenEnc: value.listenbrainz_token_enc,
      listenbrainzUsername: value.listenbrainz_username,
      lastfmSessionEnc: value.lastfm_session_enc,
      lastfmUsername: value.lastfm_username,
    }));
  });

export const ensureSettings = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT OR IGNORE INTO user_settings (user_id, updated_at) VALUES (${userId}, ${nowIso()})`;
  });

export const writeSettings = (
  userId: string,
  input: {
    readonly lastfm: boolean | undefined;
    readonly listenbrainz: boolean | undefined;
    readonly listenbrainzTokenEnc: string | null | undefined;
    readonly listenbrainzUsername: string | null | undefined;
    readonly lastfmSessionEnc: string | null | undefined;
    readonly lastfmUsername: string | null | undefined;
  },
) =>
  Effect.gen(function* () {
    yield* ensureSettings(userId);
    const current = yield* readSettings(userId);
    const base: ScrobbleSettings =
      current._tag === "Some"
        ? current.value
        : {
            lastfmEnabled: false,
            listenbrainzEnabled: false,
            listenbrainzTokenEnc: null,
            listenbrainzUsername: null,
            lastfmSessionEnc: null,
            lastfmUsername: null,
          };
    const lastfm = (input.lastfm ?? base.lastfmEnabled) ? 1 : 0;
    const listenbrainz = (input.listenbrainz ?? base.listenbrainzEnabled) ? 1 : 0;
    const tokenEnc =
      input.listenbrainzTokenEnc === undefined
        ? base.listenbrainzTokenEnc
        : input.listenbrainzTokenEnc;
    const listenbrainzUsername =
      input.listenbrainzUsername === undefined
        ? base.listenbrainzUsername
        : input.listenbrainzUsername;
    const sessionEnc =
      input.lastfmSessionEnc === undefined ? base.lastfmSessionEnc : input.lastfmSessionEnc;
    const username =
      input.lastfmUsername === undefined ? base.lastfmUsername : input.lastfmUsername;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE user_settings SET
        scrobble_lastfm = ${lastfm},
        scrobble_listenbrainz = ${listenbrainz},
        listenbrainz_token_enc = ${tokenEnc},
        listenbrainz_username = ${listenbrainzUsername},
        lastfm_session_enc = ${sessionEnc},
        lastfm_username = ${username},
        updated_at = ${nowIso()}
      WHERE user_id = ${userId}`;
  });

/**
 * Stores the ListenBrainz account name read from a token, unless the account linked another
 * token or unlinked in the meantime: the name must describe the token stored beside it.
 */
export const rememberListenbrainzUsername = (input: {
  readonly userId: string;
  readonly tokenEnc: string;
  readonly username: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE user_settings
      SET listenbrainz_username = ${input.username}, updated_at = ${nowIso()}
      WHERE user_id = ${input.userId} AND listenbrainz_token_enc = ${input.tokenEnc}`;
  });

export interface PendingScrobble {
  readonly playId: string;
  readonly service: string;
  readonly attempts: number;
  readonly playedAt: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string | null;
  readonly durationMs: number;
  readonly recordingMbid: string | null;
  readonly releaseMbid: string | null;
  readonly artistMbids: ReadonlyArray<string>;
}

export const pendingOutbox = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rawRows = yield* sql`
      WITH due AS (
        SELECT q.play_id, q.service, q.attempts, q.next_attempt_at,
               ROW_NUMBER() OVER (PARTITION BY q.service ORDER BY w.played_at) AS place
        FROM scrobble_outbox q
        JOIN plays w ON w.id = q.play_id
        WHERE w.user_id = ${userId} AND q.delivered_at IS NULL
          AND (q.next_attempt_at IS NULL OR q.next_attempt_at <= ${nowIso()})
      )
      SELECT o.play_id, o.service, o.attempts, o.next_attempt_at,
             p.played_at, t.title, t.duration_ms, t.mbid AS recording_mbid,
             al.title AS album_title, al.mbid AS release_mbid,
             (SELECT json_group_array(a.mbid ORDER BY ta.position, ta.artist_id)
              FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
              WHERE ta.track_id = t.id AND a.mbid IS NOT NULL) AS artist_mbids,
             (SELECT MIN(a.name) FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
              WHERE ta.track_id = t.id) AS artist
      FROM due o
      JOIN plays p ON p.id = o.play_id
      JOIN tracks t ON t.id = p.track_id
      LEFT JOIN albums al ON al.id = t.album_id
      WHERE o.place <= 50
      ORDER BY p.played_at ASC`;
    const rows = yield* decodeRows(PendingRowSchema, rawRows);
    return rows.map((row): PendingScrobble => ({
      playId: row.play_id,
      service: row.service,
      attempts: row.attempts,
      playedAt: row.played_at,
      title: row.title,
      artist: row.artist ?? "Unknown Artist",
      album: row.album_title,
      durationMs: row.duration_ms,
      recordingMbid: row.recording_mbid,
      releaseMbid: row.release_mbid,
      artistMbids: row.artist_mbids ?? [],
    }));
  });

export const claimOutbox = (playId: string, service: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const claimed = yield* sql`
      UPDATE scrobble_outbox SET attempts = attempts + 1, last_error = NULL,
        next_attempt_at = ${new Date(Date.now() + 5 * 60 * 1000).toISOString().replace(".000Z", "Z")}
      WHERE play_id = ${playId} AND service = ${service} AND delivered_at IS NULL
        AND (next_attempt_at IS NULL OR next_attempt_at <= ${nowIso()})
      RETURNING play_id`;
    return claimed.length > 0;
  });

export const markOutboxDelivered = (playId: string, service: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE scrobble_outbox SET delivered_at = ${nowIso()}, last_error = NULL
      WHERE play_id = ${playId} AND service = ${service}`;
    yield* sql`UPDATE plays SET scrobbled = 1 WHERE id = ${playId}`;
  });

export const markOutboxError = (input: {
  readonly playId: string;
  readonly service: string;
  readonly message: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE scrobble_outbox SET last_error = ${input.message} WHERE play_id = ${input.playId} AND service = ${input.service}`;
  });
