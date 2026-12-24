import { Clock, Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isFollowing } from "../repositories/artist-follows.ts";
import { albumsByIds, tracksByIds, type AlbumDto } from "./read.ts";
import { getArtist } from "./read-artists.ts";
import { albumShown, artistShown, trackShown } from "../repositories/track-visibility.ts";

const TOP_TRACK_LIMIT = 10;
const RELATED_ARTIST_LIMIT = 8;
const RELATED_SEED_TAG_LIMIT = 10;
const CO_LISTEN_WINDOW_DAYS = 365;
const DAY_MS = 86_400_000;

type DiscographyGroup = "albums" | "singlesAndEps" | "compilations";

const groupOf = (releaseType: string): DiscographyGroup => {
  switch (releaseType) {
    case "single":
    case "ep":
      return "singlesAndEps";
    case "compilation":
      return "compilations";
    default:
      return "albums";
  }
};

const ALBUM_ORDER =
  "al.year IS NULL, al.year DESC, al.release_date IS NULL, al.release_date DESC, al.sort_title COLLATE NOCASE, al.id";

const artistStats = Effect.fn("ArtistOverview.stats")(function* (input: {
  readonly artistId: string;
  readonly userId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    album_count: number;
    track_count: number;
    duration_ms: number;
    play_count: number;
    last_played_at: string | null;
  }>`
    WITH artist_tracks AS MATERIALIZED (
      SELECT DISTINCT ta.track_id FROM track_artists ta JOIN tracks t ON t.id = ta.track_id
      WHERE ta.artist_id = ${input.artistId} AND t.missing = 0
    )
    SELECT
      (SELECT COUNT(DISTINCT aa.album_id) FROM album_artists aa JOIN albums al ON al.id = aa.album_id
        WHERE aa.artist_id = ${input.artistId} AND ${sql.unsafe(albumShown("al"))}) AS album_count,
      (SELECT COUNT(*) FROM artist_tracks) AS track_count,
      (SELECT COALESCE(SUM(t.duration_ms), 0) FROM tracks t JOIN artist_tracks x ON x.track_id = t.id) AS duration_ms,
      (SELECT COUNT(*) FROM plays p JOIN artist_tracks x ON x.track_id = p.track_id
        WHERE p.user_id = ${input.userId}) AS play_count,
      (SELECT MAX(p.played_at) FROM plays p JOIN artist_tracks x ON x.track_id = p.track_id
        WHERE p.user_id = ${input.userId}) AS last_played_at`;
  const row = rows[0];
  return {
    albumCount: row?.album_count ?? 0,
    trackCount: row?.track_count ?? 0,
    durationMs: row?.duration_ms ?? 0,
    playCount: row?.play_count ?? 0,
    lastPlayedAt: row?.last_played_at ?? null,
  };
});

