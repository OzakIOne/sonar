import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import { albumShown, artistShown } from "./track-visibility.ts";

const IdRow = Schema.Struct({ id: Schema.String });

const EntityRatingRow = Schema.Struct({
  id: Schema.String,
  starred_at: Schema.NullOr(Schema.String),
  rating: Schema.NullOr(Schema.Number),
});

export interface UserEntityAnnotations {
  readonly starredAt: string | null;
  readonly rating: number | null;
}

export const trackAnnotations = Effect.fn("SubsonicState.trackAnnotations")(function* (input: {
  readonly userId: string;
  readonly trackIds: ReadonlyArray<string>;
}) {
  if (input.trackIds.length === 0) return new Map<string, UserEntityAnnotations>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    EntityRatingRow,
    yield* sql`
      SELECT t.id,
        (SELECT f.created_at FROM track_favorites f
          WHERE f.track_id = t.id AND f.user_id = ${input.userId}) AS starred_at,
        (SELECT r.rating FROM track_ratings r
          WHERE r.track_id = t.id AND r.user_id = ${input.userId}) AS rating
      FROM tracks t
      WHERE t.id IN (SELECT value FROM json_each(${JSON.stringify(input.trackIds)}))`,
  );
  return new Map(rows.map((row) => [row.id, { starredAt: row.starred_at, rating: row.rating }]));
});

export const albumAnnotations = Effect.fn("SubsonicState.albumAnnotations")(function* (input: {
  readonly userId: string;
  readonly albumIds: ReadonlyArray<string>;
}) {
  if (input.albumIds.length === 0) return new Map<string, UserEntityAnnotations>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    EntityRatingRow,
    yield* sql`
      SELECT al.id,
        (SELECT s.created_at FROM album_stars s
          WHERE s.album_id = al.id AND s.user_id = ${input.userId}) AS starred_at,
        (SELECT r.rating FROM album_ratings r
          WHERE r.album_id = al.id AND r.user_id = ${input.userId}) AS rating
      FROM albums al
      WHERE al.id IN (SELECT value FROM json_each(${JSON.stringify(input.albumIds)}))`,
  );
  return new Map(rows.map((row) => [row.id, { starredAt: row.starred_at, rating: row.rating }]));
});

export const artistAnnotations = Effect.fn("SubsonicState.artistAnnotations")(function* (input: {
  readonly userId: string;
  readonly artistIds: ReadonlyArray<string>;
}) {
  if (input.artistIds.length === 0) return new Map<string, UserEntityAnnotations>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    EntityRatingRow,
    yield* sql`
      SELECT a.id,
        (SELECT s.created_at FROM artist_stars s
          WHERE s.artist_id = a.id AND s.user_id = ${input.userId}) AS starred_at,
        (SELECT r.rating FROM artist_ratings r
          WHERE r.artist_id = a.id AND r.user_id = ${input.userId}) AS rating
      FROM artists a
      WHERE a.id IN (SELECT value FROM json_each(${JSON.stringify(input.artistIds)}))`,
  );
  return new Map(rows.map((row) => [row.id, { starredAt: row.starred_at, rating: row.rating }]));
});

export const existingAlbumIds = Effect.fn("SubsonicState.existingAlbumIds")(function* (
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id FROM albums WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  return new Set((yield* decodeRows(IdRow, rows)).map((row) => row.id));
});

export const existingArtistIds = Effect.fn("SubsonicState.existingArtistIds")(function* (
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id FROM artists WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  return new Set((yield* decodeRows(IdRow, rows)).map((row) => row.id));
});

export const setAlbumStar = Effect.fn("SubsonicState.setAlbumStar")(function* (input: {
  readonly userId: string;
  readonly albumId: string;
  readonly starred: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  if (!input.starred) {
    yield* sql`DELETE FROM album_stars WHERE user_id = ${input.userId} AND album_id = ${input.albumId}`;
    return;
  }
  yield* sql`
    INSERT INTO album_stars (user_id, album_id, created_at)
    VALUES (${input.userId}, ${input.albumId}, ${nowIso()})
    ON CONFLICT (user_id, album_id) DO NOTHING`;
});

export const setArtistStar = Effect.fn("SubsonicState.setArtistStar")(function* (input: {
  readonly userId: string;
  readonly artistId: string;
  readonly starred: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  if (!input.starred) {
    yield* sql`DELETE FROM artist_stars WHERE user_id = ${input.userId} AND artist_id = ${input.artistId}`;
    return;
  }
  yield* sql`
    INSERT INTO artist_stars (user_id, artist_id, created_at)
    VALUES (${input.userId}, ${input.artistId}, ${nowIso()})
    ON CONFLICT (user_id, artist_id) DO NOTHING`;
});

export const starredAlbumIds = Effect.fn("SubsonicState.starredAlbumIds")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT al.id FROM album_stars s JOIN albums al ON al.id = s.album_id
    WHERE s.user_id = ${userId} AND ${sql.unsafe(albumShown("al"))}
    ORDER BY s.created_at DESC, al.id ASC`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

export const starredArtistIds = Effect.fn("SubsonicState.starredArtistIds")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT a.id FROM artist_stars s JOIN artists a ON a.id = s.artist_id
    WHERE s.user_id = ${userId} AND ${sql.unsafe(artistShown("a"))}
    ORDER BY s.created_at DESC, a.id ASC`;
  return (yield* decodeRows(IdRow, rows)).map((row) => row.id);
});

