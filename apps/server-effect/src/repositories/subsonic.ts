import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso } from "../ids.ts";
import type { SqlParameter } from "../db/sql-parameter.ts";
import { albumShown, artistShown, trackShown } from "./track-visibility.ts";

export type AlbumListOrder =
  | "newest"
  | "random"
  | "frequent"
  | "recent"
  | "name"
  | "artist"
  | "starred"
  | "highest"
  | "yearAscending"
  | "yearDescending";

const IdRow = Schema.Struct({ id: Schema.String });

const genreTracksFor = (sql: SqlClient.SqlClient, tagId: string | null) => sql`
  SELECT tt.track_id FROM track_tags tt WHERE tt.tag_id = ${tagId}
  UNION SELECT tr.id FROM tracks tr JOIN album_tags at ON at.album_id = tr.album_id
    WHERE at.tag_id = ${tagId}
  UNION SELECT tr.id FROM tracks tr JOIN track_artists ta ON ta.track_id = tr.id
    JOIN artist_tags at2 ON at2.artist_id = ta.artist_id WHERE at2.tag_id = ${tagId}`;

export const albumIdsForList = Effect.fn("SubsonicRepository.albumIdsForList")(function* (input: {
  readonly order: AlbumListOrder;
  readonly userId: string;
  readonly size: number;
  readonly offset: number;
  readonly years: { readonly from: number; readonly to: number } | null;
  readonly genreTagId: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const genreAlbumIds =
    input.genreTagId === null
      ? null
      : (yield* sql<{ album_id: string }>`
          SELECT DISTINCT album_id FROM tracks
          WHERE id IN (${genreTracksFor(sql, input.genreTagId)})
            AND ${sql.unsafe(trackShown("tracks"))}`).map((row) => row.album_id);
  if (genreAlbumIds !== null && genreAlbumIds.length === 0) return [];

  const conditions: Array<string> = [albumShown("al")];
  const params: Array<SqlParameter> = [];
  if (input.years !== null) {
    const low = Math.min(input.years.from, input.years.to);
    const high = Math.max(input.years.from, input.years.to);
    conditions.push("al.year BETWEEN ? AND ?");
    params.push(low, high);
  }
  if (genreAlbumIds !== null) {
    conditions.push("al.id IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(genreAlbumIds));
  }
  const whereSql = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;

  if (
    input.order === "newest" ||
    input.order === "random" ||
    input.order === "name" ||
    input.order === "yearAscending" ||
    input.order === "yearDescending"
  ) {
    const orderSql =
      input.order === "newest"
        ? "al.added_at DESC, al.id ASC"
        : input.order === "random"
          ? "RANDOM()"
          : input.order === "name"
            ? "al.sort_title COLLATE NOCASE ASC, al.id ASC"
            : input.order === "yearAscending"
              ? "al.year ASC, al.sort_title COLLATE NOCASE ASC, al.id ASC"
              : "al.year DESC, al.sort_title COLLATE NOCASE ASC, al.id ASC";
    const rows = yield* sql.unsafe(
      `SELECT al.id FROM albums al ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`,
      [...params, input.size, input.offset],
    );
    return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
  }

  if (input.order === "starred") {
    const rows = yield* sql.unsafe(
      `SELECT al.id FROM album_stars s
       JOIN albums al ON al.id = s.album_id
       WHERE s.user_id = ?${conditions.length === 0 ? "" : ` AND ${conditions.join(" AND ")}`}
       ORDER BY s.created_at DESC, al.id ASC
       LIMIT ? OFFSET ?`,
      [input.userId, ...params, input.size, input.offset],
    );
    return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
  }

  if (input.order === "highest") {
    const rows = yield* sql.unsafe(
      `SELECT al.id FROM album_ratings r
       JOIN albums al ON al.id = r.album_id
       WHERE r.user_id = ?${conditions.length === 0 ? "" : ` AND ${conditions.join(" AND ")}`}
       ORDER BY r.rating DESC, r.updated_at DESC, al.id ASC
       LIMIT ? OFFSET ?`,
      [input.userId, ...params, input.size, input.offset],
    );
    return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
  }

  if (input.order === "frequent" || input.order === "recent") {
    const orderSql =
      input.order === "frequent"
        ? "ps.play_count DESC, ps.last_played DESC, al.id ASC"
        : "ps.last_played DESC, al.id ASC";
    const rows = yield* sql.unsafe(
      `WITH play_stats AS (
         SELECT t.album_id, COUNT(*) AS play_count, MAX(p.played_at) AS last_played
         FROM plays p
         JOIN tracks t ON t.id = p.track_id
         WHERE p.user_id = ? AND t.album_id IS NOT NULL AND ${trackShown("t")}
         GROUP BY t.album_id
       )
       SELECT al.id FROM play_stats ps
       JOIN albums al ON al.id = ps.album_id
       ${whereSql}
       ORDER BY ${orderSql}
       LIMIT ? OFFSET ?`,
      [input.userId, ...params, input.size, input.offset],
    );
    return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
  }

  const rows = yield* sql.unsafe(
    `SELECT al.id FROM albums al
     ${whereSql}
     ORDER BY
       (SELECT MIN(a.sort_name) FROM album_artists aa JOIN artists a ON a.id = aa.artist_id WHERE aa.album_id = al.id) COLLATE NOCASE ASC,
       al.sort_title COLLATE NOCASE ASC,
       al.id ASC
     LIMIT ? OFFSET ?`,
    [...params, input.size, input.offset],
  );
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

const AlbumRowSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  sort_title: Schema.String,
  year: Schema.NullOr(Schema.Number),
  release_date: Schema.NullOr(Schema.String),
  release_type: Schema.String,
  mbid: Schema.NullOr(Schema.String),
  cover_id: Schema.NullOr(Schema.String),
  added_at: Schema.String,
  track_count: Schema.Number,
  duration_ms: Schema.Number,
  play_count: Schema.Number,
  last_played_at: Schema.NullOr(Schema.String),
  starred_at: Schema.NullOr(Schema.String),
  user_rating: Schema.NullOr(Schema.Number),
});

const AlbumArtistRowSchema = Schema.Struct({
  album_id: Schema.String,
  id: Schema.String,
  name: Schema.String,
});

const AlbumGenreRowSchema = Schema.Struct({
  album_id: Schema.String,
  name: Schema.String,
});

export interface SubsonicAlbumRow {
  readonly id: string;
  readonly title: string;
  readonly sortTitle: string;
  readonly year: number | null;
  readonly releaseDate: string | null;
  readonly releaseType: string;
  readonly mbid: string | null;
  readonly coverId: string | null;
  readonly addedAt: string;
  readonly trackCount: number;
  readonly durationMs: number;
  readonly playCount: number;
  readonly lastPlayedAt: string | null;
  readonly starredAt: string | null;
  readonly userRating: number | null;
  readonly genre: string | null;
  readonly genres: ReadonlyArray<string>;
  readonly artists: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

export const albumsByIds = Effect.fn("SubsonicRepository.albumsByIds")(function* (input: {
  readonly ids: ReadonlyArray<string>;
  readonly userId: string;
}) {
  if (input.ids.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const encoded = JSON.stringify(input.ids);
  const rows = yield* decodeRows(
    AlbumRowSchema,
    yield* sql`
      SELECT al.id, al.title, al.sort_title, al.year, al.release_date, al.release_type,
        al.mbid, al.cover_id, al.added_at,
        (SELECT COUNT(*) FROM tracks t
          WHERE t.album_id = al.id AND ${sql.unsafe(trackShown("t"))}) AS track_count,
        (SELECT COALESCE(SUM(t.duration_ms), 0) FROM tracks t
          WHERE t.album_id = al.id AND ${sql.unsafe(trackShown("t"))}) AS duration_ms,
        (SELECT COUNT(*) FROM plays p JOIN tracks t ON t.id = p.track_id
          WHERE t.album_id = al.id AND p.user_id = ${input.userId}
            AND ${sql.unsafe(trackShown("t"))}) AS play_count,
        (SELECT MAX(p.played_at) FROM plays p JOIN tracks t ON t.id = p.track_id
          WHERE t.album_id = al.id AND p.user_id = ${input.userId}
            AND ${sql.unsafe(trackShown("t"))}) AS last_played_at,
        (SELECT s.created_at FROM album_stars s
          WHERE s.album_id = al.id AND s.user_id = ${input.userId}) AS starred_at,
        (SELECT r.rating FROM album_ratings r
          WHERE r.album_id = al.id AND r.user_id = ${input.userId}) AS user_rating
      FROM albums al WHERE al.id IN (SELECT value FROM json_each(${encoded}))`,
  );
  const artistRows = yield* decodeRows(
    AlbumArtistRowSchema,
    yield* sql`
      SELECT aa.album_id, a.id, a.name FROM album_artists aa JOIN artists a ON a.id = aa.artist_id
      WHERE aa.album_id IN (SELECT value FROM json_each(${encoded}))
      ORDER BY aa.position`,
  );
  const genreRows = yield* decodeRows(
    AlbumGenreRowSchema,
    yield* sql`
      SELECT DISTINCT at.album_id, tg.name
      FROM album_tags at
      JOIN tags tg ON tg.id = at.tag_id
      JOIN facets f ON f.id = tg.facet_id
      WHERE at.album_id IN (SELECT value FROM json_each(${encoded}))
        AND f.key = 'genre' AND tg.hidden = 0
      ORDER BY tg.name COLLATE NOCASE ASC`,
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return input.ids.flatMap((id): ReadonlyArray<SubsonicAlbumRow> => {
    const row = byId.get(id);
    if (row === undefined) return [];
    const genres = genreRows.filter((genre) => genre.album_id === id).map((genre) => genre.name);
    return [
      {
        id: row.id,
        title: row.title,
        sortTitle: row.sort_title,
        year: row.year,
        releaseDate: row.release_date,
        releaseType: row.release_type,
        mbid: row.mbid,
        coverId: row.cover_id,
        addedAt: row.added_at,
        trackCount: row.track_count,
        durationMs: row.duration_ms,
        playCount: row.play_count,
        lastPlayedAt: row.last_played_at,
        starredAt: row.starred_at,
        userRating: row.user_rating,
        genre: genres[0] ?? null,
        genres,
        artists: artistRows
          .filter((artist) => artist.album_id === id)
          .map((artist) => ({ id: artist.id, name: artist.name })),
      },
    ];
  });
});

export const albumIdsForArtist = Effect.fn("SubsonicRepository.albumIdsForArtist")(function* (
  artistId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT al.id FROM albums al
    WHERE (EXISTS (SELECT 1 FROM album_artists aa WHERE aa.album_id = al.id AND aa.artist_id = ${artistId})
       OR EXISTS (SELECT 1 FROM tracks t JOIN track_artists ta ON ta.track_id = t.id
                  WHERE t.album_id = al.id AND ta.artist_id = ${artistId}))
      AND ${sql.unsafe(albumShown("al"))}
    ORDER BY al.year ASC, al.sort_title COLLATE NOCASE ASC`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

export const trackIdsForAlbum = Effect.fn("SubsonicRepository.trackIdsForAlbum")(function* (
  albumId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id FROM tracks WHERE album_id = ${albumId} AND ${sql.unsafe(trackShown("tracks"))}
    ORDER BY disc_no ASC, track_no ASC, title COLLATE NOCASE ASC`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

export const randomTrackIds = Effect.fn("SubsonicRepository.randomTrackIds")(function* (input: {
  readonly size: number;
  readonly genreTagId: string | null;
  readonly years: { readonly from: number; readonly to: number } | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const low = input.years === null ? null : Math.min(input.years.from, input.years.to);
  const high = input.years === null ? null : Math.max(input.years.from, input.years.to);
  const rows = yield* sql`
    SELECT t.id FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
    WHERE (${low} IS NULL
        OR COALESCE(al.year, CAST(substr(t.release_date, 1, 4) AS INTEGER)) BETWEEN ${low} AND ${high})
      AND ${sql.unsafe(trackShown("t"))}
      AND (${input.genreTagId} IS NULL OR t.id IN (${genreTracksFor(sql, input.genreTagId)}))
    ORDER BY RANDOM() LIMIT ${input.size}`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

export const genreTrackIds = Effect.fn("SubsonicRepository.genreTrackIds")(function* (input: {
  readonly tagId: string;
  readonly count: number;
  readonly offset: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT t.id FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
    WHERE t.id IN (${genreTracksFor(sql, input.tagId)}) AND ${sql.unsafe(trackShown("t"))}
    ORDER BY al.sort_title COLLATE NOCASE ASC, t.disc_no ASC, t.track_no ASC, t.id ASC
    LIMIT ${input.count} OFFSET ${input.offset}`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

const GenreSummaryRowSchema = Schema.Struct({
  name: Schema.String,
  song_count: Schema.Number,
  album_count: Schema.Number,
});

export const listGenres = Effect.fn("SubsonicRepository.listGenres")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    GenreSummaryRowSchema,
    yield* sql`
      WITH genre_tags AS MATERIALIZED (
        SELECT t.id, t.name FROM tags t JOIN facets f ON f.id = t.facet_id
        WHERE f.key = 'genre' AND t.hidden = 0
      ),
      genre_track_pairs AS (
        SELECT gt.id AS tag_id, tt.track_id
        FROM genre_tags gt JOIN track_tags tt ON tt.tag_id = gt.id
        UNION
        SELECT gt.id AS tag_id, tr.id AS track_id
        FROM genre_tags gt
        JOIN album_tags at ON at.tag_id = gt.id
        JOIN tracks tr ON tr.album_id = at.album_id
        UNION
        SELECT gt.id AS tag_id, ta.track_id
        FROM genre_tags gt
        JOIN artist_tags at2 ON at2.tag_id = gt.id
        JOIN track_artists ta ON ta.artist_id = at2.artist_id
      )
      SELECT gt.name,
        COUNT(tr.id) AS song_count,
        COUNT(DISTINCT tr.album_id) AS album_count
      FROM genre_tags gt
      LEFT JOIN genre_track_pairs gtp ON gtp.tag_id = gt.id
      LEFT JOIN tracks tr ON tr.id = gtp.track_id AND ${sql.unsafe(trackShown("tr"))}
      GROUP BY gt.id, gt.name
      ORDER BY gt.name COLLATE NOCASE ASC`,
  );
  return rows.map((row) => ({
    name: row.name,
    songCount: row.song_count,
    albumCount: row.album_count,
  }));
});

export const findGenreTagId = Effect.fn("SubsonicRepository.findGenreTagId")(function* (
  name: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id
    WHERE f.key = 'genre' AND t.hidden = 0
      AND (t.name = ${name} COLLATE NOCASE OR t.slug = ${name}
        OR t.id IN (SELECT tag_id FROM tag_aliases WHERE alias = ${name} COLLATE NOCASE))
    LIMIT 1`;
  return Option.map(yield* decodeRowOption(IdRow, rows[0]), (row) => row.id);
});

const TrackExtraRowSchema = Schema.Struct({
  id: Schema.String,
  album_id: Schema.NullOr(Schema.String),
  album_year: Schema.NullOr(Schema.Number),
  bpm: Schema.NullOr(Schema.Number),
  starred_at: Schema.NullOr(Schema.String),
  user_rating: Schema.NullOr(Schema.Number),
});

export interface SubsonicTrackExtra {
  readonly album_year: number | null;
  readonly bpm: number | null;
  readonly starred_at: string | null;
  readonly user_rating: number | null;
  readonly albumArtists: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

export const trackExtras = Effect.fn("SubsonicRepository.trackExtras")(function* (input: {
  readonly trackIds: ReadonlyArray<string>;
  readonly userId: string;
}) {
  if (input.trackIds.length === 0) return new Map<string, SubsonicTrackExtra>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    TrackExtraRowSchema,
    yield* sql`
      SELECT t.id, t.album_id, al.year AS album_year, t.bpm,
        (SELECT tf.created_at FROM track_favorites tf
          WHERE tf.track_id = t.id AND tf.user_id = ${input.userId}) AS starred_at,
        (SELECT r.rating FROM track_ratings r
          WHERE r.track_id = t.id AND r.user_id = ${input.userId}) AS user_rating
      FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
      WHERE t.id IN (SELECT value FROM json_each(${JSON.stringify(input.trackIds)}))`,
  );
  const albumIds = [
    ...new Set(rows.map((row) => row.album_id).filter((id): id is string => id !== null)),
  ];
  const albumArtistRows =
    albumIds.length === 0
      ? []
      : yield* decodeRows(
          AlbumArtistRowSchema,
          yield* sql`
            SELECT aa.album_id, a.id, a.name FROM album_artists aa JOIN artists a ON a.id = aa.artist_id
            WHERE aa.album_id IN (SELECT value FROM json_each(${JSON.stringify(albumIds)}))
            ORDER BY aa.position`,
        );
  const albumArtistsByAlbum = new Map<
    string,
    Array<{ readonly id: string; readonly name: string }>
  >();
  for (const row of albumArtistRows) {
    albumArtistsByAlbum.set(row.album_id, [
      ...(albumArtistsByAlbum.get(row.album_id) ?? []),
      { id: row.id, name: row.name },
    ]);
  }
  return new Map<string, SubsonicTrackExtra>(
    rows.map((row) => [
      row.id,
      {
        album_year: row.album_year,
        bpm: row.bpm,
        starred_at: row.starred_at,
        user_rating: row.user_rating,
        albumArtists: row.album_id === null ? [] : (albumArtistsByAlbum.get(row.album_id) ?? []),
      },
    ]),
  );
});

export const starredTrackIds = Effect.fn("SubsonicRepository.starredTrackIds")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT t.id FROM track_favorites tf JOIN tracks t ON t.id = tf.track_id
    WHERE tf.user_id = ${userId} AND ${sql.unsafe(trackShown("t"))}
    ORDER BY tf.created_at DESC, t.id ASC`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

export const existingTrackIds = Effect.fn("SubsonicRepository.existingTrackIds")(function* (
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id FROM tracks WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  return new Set((yield* decodeRows(IdRow, rows)).map((row) => row.id));
});

export const inTransaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect));

export const replaceManualPlaylistItems = Effect.fn("SubsonicRepository.replacePlaylistItems")(
  function* (input: {
    readonly ownerId: string;
    readonly playlistId: string;
    readonly trackIds: ReadonlyArray<string>;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const timestamp = nowIso();
    const encoded = JSON.stringify(input.trackIds);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const owned = yield* sql`
          SELECT id FROM playlists
          WHERE id = ${input.playlistId} AND owner_id = ${input.ownerId} AND mode = 'manual'`;
        if (owned.length === 0) return;
        yield* sql`
          DELETE FROM playlist_items
          WHERE playlist_id = ${input.playlistId}
            AND track_id NOT IN (SELECT value FROM json_each(${encoded}))`;
        yield* sql`
          INSERT INTO playlist_items (playlist_id, track_id, position, origin, added_by, added_at)
          SELECT ${input.playlistId}, value, key, 'manual', ${input.ownerId}, ${timestamp}
          FROM json_each(${encoded}) WHERE true
          ON CONFLICT (playlist_id, track_id) DO UPDATE SET position = excluded.position`;
        yield* sql`
          UPDATE playlists SET updated_at = ${timestamp}
          WHERE id = ${input.playlistId} AND owner_id = ${input.ownerId}`;
      }),
    );
  },
);

const StreamSourceRowSchema = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  format: Schema.String,
  content_hash: Schema.NullOr(Schema.String),
  bit_rate: Schema.NullOr(Schema.Number),
  duration_ms: Schema.Number,
  peer_url: Schema.NullOr(Schema.String),
  peer_token_enc: Schema.NullOr(Schema.String),
  remote_id: Schema.NullOr(Schema.String),
});

export type StreamSource = typeof StreamSourceRowSchema.Type;

export const streamSourceOf = Effect.fn("SubsonicRepository.streamSourceOf")(function* (
  trackId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT t.id, t.path, t.format, t.content_hash, t.bit_rate, t.duration_ms,
      fp.url AS peer_url,
      CASE WHEN fp.removed_at IS NULL AND fp.status != 'unauthorized' THEN fp.token_enc ELSE NULL END AS peer_token_enc,
      ft.remote_id AS remote_id
    FROM tracks t
    LEFT JOIN federation_tracks ft ON ft.track_id = t.id
    LEFT JOIN federation_peers fp ON fp.id = ft.peer_id
    WHERE t.id = ${trackId}`;
  return yield* decodeRowOption(StreamSourceRowSchema, rows[0]);
});

const CoverBlobRowSchema = Schema.Struct({
  id: Schema.String,
  mime: Schema.String,
  size_bytes: Schema.Number,
  path: Schema.String,
  sha256: Schema.String,
});

export const coverBlobFor = Effect.fn("SubsonicRepository.coverBlobFor")(function* (input: {
  readonly id: string;
  readonly userId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id, mime, size_bytes, path, sha256 FROM blobs
    WHERE id = COALESCE(
      (SELECT cover_id FROM albums WHERE id = ${input.id}),
      (SELECT al.cover_id FROM tracks t JOIN albums al ON al.id = t.album_id WHERE t.id = ${input.id}),
      (SELECT image_id FROM artists WHERE id = ${input.id}),
      (SELECT cover_id FROM playlists WHERE id = ${input.id} AND owner_id = ${input.userId}),
      (SELECT b.id FROM blobs b WHERE b.id = ${input.id} AND (
        EXISTS (SELECT 1 FROM albums WHERE cover_id = b.id)
        OR EXISTS (SELECT 1 FROM artists WHERE image_id = b.id)
        OR EXISTS (SELECT 1 FROM playlists WHERE cover_id = b.id AND owner_id = ${input.userId})
      )))`;
  return yield* decodeRowOption(CoverBlobRowSchema, rows[0]);
});

const DurationRowSchema = Schema.Struct({ id: Schema.String, duration_ms: Schema.Number });

export const trackDurations = Effect.fn("SubsonicRepository.trackDurations")(function* (
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Map<string, number>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    DurationRowSchema,
    yield* sql`
      SELECT id, duration_ms FROM tracks
      WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
  );
  return new Map(rows.map((row) => [row.id, row.duration_ms]));
});

export const similarArtistIds = Effect.fn("SubsonicRepository.similarArtistIds")(function* (input: {
  readonly artistId: string;
  readonly count: number;
}) {
  if (input.count <= 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    WITH seed_tags AS MATERIALIZED (
      SELECT tag_id FROM artist_tags WHERE artist_id = ${input.artistId}
      UNION
      SELECT at.tag_id FROM album_tags at
      JOIN album_artists aa ON aa.album_id = at.album_id
      WHERE aa.artist_id = ${input.artistId}
      UNION
      SELECT tt.tag_id FROM track_tags tt
      JOIN track_artists ta ON ta.track_id = tt.track_id
      JOIN tracks t ON t.id = tt.track_id
      WHERE ta.artist_id = ${input.artistId} AND ${sql.unsafe(trackShown("t"))}
    ),
    candidate_tags AS (
      SELECT art.artist_id, art.tag_id FROM seed_tags st
      JOIN artist_tags art ON art.tag_id = st.tag_id
      WHERE art.artist_id <> ${input.artistId}
      UNION
      SELECT aa.artist_id, at.tag_id FROM seed_tags st
      JOIN album_tags at ON at.tag_id = st.tag_id
      JOIN album_artists aa ON aa.album_id = at.album_id
      WHERE aa.artist_id <> ${input.artistId}
      UNION
      SELECT ta.artist_id, tt.tag_id FROM seed_tags st
      JOIN track_tags tt ON tt.tag_id = st.tag_id
      JOIN track_artists ta ON ta.track_id = tt.track_id
      JOIN tracks t ON t.id = tt.track_id
      WHERE ta.artist_id <> ${input.artistId} AND ${sql.unsafe(trackShown("t"))}
    )
    SELECT a.id FROM candidate_tags ct
    JOIN artists a ON a.id = ct.artist_id
    WHERE ${sql.unsafe(artistShown("a"))}
    GROUP BY a.id, a.name
    ORDER BY COUNT(DISTINCT ct.tag_id) DESC, a.name COLLATE NOCASE ASC, a.id ASC
    LIMIT ${input.count}`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

export const findArtistIdByName = Effect.fn("SubsonicRepository.findArtistIdByName")(function* (
  name: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id FROM artists WHERE name = ${name} COLLATE NOCASE ORDER BY id ASC LIMIT 1`;
  return Option.map(yield* decodeRowOption(IdRow, rows[0]), (row) => row.id);
});

export const topTrackIdsForArtist = Effect.fn("SubsonicRepository.topTrackIdsForArtist")(
  function* (input: {
    readonly artistId: string;
    readonly userId: string;
    readonly count: number;
  }) {
    if (input.count <= 0) return [];
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT t.id FROM tracks t
      JOIN track_artists ta ON ta.track_id = t.id
      WHERE ta.artist_id = ${input.artistId} AND t.missing = 0
      ORDER BY (
        SELECT COUNT(*) FROM plays p WHERE p.track_id = t.id AND p.user_id = ${input.userId}
      ) DESC, t.title COLLATE NOCASE ASC, t.id ASC
      LIMIT ${input.count}`;
    return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
  },
);

export const albumIdOfTrack = Effect.fn("SubsonicRepository.albumIdOfTrack")(function* (
  trackId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT album_id AS id FROM tracks WHERE id = ${trackId} AND album_id IS NOT NULL LIMIT 1`;
  return Option.map(yield* decodeRowOption(IdRow, rows[0]), (row) => row.id);
});

export const seedTrackIdForArtist = Effect.fn("SubsonicRepository.seedTrackIdForArtist")(
  function* (input: { readonly artistId: string; readonly userId: string }) {
    const ids = yield* topTrackIdsForArtist({
      artistId: input.artistId,
      userId: input.userId,
      count: 1,
    });
    return ids[0] === undefined ? Option.none<string>() : Option.some(ids[0]);
  },
);

export const firstTrackIdForAlbum = Effect.fn("SubsonicRepository.firstTrackIdForAlbum")(function* (
  albumId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id FROM tracks WHERE album_id = ${albumId} AND missing = 0
    ORDER BY disc_no ASC, track_no ASC, title COLLATE NOCASE ASC LIMIT 1`;
  return Option.map(yield* decodeRowOption(IdRow, rows[0]), (row) => row.id);
});

export const findTrackIdByArtistTitle = Effect.fn("SubsonicRepository.findTrackIdByArtistTitle")(
  function* (input: { readonly artist: string | undefined; readonly title: string | undefined }) {
    const sql = yield* SqlClient.SqlClient;
    const artist = input.artist ?? null;
    const title = input.title ?? null;
    if (artist === null && title === null) return Option.none<string>();
    const rows = yield* sql`
      SELECT t.id FROM tracks t
      WHERE t.missing = 0
        AND (${title} IS NULL OR t.title = ${title} COLLATE NOCASE)
        AND (${artist} IS NULL OR EXISTS (
          SELECT 1 FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
          WHERE ta.track_id = t.id AND a.name = ${artist} COLLATE NOCASE
        ))
      ORDER BY t.id ASC LIMIT 1`;
    return Option.map(yield* decodeRowOption(IdRow, rows[0]), (row) => row.id);
  },
);

const TotalRow = Schema.Struct({ total: Schema.Number });

export const searchLegacyTracks = Effect.fn("SubsonicRepository.searchLegacyTracks")(
  function* (input: {
    readonly any: string | undefined;
    readonly title: string | undefined;
    readonly album: string | undefined;
    readonly artist: string | undefined;
    readonly newerThanIso: string | undefined;
    readonly count: number;
    readonly offset: number;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const like = (value: string | undefined) =>
      value === undefined || value.length === 0 ? null : `%${value}%`;
    const anyLike = like(input.any);
    const titleLike = like(input.title);
    const albumLike = like(input.album);
    const artistLike = like(input.artist);
    const newerThan = input.newerThanIso ?? null;
    const where = sql`
      t.missing = 0
      AND (${newerThan} IS NULL OR t.added_at > ${newerThan})
      AND (${anyLike} IS NULL OR (
        t.title LIKE ${anyLike} COLLATE NOCASE
        OR al.title LIKE ${anyLike} COLLATE NOCASE
        OR EXISTS (
          SELECT 1 FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
          WHERE ta.track_id = t.id AND a.name LIKE ${anyLike} COLLATE NOCASE
        )
      ))
      AND (${titleLike} IS NULL OR t.title LIKE ${titleLike} COLLATE NOCASE)
      AND (${albumLike} IS NULL OR al.title LIKE ${albumLike} COLLATE NOCASE)
      AND (${artistLike} IS NULL OR EXISTS (
        SELECT 1 FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
        WHERE ta.track_id = t.id AND a.name LIKE ${artistLike} COLLATE NOCASE
      ))`;
    const totalRows = yield* decodeRows(
      TotalRow,
      yield* sql`
        SELECT COUNT(*) AS total FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
        WHERE ${where}`,
    );
    const ids =
      input.count <= 0
        ? []
        : (yield* decodeRows(
            IdRow,
            yield* sql`
              SELECT t.id FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
              WHERE ${where}
              ORDER BY t.title COLLATE NOCASE ASC, t.id ASC
              LIMIT ${input.count} OFFSET ${input.offset}`,
          )).map((row) => row.id);
    return { totalHits: totalRows[0]?.total ?? 0, trackIds: ids };
  },
);
