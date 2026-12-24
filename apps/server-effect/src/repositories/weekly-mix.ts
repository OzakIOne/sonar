import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { dislikedTracks } from "./disliked-tracks.ts";

const TrackSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  artistNames: Schema.Array(Schema.String),
  coverId: Schema.NullOr(Schema.String),
  durationMs: Schema.Int,
});

const MixRow = Schema.Struct({
  has_signal: Schema.Literals([0, 1]),
  items: Schema.fromJsonString(Schema.Array(TrackSummary)),
});

type TimestampColumn = "played_at" | "added_at";

// SQLite rounds timestamps to milliseconds. Normalize whole seconds separately so the
// original decimal fraction still decides ties and sides of a midnight boundary.
const utcKey = (sql: SqlClient.SqlClient, column: TimestampColumn) => {
  const timestamp = sql(column);
  const zoneLength = sql`CASE WHEN upper(substr(${timestamp}, -1)) = 'Z' THEN 1 ELSE 6 END`;
  const fraction = sql`substr(${timestamp}, 21, length(${timestamp}) - 20 - (${zoneLength}))`;
  return sql`CASE
    WHEN substr(${timestamp}, 20, 1) = '.' AND (${fraction} = '' OR ${fraction} GLOB '*[^0-9]*') THEN NULL
    ELSE strftime('%Y-%m-%dT%H:%M:%S', substr(${timestamp}, 1, 10) || 'T' ||
      substr(${timestamp}, 12, 8) || upper(substr(${timestamp}, -(${zoneLength})))) || '.' ||
      CASE WHEN substr(${timestamp}, 20, 1) = '.' THEN rtrim(${fraction}, '0') ELSE '' END
    END`;
};

const listenedTagPairs = (sql: SqlClient.SqlClient) => sql`
  SELECT scope.track_id, track_tags.tag_id FROM listened AS scope
  CROSS JOIN track_tags ON track_tags.track_id = scope.track_id
  UNION
  SELECT scope.track_id, album_tags.tag_id FROM listened AS scope
  CROSS JOIN tracks ON tracks.id = scope.track_id
  CROSS JOIN album_tags ON album_tags.album_id = tracks.album_id
  UNION
  SELECT scope.track_id, artist_tags.tag_id FROM listened AS scope
  CROSS JOIN track_artists ON track_artists.track_id = scope.track_id
  CROSS JOIN artist_tags ON artist_tags.artist_id = track_artists.artist_id`;

const candidateTagPairs = (sql: SqlClient.SqlClient) => sql`
  SELECT scope.track_id, track_tags.tag_id FROM candidates AS scope
  CROSS JOIN track_tags ON track_tags.track_id = scope.track_id
  WHERE track_tags.tag_id IN (SELECT tag_id FROM profile)
  UNION
  SELECT scope.track_id, album_tags.tag_id FROM candidates AS scope
  CROSS JOIN tracks ON tracks.id = scope.track_id
  CROSS JOIN album_tags ON album_tags.album_id = tracks.album_id
  WHERE album_tags.tag_id IN (SELECT tag_id FROM profile)
  UNION
  SELECT scope.track_id, artist_tags.tag_id FROM candidates AS scope
  CROSS JOIN track_artists ON track_artists.track_id = scope.track_id
  CROSS JOIN artist_tags ON artist_tags.artist_id = track_artists.artist_id
  WHERE artist_tags.tag_id IN (SELECT tag_id FROM profile)`;