export const setTrackRating = Effect.fn("SubsonicState.setTrackRating")(function* (input: {
  readonly userId: string;
  readonly trackId: string;
  readonly rating: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  if (input.rating === 0) {
    yield* sql`DELETE FROM track_ratings WHERE user_id = ${input.userId} AND track_id = ${input.trackId}`;
    return;
  }
  const timestamp = nowIso();
  yield* sql`
    INSERT INTO track_ratings (user_id, track_id, rating, updated_at)
    VALUES (${input.userId}, ${input.trackId}, ${input.rating}, ${timestamp})
    ON CONFLICT (user_id, track_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at`;
});

export const setAlbumRating = Effect.fn("SubsonicState.setAlbumRating")(function* (input: {
  readonly userId: string;
  readonly albumId: string;
  readonly rating: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  if (input.rating === 0) {
    yield* sql`DELETE FROM album_ratings WHERE user_id = ${input.userId} AND album_id = ${input.albumId}`;
    return;
  }
  const timestamp = nowIso();
  yield* sql`
    INSERT INTO album_ratings (user_id, album_id, rating, updated_at)
    VALUES (${input.userId}, ${input.albumId}, ${input.rating}, ${timestamp})
    ON CONFLICT (user_id, album_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at`;
});

export const setArtistRating = Effect.fn("SubsonicState.setArtistRating")(function* (input: {
  readonly userId: string;
  readonly artistId: string;
  readonly rating: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  if (input.rating === 0) {
    yield* sql`DELETE FROM artist_ratings WHERE user_id = ${input.userId} AND artist_id = ${input.artistId}`;
    return;
  }
  const timestamp = nowIso();
  yield* sql`
    INSERT INTO artist_ratings (user_id, artist_id, rating, updated_at)
    VALUES (${input.userId}, ${input.artistId}, ${input.rating}, ${timestamp})
    ON CONFLICT (user_id, artist_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at`;
});

const PlayQueueRowSchema = Schema.Struct({
  current_index: Schema.NullOr(Schema.Number),
  position_ms: Schema.Number,
  changed_at: Schema.String,
  changed_by: Schema.String,
});

const PlayQueueEntryRowSchema = Schema.Struct({
  position: Schema.Number,
  track_id: Schema.String,
});

export interface SavedPlayQueue {
  readonly currentIndex: number | null;
  readonly positionMs: number;
  readonly changedAt: string;
  readonly changedBy: string;
  readonly trackIds: ReadonlyArray<string>;
}

export const getPlayQueue = Effect.fn("SubsonicState.getPlayQueue")(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  const header = yield* decodeRowOption(
    PlayQueueRowSchema,
    (yield* sql`
      SELECT current_index, position_ms, changed_at, changed_by
      FROM play_queues WHERE user_id = ${userId}`)[0],
  );
  if (Option.isNone(header)) return Option.none<SavedPlayQueue>();
  const entries = yield* decodeRows(
    PlayQueueEntryRowSchema,
    yield* sql`
      SELECT position, track_id FROM play_queue_entries
      WHERE user_id = ${userId} ORDER BY position ASC`,
  );
  const currentEntryIndex =
    header.value.current_index === null
      ? null
      : entries.findIndex((entry) => entry.position === header.value.current_index);
  return Option.some<SavedPlayQueue>({
    currentIndex: currentEntryIndex === null || currentEntryIndex < 0 ? null : currentEntryIndex,
    positionMs: header.value.position_ms,
    changedAt: header.value.changed_at,
    changedBy: header.value.changed_by,
    trackIds: entries.map((entry) => entry.track_id),
  });
});

export const savePlayQueue = Effect.fn("SubsonicState.savePlayQueue")(function* (input: {
  readonly userId: string;
  readonly trackIds: ReadonlyArray<string>;
  readonly currentIndex: number | null;
  readonly positionMs: number;
  readonly changedBy: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const timestamp = nowIso();
  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (input.trackIds.length === 0) {
        yield* sql`DELETE FROM play_queues WHERE user_id = ${input.userId}`;
        return;
      }
      yield* sql`
        INSERT INTO play_queues (user_id, current_index, position_ms, changed_at, changed_by)
        VALUES (${input.userId}, ${input.currentIndex}, ${input.positionMs}, ${timestamp}, ${input.changedBy})
        ON CONFLICT (user_id) DO UPDATE SET
          current_index = excluded.current_index,
          position_ms = excluded.position_ms,
          changed_at = excluded.changed_at,
          changed_by = excluded.changed_by`;
      yield* sql`DELETE FROM play_queue_entries WHERE user_id = ${input.userId}`;
      yield* sql`
        INSERT INTO play_queue_entries (user_id, position, track_id)
        SELECT ${input.userId}, key, value FROM json_each(${JSON.stringify(input.trackIds)})`;
    }),
  );
});

