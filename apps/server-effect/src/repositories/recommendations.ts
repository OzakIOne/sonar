import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRows } from "../db/decode.ts";
import { dislikedTracks } from "./disliked-tracks.ts";

const artistNames = (sql: SqlClient.SqlClient) => sql`
  (SELECT json_group_array(artists.name ORDER BY ta.position, ta.artist_id)
   FROM track_artists ta JOIN artists ON artists.id = ta.artist_id
   WHERE ta.track_id = t.id)`;

const SummaryRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  duration_ms: Schema.Number,
  cover_id: Schema.NullOr(Schema.String),
  artist_names: Schema.fromJsonString(Schema.Array(Schema.String)),
});

const MbidRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  duration_ms: Schema.Number,
  cover_id: Schema.NullOr(Schema.String),
  artist_names: Schema.fromJsonString(Schema.Array(Schema.String)),
  mbid: Schema.String,
});

const MatchedRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  duration_ms: Schema.Number,
  cover_id: Schema.NullOr(Schema.String),
  artist_names: Schema.fromJsonString(Schema.Array(Schema.String)),
  wanted_title: Schema.String,
  wanted_artist: Schema.String,
});

const SeedRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  mbid: Schema.String,
  plays: Schema.Number,
});

export interface LocalTrack {
  readonly id: string;
  readonly title: string;
  readonly artistNames: ReadonlyArray<string>;
  readonly coverId: string | null;
  readonly durationMs: number;
}

export interface SimilaritySeed {
  readonly trackId: string;
  readonly title: string;
  readonly recordingMbid: string;
}

const toLocalTrack = (row: typeof SummaryRow.Type): LocalTrack => ({
  id: row.id,
  title: row.title,
  artistNames: row.artist_names,
  coverId: row.cover_id,
  durationMs: row.duration_ms,
});

/** Owned, present tracks whose MusicBrainz recording ID is one of `mbids`. */
export const tracksByMbid = (mbids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if (mbids.length === 0) return new Map<string, LocalTrack>();
    const rows = yield* sql`
      SELECT t.id, t.title, t.duration_ms, al.cover_id, ${artistNames(sql)} AS artist_names, t.mbid
      FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
      WHERE t.missing = 0 AND t.mbid IN (SELECT value FROM json_each(${JSON.stringify(mbids)}))
      ORDER BY t.mbid, t.id`;
    const decoded = yield* decodeRows(MbidRow, rows);
    const found = new Map<string, LocalTrack>();
    for (const row of decoded) {
      if (!found.has(row.mbid)) found.set(row.mbid, toLocalTrack(row));
    }
    return found;
  });

/**
 * Owned, present tracks matching one of the wanted title and artist pairs. Both sides are
 * compared with `lower(trim(...))`: SQLite folds neither accents nor inner spaces, so the
 * caller applies the same normalization, no more and no less.
 */
export const tracksByIdentity = (
  pairs: ReadonlyArray<{ readonly title: string; readonly artist: string }>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if (pairs.length === 0) return new Map<string, LocalTrack>();
    const rows = yield* sql`
      WITH wanted AS MATERIALIZED (
        SELECT json_extract(value, '$.title') AS title, json_extract(value, '$.artist') AS artist
        FROM json_each(${JSON.stringify(pairs)})
      )
      SELECT t.id, t.title, t.duration_ms, al.cover_id, ${artistNames(sql)} AS artist_names,
        w.title AS wanted_title, w.artist AS wanted_artist
      FROM wanted w
      JOIN tracks t ON t.missing = 0 AND lower(trim(t.title)) = lower(trim(w.title))
      LEFT JOIN albums al ON al.id = t.album_id
      WHERE EXISTS (
        SELECT 1 FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
        WHERE ta.track_id = t.id AND lower(trim(a.name)) = lower(trim(w.artist))
      )
      ORDER BY w.title, w.artist, t.id`;
    const decoded = yield* decodeRows(MatchedRow, rows);
    const found = new Map<string, LocalTrack>();
    for (const row of decoded) {
      const key = identityKey({ title: row.wanted_title, artist: row.wanted_artist });
      if (!found.has(key)) found.set(key, toLocalTrack(row));
    }
    return found;
  });

export const identityKey = (input: { readonly title: string; readonly artist: string }): string =>
  `${normalizeIdentity(input.title)}\u0000${normalizeIdentity(input.artist)}`;

export const normalizeIdentity = (value: string): string => value.trim().toLowerCase();

/**
 * Most played owned tracks of the account that carry a recording ID, best first. They seed
 * similarity lookups, so a track without an ID cannot serve.
 */
export const similaritySeeds = (input: { readonly userId: string; readonly limit: number }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT t.id, t.title, t.mbid, count(p.id) AS plays
      FROM plays p JOIN tracks t ON t.id = p.track_id
      WHERE p.user_id = ${input.userId} AND t.missing = 0 AND t.mbid IS NOT NULL
        AND t.id NOT IN (${dislikedTracks({ sql, userId: input.userId })})
      GROUP BY t.id, t.title, t.mbid
      ORDER BY plays DESC, t.id ASC
      LIMIT ${input.limit}`;
    const decoded = yield* decodeRows(SeedRow, rows);
    return decoded.map((row): SimilaritySeed => ({
      trackId: row.id,
      title: row.title,
      recordingMbid: row.mbid,
    }));
  });

export const dislikedTrackIds = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ track_id: string }>`${dislikedTracks({ sql, userId })}`;
    return new Set(rows.map((row) => row.track_id));
  });

export const recentTrackIds = (input: { readonly userId: string; readonly from: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ track_id: string }>`
      SELECT DISTINCT track_id FROM plays
      WHERE user_id = ${input.userId} AND played_at >= ${input.from}`;
    return new Set(rows.map((row) => row.track_id));
  });
