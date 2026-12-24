import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { dislikedTracks } from "../repositories/disliked-tracks.ts";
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
      WITH seed_tags AS MATERIALIZED (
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
      seed_playlists AS MATERIALIZED (
        SELECT DISTINCT pi.playlist_id
        FROM playlist_items pi
        JOIN playlists p ON p.id = pi.playlist_id
        WHERE pi.track_id = ${input.trackId}
          AND p.owner_id = ${input.userId}
      ),
      seed_artists AS MATERIALIZED (
        SELECT DISTINCT ta.artist_id
        FROM track_artists ta
        WHERE ta.track_id = ${input.trackId}
      ),
      matched_tag_pairs AS (
        SELECT tt.track_id, tt.tag_id
        FROM seed_tags st
        JOIN track_tags tt ON tt.tag_id = st.tag_id
        UNION
        SELECT t.id AS track_id, at.tag_id
        FROM seed_tags st
        JOIN album_tags at ON at.tag_id = st.tag_id
        JOIN tracks t ON t.album_id = at.album_id
        UNION
        SELECT ta.track_id, art.tag_id
        FROM seed_tags st
        JOIN artist_tags art ON art.tag_id = st.tag_id
        JOIN track_artists ta ON ta.artist_id = art.artist_id
      ),
      tag_scores AS (
        SELECT track_id, COUNT(*) * 3 AS points
        FROM matched_tag_pairs
        WHERE track_id <> ${input.trackId}
        GROUP BY track_id
      ),
      playlist_scores AS (
        SELECT pi.track_id, COUNT(DISTINCT pi.playlist_id) * 2 AS points
        FROM seed_playlists sp
        JOIN playlist_items pi ON pi.playlist_id = sp.playlist_id
        WHERE pi.track_id <> ${input.trackId}
        GROUP BY pi.track_id
      ),
      artist_scores AS (
        SELECT ta.track_id, COUNT(DISTINCT ta.artist_id) AS points
        FROM seed_artists sa
        JOIN track_artists ta ON ta.artist_id = sa.artist_id
        WHERE ta.track_id <> ${input.trackId}
        GROUP BY ta.track_id
      ),
      combined AS (
        SELECT track_id, SUM(points) AS score
        FROM (
          SELECT track_id, points FROM tag_scores
          UNION ALL
          SELECT track_id, points FROM playlist_scores
          UNION ALL
          SELECT track_id, points FROM artist_scores
        )
        GROUP BY track_id
      )
      SELECT t.id, c.score
      FROM combined c
      JOIN tracks t ON t.id = c.track_id
      WHERE t.missing = 0
        AND t.id NOT IN (${dislikedTracks({ sql, userId: input.userId })})
      ORDER BY
        c.score DESC,
        (SELECT COUNT(*) FROM plays p WHERE p.user_id = ${input.userId} AND p.track_id = t.id) DESC,
        t.title COLLATE NOCASE ASC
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
