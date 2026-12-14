import { Clock, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

const secondPrecision = (millis: number): string =>
  new Date(Math.floor(millis / 1000) * 1000).toISOString().replace(".000Z", "Z");

export interface FollowedArtist {
  readonly id: string;
  readonly name: string;
  readonly mbid: string | null;
}

export const followArtist = Effect.fn("ArtistFollows.follow")(function* (input: {
  readonly userId: string;
  readonly artistId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const artists = yield* sql<{
        id: string;
      }>`SELECT id FROM artists WHERE id = ${input.artistId}`;
      if (artists.length === 0) return Option.none<string>();
      const now = secondPrecision(yield* Clock.currentTimeMillis);
      yield* sql`
        INSERT INTO artist_follows (user_id, artist_id, created_at)
        VALUES (${input.userId}, ${input.artistId}, ${now})
        ON CONFLICT (user_id, artist_id) DO NOTHING`;
      const rows = yield* sql<{ created_at: string }>`
        SELECT created_at FROM artist_follows
        WHERE user_id = ${input.userId} AND artist_id = ${input.artistId}`;
      return Option.some(rows[0]?.created_at ?? now);
    }),
  );
});

export const unfollowArtist = Effect.fn("ArtistFollows.unfollow")(function* (input: {
  readonly userId: string;
  readonly artistId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const artists = yield* sql<{ id: string }>`SELECT id FROM artists WHERE id = ${input.artistId}`;
  if (artists.length === 0) return false;
  yield* sql`
    DELETE FROM artist_follows WHERE user_id = ${input.userId} AND artist_id = ${input.artistId}`;
  return true;
});

export const isFollowing = Effect.fn("ArtistFollows.isFollowing")(function* (input: {
  readonly userId: string;
  readonly artistId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ artist_id: string }>`
    SELECT artist_id FROM artist_follows
    WHERE user_id = ${input.userId} AND artist_id = ${input.artistId}`;
  return rows.length > 0;
});

export const listFollowPage = Effect.fn("ArtistFollows.page")(function* (input: {
  readonly userId: string;
  readonly limit: number;
  readonly offset: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ artist_id: string; created_at: string }>`
    SELECT artist_id, created_at FROM artist_follows
    WHERE user_id = ${input.userId}
    ORDER BY created_at DESC, artist_id ASC
    LIMIT ${input.limit} OFFSET ${input.offset}`;
  const totals = yield* sql<{ total: number }>`
    SELECT COUNT(*) AS total FROM artist_follows WHERE user_id = ${input.userId}`;
  return {
    rows: rows.map((row) => ({ artistId: row.artist_id, followedAt: row.created_at })),
    total: totals[0]?.total ?? 0,
  };
});

export const followedArtists = Effect.fn("ArtistFollows.artists")(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<FollowedArtist>`
    SELECT a.id, a.name, a.mbid
    FROM artist_follows f JOIN artists a ON a.id = f.artist_id
    WHERE f.user_id = ${userId}
    ORDER BY a.name COLLATE NOCASE, a.id`;
  return rows;
});

export const ownedAlbumsOf = Effect.fn("ArtistFollows.ownedAlbums")(function* (
  artistIds: ReadonlyArray<string>,
) {
  if (artistIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ artist_id: string; album_id: string; title: string; mbid: string | null }>`
    SELECT aa.artist_id, al.id AS album_id, al.title, al.mbid
    FROM album_artists aa JOIN albums al ON al.id = aa.album_id
    WHERE aa.artist_id IN (SELECT value FROM json_each(${JSON.stringify(artistIds)}))
    ORDER BY al.added_at, al.id`;
});

export const albumIdsByMbid = Effect.fn("ArtistFollows.albumIdsByMbid")(function* (
  mbids: ReadonlyArray<string>,
) {
  if (mbids.length === 0) return new Map<string, string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; mbid: string }>`
    SELECT id, mbid FROM albums
    WHERE mbid IN (SELECT value FROM json_each(${JSON.stringify(mbids)}))`;
  return new Map(rows.map((row) => [row.mbid, row.id]));
});
