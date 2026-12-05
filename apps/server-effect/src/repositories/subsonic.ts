import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso } from "../ids.ts";

export type AlbumListOrder =
  | "newest"
  | "random"
  | "frequent"
  | "recent"
  | "name"
  | "artist"
  | "yearAscending"
  | "yearDescending";

const ALBUM_ORDERS: Record<AlbumListOrder, string> = {
  newest: "added_at DESC, id ASC",
  random: "RANDOM()",
  frequent: "play_count DESC, last_played DESC, id ASC",
  recent: "last_played DESC, id ASC",
  name: "sort_title COLLATE NOCASE ASC, id ASC",
  artist: "artist_sort COLLATE NOCASE ASC, sort_title COLLATE NOCASE ASC, id ASC",
  yearAscending: "year ASC, sort_title COLLATE NOCASE ASC, id ASC",
  yearDescending: "year DESC, sort_title COLLATE NOCASE ASC, id ASC",
};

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
          WHERE id IN (${genreTracksFor(sql, input.genreTagId)})`).map((row) => row.album_id);
  const playedOnly = input.order === "frequent" || input.order === "recent" ? 1 : 0;
  const low = input.years === null ? null : Math.min(input.years.from, input.years.to);
  const high = input.years === null ? null : Math.max(input.years.from, input.years.to);
  const rows = yield* sql`
    SELECT id FROM (
      SELECT al.id, al.added_at, al.sort_title, al.year,
        (SELECT MIN(a.sort_name) FROM album_artists aa JOIN artists a ON a.id = aa.artist_id
          WHERE aa.album_id = al.id) AS artist_sort,
        (SELECT COUNT(*) FROM plays p JOIN tracks t ON t.id = p.track_id
          WHERE t.album_id = al.id AND p.user_id = ${input.userId}) AS play_count,
        (SELECT MAX(p.played_at) FROM plays p JOIN tracks t ON t.id = p.track_id
          WHERE t.album_id = al.id AND p.user_id = ${input.userId}) AS last_played
      FROM albums al
      WHERE (${low} IS NULL OR al.year BETWEEN ${low} AND ${high})
        AND (${genreAlbumIds === null ? null : 1} IS NULL
          OR al.id IN (SELECT value FROM json_each(${JSON.stringify(genreAlbumIds ?? [])})))
    )
    WHERE (${playedOnly} = 0 OR play_count > 0)
    ORDER BY ${sql.unsafe(ALBUM_ORDERS[input.order])}
    LIMIT ${input.size} OFFSET ${input.offset}`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

const AlbumRowSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  year: Schema.NullOr(Schema.Number),
  release_type: Schema.String,
  mbid: Schema.NullOr(Schema.String),
  cover_id: Schema.NullOr(Schema.String),
  added_at: Schema.String,
  track_count: Schema.Number,
  duration_ms: Schema.Number,
  genre: Schema.NullOr(Schema.String),
});

const AlbumArtistRowSchema = Schema.Struct({
  album_id: Schema.String,
  id: Schema.String,
  name: Schema.String,
});

export interface SubsonicAlbumRow {
  readonly id: string;
  readonly title: string;
  readonly year: number | null;
  readonly releaseType: string;
  readonly mbid: string | null;
  readonly coverId: string | null;
  readonly addedAt: string;
  readonly trackCount: number;
  readonly durationMs: number;
  readonly genre: string | null;
  readonly artists: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

export const albumsByIds = Effect.fn("SubsonicRepository.albumsByIds")(function* (
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const encoded = JSON.stringify(ids);
  const rows = yield* decodeRows(
    AlbumRowSchema,
    yield* sql`
      SELECT al.id, al.title, al.year, al.release_type, al.mbid, al.cover_id, al.added_at,
        (SELECT COUNT(*) FROM tracks t WHERE t.album_id = al.id) AS track_count,
        (SELECT COALESCE(SUM(t.duration_ms), 0) FROM tracks t WHERE t.album_id = al.id) AS duration_ms,
        (SELECT tg.name FROM album_tags at JOIN tags tg ON tg.id = at.tag_id
          JOIN facets f ON f.id = tg.facet_id
          WHERE at.album_id = al.id AND f.key = 'genre' AND tg.hidden = 0
          ORDER BY tg.name LIMIT 1) AS genre
      FROM albums al WHERE al.id IN (SELECT value FROM json_each(${encoded}))`,
  );
  const artistRows = yield* decodeRows(
    AlbumArtistRowSchema,
    yield* sql`
      SELECT aa.album_id, a.id, a.name FROM album_artists aa JOIN artists a ON a.id = aa.artist_id
      WHERE aa.album_id IN (SELECT value FROM json_each(${encoded}))
      ORDER BY aa.position`,
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id): ReadonlyArray<SubsonicAlbumRow> => {
    const row = byId.get(id);
    if (row === undefined) return [];
    return [
      {
        id: row.id,
        title: row.title,
        year: row.year,
        releaseType: row.release_type,
        mbid: row.mbid,
        coverId: row.cover_id,
        addedAt: row.added_at,
        trackCount: row.track_count,
        durationMs: row.duration_ms,
        genre: row.genre,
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
    WHERE EXISTS (SELECT 1 FROM album_artists aa WHERE aa.album_id = al.id AND aa.artist_id = ${artistId})
       OR EXISTS (SELECT 1 FROM tracks t JOIN track_artists ta ON ta.track_id = t.id
                  WHERE t.album_id = al.id AND ta.artist_id = ${artistId})
    ORDER BY al.year ASC, al.sort_title COLLATE NOCASE ASC`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