const topTrackIds = Effect.fn("ArtistOverview.topTracks")(function* (input: {
  readonly artistId: string;
  readonly userId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`
    SELECT t.id
    FROM plays p JOIN tracks t ON t.id = p.track_id
    WHERE p.user_id = ${input.userId}
      AND t.missing = 0
      AND EXISTS (
        SELECT 1 FROM track_artists ta WHERE ta.track_id = t.id AND ta.artist_id = ${input.artistId}
      )
    GROUP BY t.id
    ORDER BY COUNT(*) DESC, MAX(p.played_at) DESC, t.id ASC
    LIMIT ${TOP_TRACK_LIMIT}`;
  return rows.map((row) => row.id);
});

const discography = Effect.fn("ArtistOverview.discography")(function* (artistId: string) {
  const sql = yield* SqlClient.SqlClient;
  const credited = yield* sql<{ id: string }>`
    SELECT al.id FROM albums al
    WHERE EXISTS (SELECT 1 FROM album_artists aa WHERE aa.album_id = al.id AND aa.artist_id = ${artistId})
      AND ${sql.unsafe(albumShown("al"))}
    ORDER BY ${sql.unsafe(ALBUM_ORDER)}`;
  const appearing = yield* sql<{ id: string }>`
    SELECT al.id FROM albums al
    WHERE EXISTS (
        SELECT 1 FROM tracks t JOIN track_artists ta ON ta.track_id = t.id
        WHERE t.album_id = al.id AND ta.artist_id = ${artistId}
          AND ${sql.unsafe(trackShown("t"))}
      )
      AND NOT EXISTS (SELECT 1 FROM album_artists aa WHERE aa.album_id = al.id AND aa.artist_id = ${artistId})
    ORDER BY ${sql.unsafe(ALBUM_ORDER)}`;
  const creditedAlbums = yield* albumsByIds(credited.map((row) => row.id));
  const inGroup = (group: DiscographyGroup): Array<AlbumDto> =>
    creditedAlbums.filter((album) => groupOf(album.releaseType) === group);
  return {
    albums: inGroup("albums"),
    singlesAndEps: inGroup("singlesAndEps"),
    compilations: inGroup("compilations"),
    appearsOn: yield* albumsByIds(appearing.map((row) => row.id)),
  };
});

const relatedArtists = Effect.fn("ArtistOverview.related")(function* (input: {
  readonly artistId: string;
  readonly userId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const since = new Date((yield* Clock.currentTimeMillis) - CO_LISTEN_WINDOW_DAYS * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const rows = yield* sql<{
    id: string;
    name: string;
    image_id: string | null;
    shared_tag_count: number;
    co_listen_days: number;
  }>`
    WITH seed_tags AS MATERIALIZED (
      SELECT tag_id FROM artist_tags WHERE artist_id = ${input.artistId}
      UNION
      SELECT alt.tag_id FROM album_artists aa JOIN album_tags alt ON alt.album_id = aa.album_id
      WHERE aa.artist_id = ${input.artistId}
      UNION
      SELECT tt.tag_id FROM track_artists ta JOIN track_tags tt ON tt.track_id = ta.track_id
      JOIN tracks t ON t.id = ta.track_id
      WHERE ta.artist_id = ${input.artistId} AND ${sql.unsafe(trackShown("t"))}
    ),
    visible_seed AS MATERIALIZED (
      SELECT s.tag_id FROM seed_tags s JOIN tags tg ON tg.id = s.tag_id
      WHERE tg.hidden = 0
      ORDER BY (SELECT COUNT(*) FROM artist_tags u WHERE u.tag_id = s.tag_id)
        + (SELECT COUNT(*) FROM album_tags u WHERE u.tag_id = s.tag_id)
        + (SELECT COUNT(*) FROM track_tags u WHERE u.tag_id = s.tag_id),
        s.tag_id
      LIMIT ${RELATED_SEED_TAG_LIMIT}
    ),
    shared_pairs AS (
      SELECT art.artist_id, art.tag_id
      FROM artist_tags art JOIN visible_seed v ON v.tag_id = art.tag_id
      UNION
      SELECT aa.artist_id, alt.tag_id
      FROM album_tags alt JOIN visible_seed v ON v.tag_id = alt.tag_id
      JOIN album_artists aa ON aa.album_id = alt.album_id
      UNION
      SELECT ta.artist_id, tt.tag_id
      FROM track_tags tt JOIN visible_seed v ON v.tag_id = tt.tag_id
      JOIN track_artists ta ON ta.track_id = tt.track_id
      JOIN tracks t ON t.id = tt.track_id
      WHERE ${sql.unsafe(trackShown("t"))}
    ),
    shared AS (
      SELECT artist_id, COUNT(*) AS shared_tags FROM shared_pairs
      WHERE artist_id <> ${input.artistId}
      GROUP BY artist_id
    ),
    seed_days AS MATERIALIZED (
      SELECT DISTINCT substr(p.played_at, 1, 10) AS day
      FROM plays p JOIN track_artists ta ON ta.track_id = p.track_id
      WHERE p.user_id = ${input.userId} AND p.played_at >= ${since}
        AND ta.artist_id = ${input.artistId}
    ),
    co_listens AS (
      SELECT ta.artist_id, COUNT(DISTINCT substr(p.played_at, 1, 10)) AS days
      FROM plays p JOIN track_artists ta ON ta.track_id = p.track_id
      WHERE p.user_id = ${input.userId} AND p.played_at >= ${since}
        AND substr(p.played_at, 1, 10) IN (SELECT day FROM seed_days)
        AND ta.artist_id <> ${input.artistId}
      GROUP BY ta.artist_id
    ),
    candidates AS (
      SELECT artist_id FROM shared UNION SELECT artist_id FROM co_listens
    )
    SELECT a.id, a.name, a.image_id,
      COALESCE(s.shared_tags, 0) AS shared_tag_count,
      COALESCE(c.days, 0) AS co_listen_days
    FROM candidates k
    JOIN artists a ON a.id = k.artist_id
    LEFT JOIN shared s ON s.artist_id = k.artist_id
    LEFT JOIN co_listens c ON c.artist_id = k.artist_id
    WHERE ${sql.unsafe(artistShown("a"))}
    ORDER BY COALESCE(s.shared_tags, 0) + COALESCE(c.days, 0) DESC,
      COALESCE(s.shared_tags, 0) DESC, a.name COLLATE NOCASE, a.id
    LIMIT ${RELATED_ARTIST_LIMIT}`;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    imageId: row.image_id,
    sharedTagCount: row.shared_tag_count,
    coListenDays: row.co_listen_days,
  }));
});

export const getArtistOverview = Effect.fn("ArtistOverview.get")(function* (input: {
  readonly artistId: string;
  readonly userId: string;
}) {
  const artist = yield* getArtist(input.artistId);
  return {
    artist,
    followed: yield* isFollowing(input),
    stats: yield* artistStats(input),
    topTracks: yield* tracksByIds(yield* topTrackIds(input), input.userId),
    discography: yield* discography(input.artistId),
    relatedArtists: yield* relatedArtists(input),
  };
});
