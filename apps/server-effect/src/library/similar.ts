import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { tracksByIds, type TrackDto } from "./read.ts";

export interface SimilarTracksResult {
  readonly items: ReadonlyArray<TrackDto>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export const listSimilarTracks = (input: {
  readonly trackId: string;
  readonly userId: string;
  readonly limit: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const seed = yield* sql<{ id: string }>`SELECT id FROM tracks WHERE id = ${input.trackId}`;
    if (seed.length === 0) return null;

    const scored = yield* sql<{ id: string; score: number }>`
      WITH seed_tags AS (
        SELECT tt.tag_id FROM track_tags tt WHERE tt.track_id = ${input.trackId}
        UNION
        SELECT at.tag_id FROM album_tags at
        JOIN tracks tr ON tr.album_id = at.album_id
        WHERE tr.id = ${input.trackId}
        UNION
        SELECT art.tag_id FROM artist_tags art
        JOIN track_artists ta ON ta.artist_id = art.artist_id
        WHERE ta.track_id = ${input.trackId}
      ),
      seed_playlists AS (
        SELECT DISTINCT pi.playlist_id
        FROM playlist_items pi
        JOIN playlists p ON p.id = pi.playlist_id
        WHERE pi.track_id = ${input.trackId}
          AND p.owner_id = ${input.userId}
      ),
      seed_artists AS (
        SELECT DISTINCT ta.artist_id
        FROM track_artists ta
        WHERE ta.track_id = ${input.trackId}
      ),
      candidates AS (
        SELECT
          t.id,
          t.title,
          (
            SELECT COUNT(*) FROM (
              SELECT tt.tag_id FROM track_tags tt WHERE tt.track_id = t.id
              UNION
              SELECT at.tag_id FROM album_tags at WHERE at.album_id = t.album_id
              UNION
              SELECT art.tag_id FROM artist_tags art
              JOIN track_artists ta ON ta.artist_id = art.artist_id
              WHERE ta.track_id = t.id
            ) ct
            WHERE ct.tag_id IN (SELECT tag_id FROM seed_tags)
          ) * 3
          + (
            SELECT COUNT(DISTINCT pi.playlist_id)
            FROM playlist_items pi
            WHERE pi.track_id = t.id
              AND pi.playlist_id IN (SELECT playlist_id FROM seed_playlists)
          ) * 2
          + (
            SELECT COUNT(DISTINCT ta.artist_id)
            FROM track_artists ta
            WHERE ta.track_id = t.id
              AND ta.artist_id IN (SELECT artist_id FROM seed_artists)
          ) AS score,
          (
            SELECT COUNT(*) FROM plays p
            WHERE p.track_id = t.id AND p.user_id = ${input.userId}
          ) AS play_count
        FROM tracks t
        WHERE t.id <> ${input.trackId} AND t.missing = 0
      )
      SELECT id, score
      FROM candidates
      WHERE score > 0
      ORDER BY score DESC, play_count DESC, title COLLATE NOCASE ASC
      LIMIT ${input.limit}`;

    const items = yield* tracksByIds(
      scored.map((row) => row.id),
      input.userId,
    );
    const result: SimilarTracksResult = {
      items,
      total: items.length,
      limit: input.limit,
      offset: 0,
    };
    return result;
  }).pipe(Effect.withSpan("library.listSimilarTracks"));