export const readWeeklyMix = Effect.fn("WeeklyMixRepository.read")(function* (input: {
  readonly userId: string;
  readonly profileFrom: string;
  readonly exclusionFrom: string;
  readonly weekStart: string;
  readonly earliestProfileDay: string;
  readonly safeCatalogueDay: string;
  readonly latestDay: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const playInstant = utcKey(sql, "played_at");
  const addedInstant = utcKey(sql, "added_at");
  const candidateLimit = 2000;
  const rows = yield* sql`
    WITH account_plays AS MATERIALIZED (
      SELECT id, track_id, duration_played_ms, ${playInstant} AS instant
      FROM plays INDEXED BY plays_user
      WHERE user_id = ${input.userId}
        AND played_at >= ${input.earliestProfileDay} AND played_at < ${input.latestDay}
        AND instant >= ${input.profileFrom} AND instant < ${input.weekStart}
    ),
    disliked AS MATERIALIZED (${dislikedTracks({ sql, userId: input.userId })}),
    sample AS (
      SELECT p.track_id FROM account_plays p
      CROSS JOIN tracks t ON t.id = p.track_id
      WHERE p.duration_played_ms >= min(240000, t.duration_ms / 2)
        AND p.track_id NOT IN (SELECT track_id FROM disliked)
      ORDER BY p.instant DESC, p.id DESC
      LIMIT 1000
    ),
    listened AS MATERIALIZED (SELECT DISTINCT track_id FROM sample),
    loved AS MATERIALIZED (
      SELECT track_id FROM track_ratings WHERE user_id = ${input.userId} AND rating >= 4
    ),
    listened_tags AS (${listenedTagPairs(sql)}),
    profile AS MATERIALIZED (
      SELECT lt.tag_id,
        sum(CASE WHEN lt.track_id IN (SELECT track_id FROM loved) THEN 2 ELSE 1 END) AS weight FROM listened_tags lt
      JOIN tags ON tags.id = lt.tag_id AND tags.hidden = 0
      JOIN facets ON facets.id = tags.facet_id AND facets.key IN ('genre', 'mood')
      GROUP BY lt.tag_id
      ORDER BY weight DESC, lt.tag_id ASC
      LIMIT 12
    ),
    safe_sample AS (
      SELECT added_at FROM tracks INDEXED BY tracks_added
      WHERE EXISTS (SELECT 1 FROM profile) AND missing = 0 AND added_at < ${input.safeCatalogueDay}
        AND ${addedInstant} IS NOT NULL AND id NOT IN (SELECT track_id FROM disliked)
      ORDER BY added_at DESC
      LIMIT ${candidateLimit}
    ),
    cutoff AS (
      SELECT CASE WHEN count(*) = ${candidateLimit}
        THEN date(substr(min(added_at), 1, 10), '-2 days') END AS day
      FROM safe_sample
    ),
    candidates AS MATERIALIZED (
      SELECT id AS track_id, ${addedInstant} AS instant FROM tracks INDEXED BY tracks_added
      WHERE EXISTS (SELECT 1 FROM profile) AND missing = 0
        AND added_at >= coalesce((SELECT day FROM cutoff), '0000-01-01')
        AND added_at < ${input.latestDay} AND instant < ${input.weekStart}
        AND id NOT IN (SELECT track_id FROM disliked)
      ORDER BY instant DESC, id ASC
      LIMIT ${candidateLimit}
    ),
    recent AS (
      SELECT DISTINCT track_id FROM account_plays WHERE instant >= ${input.exclusionFrom}
    ),
    candidate_tags AS (${candidateTagPairs(sql)}),
    ranked AS (
      SELECT ct.track_id, sum(profile.weight) AS score FROM candidate_tags ct
      JOIN profile ON profile.tag_id = ct.tag_id
      WHERE ct.track_id NOT IN (SELECT track_id FROM recent)
      GROUP BY ct.track_id
      ORDER BY score DESC, ct.track_id ASC
      LIMIT 30
    )
    SELECT EXISTS (SELECT 1 FROM profile) AS has_signal,
      json_group_array(json_object(
        'id', t.id, 'title', t.title, 'coverId', albums.cover_id, 'durationMs', t.duration_ms,
        'artistNames', json((SELECT json_group_array(artists.name ORDER BY ta.position, ta.artist_id)
          FROM track_artists ta JOIN artists ON artists.id = ta.artist_id WHERE ta.track_id = t.id))
      ) ORDER BY ranked.score DESC, t.id ASC) AS items
    FROM ranked JOIN tracks t ON t.id = ranked.track_id
    LEFT JOIN albums ON albums.id = t.album_id`;
  return yield* Schema.decodeUnknownEffect(MixRow)(rows[0]);
});