export const trackIdsForAlbum = Effect.fn("SubsonicRepository.trackIdsForAlbum")(function* (
  albumId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id FROM tracks WHERE album_id = ${albumId}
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
    WHERE t.id IN (${genreTracksFor(sql, input.tagId)})
    ORDER BY al.sort_title COLLATE NOCASE ASC, t.disc_no ASC, t.track_no ASC, t.id ASC
    LIMIT ${input.count} OFFSET ${input.offset}`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

const GenreRowSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
});

const GenreCountRowSchema = Schema.Struct({
  song_count: Schema.Number,
  album_count: Schema.Number,
});

export const listGenres = Effect.fn("SubsonicRepository.listGenres")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tags = yield* decodeRows(
    GenreRowSchema,
    yield* sql`
      SELECT t.id, t.name FROM tags t JOIN facets f ON f.id = t.facet_id
      WHERE f.key = 'genre' AND t.hidden = 0
      ORDER BY t.name COLLATE NOCASE ASC`,
  );
  return yield* Effect.forEach(tags, (tag) =>
    Effect.gen(function* () {
      const counts = yield* decodeRowOption(
        GenreCountRowSchema,
        (yield* sql`
          SELECT COUNT(*) AS song_count, COUNT(DISTINCT album_id) AS album_count
          FROM tracks WHERE id IN (${genreTracksFor(sql, tag.id)})`)[0],
      );
      return {
        name: tag.name,
        songCount: Option.isSome(counts) ? counts.value.song_count : 0,
        albumCount: Option.isSome(counts) ? counts.value.album_count : 0,
      };
    }),
  );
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
  album_year: Schema.NullOr(Schema.Number),
  starred_at: Schema.NullOr(Schema.String),
});

export const trackExtras = Effect.fn("SubsonicRepository.trackExtras")(function* (input: {
  readonly trackIds: ReadonlyArray<string>;
  readonly userId: string;
}) {
  if (input.trackIds.length === 0) return new Map<string, typeof TrackExtraRowSchema.Type>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    TrackExtraRowSchema,
    yield* sql`
      SELECT t.id, al.year AS album_year,
        (SELECT tf.created_at FROM track_favorites tf
          WHERE tf.track_id = t.id AND tf.user_id = ${input.userId}) AS starred_at
      FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
      WHERE t.id IN (SELECT value FROM json_each(${JSON.stringify(input.trackIds)}))`,
  );
  return new Map(rows.map((row) => [row.id, row]));
});

export const starredTrackIds = Effect.fn("SubsonicRepository.starredTrackIds")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT track_id AS id FROM track_favorites WHERE user_id = ${userId}
    ORDER BY created_at DESC, track_id ASC`;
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
});

export type StreamSource = typeof StreamSourceRowSchema.Type;

export const streamSourceOf = Effect.fn("SubsonicRepository.streamSourceOf")(function* (
  trackId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id, path, format, content_hash, bit_rate FROM tracks WHERE id = ${trackId}`;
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
      ${input.id})`;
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