const BookmarkRowSchema = Schema.Struct({
  track_id: Schema.String,
  position_ms: Schema.Number,
  comment: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
});

export type BookmarkRow = typeof BookmarkRowSchema.Type;

export const listBookmarks = Effect.fn("SubsonicState.listBookmarks")(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* decodeRows(
    BookmarkRowSchema,
    yield* sql`
      SELECT track_id, position_ms, comment, created_at, updated_at
      FROM bookmarks WHERE user_id = ${userId}
      ORDER BY updated_at DESC, track_id ASC`,
  );
});

export const upsertBookmark = Effect.fn("SubsonicState.upsertBookmark")(function* (input: {
  readonly userId: string;
  readonly trackId: string;
  readonly positionMs: number;
  readonly comment: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const timestamp = nowIso();
  yield* sql`
    INSERT INTO bookmarks (user_id, track_id, position_ms, comment, created_at, updated_at)
    VALUES (${input.userId}, ${input.trackId}, ${input.positionMs}, ${input.comment}, ${timestamp}, ${timestamp})
    ON CONFLICT (user_id, track_id) DO UPDATE SET
      position_ms = excluded.position_ms,
      comment = excluded.comment,
      updated_at = excluded.updated_at`;
});

export const deleteBookmark = Effect.fn("SubsonicState.deleteBookmark")(function* (input: {
  readonly userId: string;
  readonly trackId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const existing = yield* sql`
    SELECT track_id AS id FROM bookmarks
    WHERE user_id = ${input.userId} AND track_id = ${input.trackId}`;
  if (existing.length === 0) return false;
  yield* sql`DELETE FROM bookmarks WHERE user_id = ${input.userId} AND track_id = ${input.trackId}`;
  return true;
});

const RadioStationRowSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  stream_url: Schema.String,
  homepage_url: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
});

export type RadioStationRow = typeof RadioStationRowSchema.Type;

export const listRadioStations = Effect.fn("SubsonicState.listRadioStations")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* decodeRows(
    RadioStationRowSchema,
    yield* sql`
      SELECT id, name, stream_url, homepage_url, created_at, updated_at
      FROM internet_radio_stations
      ORDER BY name COLLATE NOCASE ASC, id ASC`,
  );
});

export const createRadioStation = Effect.fn("SubsonicState.createRadioStation")(function* (input: {
  readonly name: string;
  readonly streamUrl: string;
  readonly homepageUrl: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const id = uuidv7();
  const timestamp = nowIso();
  yield* sql`
    INSERT INTO internet_radio_stations (id, name, stream_url, homepage_url, created_at, updated_at)
    VALUES (${id}, ${input.name}, ${input.streamUrl}, ${input.homepageUrl}, ${timestamp}, ${timestamp})`;
  return id;
});

export const updateRadioStation = Effect.fn("SubsonicState.updateRadioStation")(function* (input: {
  readonly id: string;
  readonly name: string;
  readonly streamUrl: string;
  readonly homepageUrl: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const existing = yield* sql`SELECT id FROM internet_radio_stations WHERE id = ${input.id}`;
  if (existing.length === 0) return false;
  yield* sql`
    UPDATE internet_radio_stations
    SET name = ${input.name}, stream_url = ${input.streamUrl}, homepage_url = ${input.homepageUrl}, updated_at = ${nowIso()}
    WHERE id = ${input.id}`;
  return true;
});

export const deleteRadioStation = Effect.fn("SubsonicState.deleteRadioStation")(function* (
  id: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const existing = yield* sql`SELECT id FROM internet_radio_stations WHERE id = ${id}`;
  if (existing.length === 0) return false;
  yield* sql`DELETE FROM internet_radio_stations WHERE id = ${id}`;
  return true;
});
