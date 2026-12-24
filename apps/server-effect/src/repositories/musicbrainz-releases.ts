import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export type MusicbrainzArtistState = "identified" | "ambiguous" | "not_found";

export interface MusicbrainzIdentity {
  readonly state: MusicbrainzArtistState;
  readonly mbid: string | null;
}

export interface MusicbrainzRelease {
  readonly artistMbid: string;
  readonly releaseGroupId: string;
  readonly title: string;
  readonly releaseType: string;
  readonly releaseDate: string;
}

export interface DueArtist {
  readonly id: string;
  readonly name: string;
  readonly tagged_mbid: string | null;
  readonly known_mbid: string | null;
}

export const listDueArtists = Effect.fn("MusicbrainzReleases.due")(function* (input: {
  readonly releasesBefore: string;
  readonly identityBefore: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<DueArtist>`
    SELECT a.id, a.name, a.mbid AS tagged_mbid, m.mbid AS known_mbid
    FROM artists a LEFT JOIN musicbrainz_artists m ON m.artist_id = a.id
    WHERE EXISTS (SELECT 1 FROM artist_follows f WHERE f.artist_id = a.id)
      AND (
        m.artist_id IS NULL
        OR (a.mbid IS NOT NULL AND a.mbid IS NOT m.mbid)
        OR (m.state = 'identified'
          AND (m.releases_checked_at IS NULL OR m.releases_checked_at < ${input.releasesBefore}))
        OR (m.state <> 'identified' AND m.checked_at < ${input.identityBefore})
      )
    ORDER BY random()`;
});

export const saveArtistIdentity = Effect.fn("MusicbrainzReleases.saveIdentity")(function* (input: {
  readonly artistId: string;
  readonly identity: MusicbrainzIdentity;
  readonly checkedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO musicbrainz_artists (artist_id, mbid, state, checked_at)
    SELECT id, ${input.identity.mbid}, ${input.identity.state}, ${input.checkedAt}
    FROM artists WHERE id = ${input.artistId}
    ON CONFLICT (artist_id) DO UPDATE SET
      mbid = excluded.mbid,
      state = excluded.state,
      checked_at = excluded.checked_at,
      releases_checked_at = NULL`;
});

export const replaceReleases = Effect.fn("MusicbrainzReleases.replace")(function* (input: {
  readonly artistMbids: ReadonlyArray<string>;
  readonly releases: ReadonlyArray<MusicbrainzRelease>;
  readonly checkedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const mbids = JSON.stringify(input.artistMbids);
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        DELETE FROM musicbrainz_releases
        WHERE artist_mbid IN (SELECT value FROM json_each(${mbids}))`;
      yield* sql`
        INSERT OR REPLACE INTO musicbrainz_releases
          (artist_mbid, release_group_id, title, release_type, release_date)
        SELECT value ->> 'artistMbid', value ->> 'releaseGroupId', value ->> 'title',
          value ->> 'releaseType', value ->> 'releaseDate'
        FROM json_each(${JSON.stringify(input.releases)})`;
      yield* sql`
        UPDATE musicbrainz_artists SET releases_checked_at = ${input.checkedAt}
        WHERE mbid IN (SELECT value FROM json_each(${mbids}))`;
    }),
  );
});

export const forgetUnfollowedArtists = Effect.fn("MusicbrainzReleases.forgetUnfollowed")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      DELETE FROM musicbrainz_artists
      WHERE artist_id NOT IN (SELECT artist_id FROM artist_follows)`;
    yield* sql`
      DELETE FROM musicbrainz_releases
      WHERE artist_mbid NOT IN (SELECT mbid FROM musicbrainz_artists WHERE mbid IS NOT NULL)`;
  },
);

export const musicbrainzIdentities = Effect.fn("MusicbrainzReleases.identities")(function* (
  artistIds: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    artist_id: string;
    mbid: string | null;
    state: MusicbrainzArtistState;
    releases_checked_at: string | null;
  }>`
    SELECT artist_id, mbid, state, releases_checked_at FROM musicbrainz_artists
    WHERE artist_id IN (SELECT value FROM json_each(${JSON.stringify(artistIds)}))`;
  return new Map(
    rows.map((row) => [
      row.artist_id,
      { mbid: row.mbid, state: row.state, listed: row.releases_checked_at !== null },
    ]),
  );
});

export const releasesOfMusicbrainzArtists = Effect.fn("MusicbrainzReleases.ofArtists")(function* (
  mbids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<MusicbrainzRelease>`
    SELECT artist_mbid AS "artistMbid", release_group_id AS "releaseGroupId", title,
      release_type AS "releaseType", release_date AS "releaseDate"
    FROM musicbrainz_releases
    WHERE artist_mbid IN (SELECT value FROM json_each(${JSON.stringify(mbids)}))`;
});
