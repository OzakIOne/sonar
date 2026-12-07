import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import {
  effectiveAssertionsForTracks,
  effectiveVersionOf,
  type AssertionView,
} from "../repositories/tags.ts";
import { primaryArtistName, withTieBreak } from "./sort-sql.ts";

export interface ListResult<T> {
  readonly items: ReadonlyArray<T>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export interface ArtistDto {
  readonly id: string;
  readonly name: string;
  readonly sortName: string;
  readonly mbid: string | null;
  readonly imageId: string | null;
  readonly trackCount: number;
  readonly albumCount: number;
  readonly addedAt: string;
}

export interface ArtistRefDto {
  readonly id: string;
  readonly name: string;
  readonly role: string | null;
}

export interface AlbumDto {
  readonly id: string;
  readonly title: string;
  readonly sortTitle: string;
  readonly year: number | null;
  readonly releaseDate: string | null;
  readonly releaseType: string;
  readonly mbid: string | null;
  readonly coverId: string | null;
  readonly trackCount: number;
  readonly durationMs: number;
  readonly addedAt: string;
  readonly artists: ReadonlyArray<ArtistRefDto>;
}

export interface TrackDto {
  readonly id: string;
  readonly title: string;
  readonly albumId: string;
  readonly albumTitle: string;
  readonly coverId: string | null;
  readonly artists: ReadonlyArray<ArtistRefDto>;
  readonly trackNo: number | null;
  readonly discNo: number | null;
  readonly durationMs: number;
  readonly addedAt: string;
  readonly releaseDate: string | null;
  readonly isrc: string | null;
  readonly mbid: string | null;
  readonly path: string;
  readonly format: string;
  readonly bitRate: number | null;
  readonly sampleRate: number | null;
  readonly channels: number | null;
  readonly loudnessLufs: number | null;
  readonly loudnessPeakDb: number | null;
  readonly sizeBytes: number;
  readonly explicit: boolean;
  readonly favorite: boolean;
  readonly playCount: number;
  readonly lastPlayedAt: string | null;
  readonly tags: ReadonlyArray<AssertionView>;
  readonly version: string | null;
}

interface ArtistRow {
  readonly id: string;
  readonly name: string;
  readonly sort_name: string;
  readonly mbid: string | null;
  readonly image_id: string | null;
  readonly added_at: string;
  readonly track_count: number;
  readonly album_count: number;
}

interface AlbumRow {
  readonly id: string;
  readonly title: string;
  readonly sort_title: string;
  readonly year: number | null;
  readonly release_date: string | null;
  readonly release_type: string;
  readonly mbid: string | null;
  readonly cover_id: string | null;
  readonly added_at: string;
  readonly track_count: number;
  readonly duration_ms: number;
}

interface TrackRow {
  readonly id: string;
  readonly title: string;
  readonly album_id: string;
  readonly album_title: string;
  readonly cover_id: string | null;
  readonly track_no: number | null;
  readonly disc_no: number | null;
  readonly duration_ms: number;
  readonly added_at: string;
  readonly release_date: string | null;
  readonly isrc: string | null;
  readonly mbid: string | null;
  readonly path: string;
  readonly format: string;
  readonly bit_rate: number | null;
  readonly sample_rate: number | null;
  readonly channels: number | null;
  readonly loudness_lufs: number | null;
  readonly loudness_peak_db: number | null;
  readonly size_bytes: number | null;
  readonly explicit: number;
  readonly favorite: number;
  readonly version: string | null;
  readonly play_count: number;
  readonly last_played_at: string | null;
}

const ARTIST_SORTS: Record<string, string> = {
  name: "a.name COLLATE NOCASE ASC",
  "-name": "a.name COLLATE NOCASE DESC",
  addedAt: "a.added_at ASC",
  "-addedAt": "a.added_at DESC",
  trackCount: "track_count ASC",
  "-trackCount": "track_count DESC",
  albumCount: "album_count ASC",
  "-albumCount": "album_count DESC",
};

const ALBUM_SORTS: Record<string, string> = {
  title: "al.sort_title COLLATE NOCASE ASC",
  "-title": "al.sort_title COLLATE NOCASE DESC",
  year: "al.year ASC",
  "-year": "al.year DESC",
  addedAt: "al.added_at ASC",
  "-addedAt": "al.added_at DESC",
  durationMs: "duration_ms ASC",
  "-durationMs": "duration_ms DESC",
};

const TRACK_SORTS: Record<string, string> = {
  title: "t.title COLLATE NOCASE ASC",
  "-title": "t.title COLLATE NOCASE DESC",
  artist: `${primaryArtistName("t")} COLLATE NOCASE ASC`,
  "-artist": `${primaryArtistName("t")} COLLATE NOCASE DESC`,
  album: "album_title COLLATE NOCASE ASC",
  "-album": "album_title COLLATE NOCASE DESC",
  addedAt: "t.added_at ASC",
  "-addedAt": "t.added_at DESC",
  releaseDate: "t.release_date ASC",
  "-releaseDate": "t.release_date DESC",
  durationMs: "t.duration_ms ASC",
  "-durationMs": "t.duration_ms DESC",
  playCount: "play_count ASC",
  "-playCount": "play_count DESC",
};

const ftsQuery = (value: string): string => {
  const tokens = value
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0)
    .map((token) => `"${token}"`);
  if (tokens.length === 0) return "";
  return `{title artists} : (${tokens.join(" AND ")})`;
};

const normalize = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

export const sortClause = (
  table: Record<string, string>,
  sort: string | undefined,
  fallback: string,
  uniqueColumn: string,
) => {
  const key = sort ?? fallback;
  const clause = Object.hasOwn(table, key) ? table[key] : undefined;
  if (clause === undefined) {
    return Effect.fail(httpError(422, "invalid_sort", `Unknown sort value: ${key}`));
  }
  return Effect.succeed({ key, clause: withTieBreak(clause, uniqueColumn) });
};

const toArtist = (row: ArtistRow): ArtistDto => ({
  id: row.id,
  name: row.name,
  sortName: row.sort_name,
  mbid: row.mbid,
  imageId: row.image_id,
  trackCount: row.track_count,
  albumCount: row.album_count,
  addedAt: row.added_at,
});

const toAlbum = (row: AlbumRow, artists: ReadonlyArray<ArtistRefDto>): AlbumDto => ({
  id: row.id,
  title: row.title,
  sortTitle: row.sort_title,
  year: row.year,
  releaseDate: row.release_date,
  releaseType: row.release_type,
  mbid: row.mbid,
  coverId: row.cover_id,
  trackCount: row.track_count,
  durationMs: row.duration_ms,
  addedAt: row.added_at,
  artists,
});

const toTrack = (
  row: TrackRow,
  artists: ReadonlyArray<ArtistRefDto>,
  tags: ReadonlyArray<AssertionView>,
  version: string | null,
): TrackDto => ({
  id: row.id,
  title: row.title,
  albumId: row.album_id,
  albumTitle: row.album_title,
  coverId: row.cover_id,
  artists,
  trackNo: row.track_no,
  discNo: row.disc_no,
  durationMs: row.duration_ms,
  addedAt: row.added_at,
  releaseDate: row.release_date,
  isrc: row.isrc,
  mbid: row.mbid,
  path: row.path,
  format: row.format,
  bitRate: row.bit_rate,
  sampleRate: row.sample_rate,
  channels: row.channels,
  loudnessLufs: row.loudness_lufs,
  loudnessPeakDb: row.loudness_peak_db,
  sizeBytes: row.size_bytes ?? 0,
  explicit: row.explicit === 1,
  favorite: row.favorite === 1,
  playCount: row.play_count,
  lastPlayedAt: row.last_played_at,
  tags,
  version: version ?? row.version,
});

const artistsForAlbums = (albumIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (albumIds.length === 0) return new Map<string, ReadonlyArray<ArtistRefDto>>();
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ album_id: string; id: string; name: string; role: string | null }>`
      SELECT aa.album_id, a.id, a.name, aa.role
      FROM album_artists aa JOIN artists a ON a.id = aa.artist_id
      WHERE aa.album_id IN (SELECT value FROM json_each(${JSON.stringify(albumIds)}))
      ORDER BY aa.position`;
    const grouped = new Map<string, ArtistRefDto[]>();
    for (const row of rows) {
      const list = grouped.get(row.album_id) ?? [];
      list.push({ id: row.id, name: row.name, role: row.role });
      grouped.set(row.album_id, list);
    }
    return grouped;
  });

const artistsForTracks = (trackIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (trackIds.length === 0) return new Map<string, ReadonlyArray<ArtistRefDto>>();
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ track_id: string; id: string; name: string; role: string | null }>`
      SELECT ta.track_id, a.id, a.name, ta.role
      FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
      WHERE ta.track_id IN (SELECT value FROM json_each(${JSON.stringify(trackIds)}))
      ORDER BY ta.position`;
    const grouped = new Map<string, ArtistRefDto[]>();
    for (const row of rows) {
      const list = grouped.get(row.track_id) ?? [];
      list.push({ id: row.id, name: row.name, role: row.role });
      grouped.set(row.track_id, list);
    }
    return grouped;
  });

export const listArtists = (input: {
  readonly q: string | undefined;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { clause } = yield* sortClause(ARTIST_SORTS, input.sort, "name", "a.id");
    const rows = yield* sql<ArtistRow>`
      SELECT a.id, a.name, a.sort_name, a.mbid, a.image_id, a.added_at,
        (SELECT COUNT(DISTINCT ta.track_id) FROM track_artists ta WHERE ta.artist_id = a.id) AS track_count,
        (SELECT COUNT(DISTINCT aa.album_id) FROM album_artists aa WHERE aa.artist_id = a.id) AS album_count
      FROM artists a
      ORDER BY ${sql.unsafe(clause)}`;
    const filtered =
      input.q === undefined
        ? rows
        : rows.filter((row) => normalize(row.name).includes(normalize(input.q ?? "")));
    return {
      items: filtered.slice(input.offset, input.offset + input.limit).map(toArtist),
      total: filtered.length,
      limit: input.limit,
      offset: input.offset,
    } satisfies ListResult<ArtistDto>;
  });

export const getArtist = (artistId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<ArtistRow>`
      SELECT a.id, a.name, a.sort_name, a.mbid, a.image_id, a.added_at,
        (SELECT COUNT(DISTINCT ta.track_id) FROM track_artists ta WHERE ta.artist_id = a.id) AS track_count,
        (SELECT COUNT(DISTINCT aa.album_id) FROM album_artists aa WHERE aa.artist_id = a.id) AS album_count
      FROM artists a WHERE a.id = ${artistId}`;
    const row = rows[0];
    if (row === undefined) {
      return yield* Effect.fail(httpError(404, "artist_not_found", "Unknown artist"));
    }
    return toArtist(row);
  });

export const listAlbums = (input: {
  readonly q: string | undefined;
  readonly artistId: string | undefined;
  readonly year: number | undefined;
  readonly releaseType: string | undefined;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { clause } = yield* sortClause(ALBUM_SORTS, input.sort, "-addedAt", "al.id");
    const rows = yield* sql<AlbumRow>`
      SELECT al.id, al.title, al.sort_title, al.year, al.release_date, al.release_type,
        al.mbid, al.cover_id, al.added_at,
        (SELECT COUNT(*) FROM tracks t WHERE t.album_id = al.id) AS track_count,
        (SELECT COALESCE(SUM(t.duration_ms), 0) FROM tracks t WHERE t.album_id = al.id) AS duration_ms
      FROM albums al
      WHERE (${input.artistId ?? null} IS NULL OR EXISTS (
          SELECT 1 FROM album_artists aa WHERE aa.album_id = al.id AND aa.artist_id = ${input.artistId ?? null}))
        AND (${input.year ?? null} IS NULL OR al.year = ${input.year ?? null})
        AND (${input.releaseType ?? null} IS NULL OR al.release_type = ${input.releaseType ?? null})
      ORDER BY ${sql.unsafe(clause)}`;
    const filtered =
      input.q === undefined
        ? rows
        : rows.filter((row) => normalize(row.title).includes(normalize(input.q ?? "")));
    const page = filtered.slice(input.offset, input.offset + input.limit);
    const artists = yield* artistsForAlbums(page.map((row) => row.id));
    return {
      items: page.map((row) => toAlbum(row, artists.get(row.id) ?? [])),
      total: filtered.length,
      limit: input.limit,
      offset: input.offset,
    } satisfies ListResult<AlbumDto>;
  });

const loadAlbum = (albumId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<AlbumRow>`
      SELECT al.id, al.title, al.sort_title, al.year, al.release_date, al.release_type,
        al.mbid, al.cover_id, al.added_at,
        (SELECT COUNT(*) FROM tracks t WHERE t.album_id = al.id) AS track_count,
        (SELECT COALESCE(SUM(t.duration_ms), 0) FROM tracks t WHERE t.album_id = al.id) AS duration_ms
      FROM albums al WHERE al.id = ${albumId}`;
    return rows[0];
  });

export const getAlbum = (albumId: string, userId: string) =>
  Effect.gen(function* () {
    const row = yield* loadAlbum(albumId);
    if (row === undefined) {
      return yield* Effect.fail(httpError(404, "album_not_found", "Unknown album"));
    }
    const artists = yield* artistsForAlbums([row.id]);
    const tracks = yield* queryTracks({
      q: undefined,
      albumId,
      artistId: undefined,
      tagId: undefined,
      sort: undefined,
      albumOrder: true,
      limit: 200,
      offset: 0,
      userId,
    });
    return { ...toAlbum(row, artists.get(row.id) ?? []), tracks: tracks.items };
  });

const queryTracks = (input: {
  readonly albumOrder?: boolean | undefined;
  readonly trackId?: string | undefined;
  readonly q: string | undefined;
  readonly albumId: string | undefined;
  readonly artistId: string | undefined;
  readonly tagId: string | undefined;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
  readonly userId: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const sorting =
      input.albumOrder === true
        ? { key: "albumOrder", clause: withTieBreak("t.disc_no ASC, t.track_no ASC", "t.id") }
        : yield* sortClause(TRACK_SORTS, input.sort, "-addedAt", "t.id");
    const { clause } = sorting;
    const fts = input.q === undefined ? null : ftsQuery(input.q) || null;
    if (input.q !== undefined && fts === null) {
      return { items: [], total: 0, limit: input.limit, offset: input.offset };
    }
    const rows = yield* sql<TrackRow>`
      SELECT t.id, t.title, t.album_id, COALESCE(al.title, '') AS album_title, al.cover_id AS cover_id,
        t.track_no, t.disc_no, t.duration_ms, t.added_at, t.release_date, t.isrc, t.mbid,
        t.path, t.format, t.bit_rate, t.sample_rate, t.channels, t.loudness_lufs, t.loudness_peak_db, t.size_bytes, t.explicit,
        t.version,
        EXISTS (SELECT 1 FROM track_favorites tf WHERE tf.track_id = t.id AND tf.user_id = ${input.userId}) AS favorite,
        (SELECT COUNT(*) FROM plays p WHERE p.track_id = t.id AND p.user_id = ${input.userId}) AS play_count,
        (SELECT MAX(p.played_at) FROM plays p WHERE p.track_id = t.id AND p.user_id = ${input.userId}) AS last_played_at
      FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
      WHERE (${input.trackId ?? null} IS NULL OR t.id = ${input.trackId ?? null})
        AND (${input.albumId ?? null} IS NULL OR t.album_id = ${input.albumId ?? null})
        AND (${input.artistId ?? null} IS NULL OR EXISTS (
          SELECT 1 FROM track_artists ta WHERE ta.track_id = t.id AND ta.artist_id = ${input.artistId ?? null}))
        AND (${input.tagId ?? null} IS NULL OR t.id IN (
          SELECT tt.track_id FROM track_tags tt WHERE tt.tag_id = ${input.tagId ?? null}
          UNION SELECT tr.id FROM tracks tr JOIN album_tags at ON at.album_id = tr.album_id WHERE at.tag_id = ${input.tagId ?? null}
          UNION SELECT tr.id FROM tracks tr JOIN track_artists ta ON ta.track_id = tr.id
            JOIN artist_tags at2 ON at2.artist_id = ta.artist_id WHERE at2.tag_id = ${input.tagId ?? null}))
        AND (${fts ?? null} IS NULL OR t.rowid IN (
          SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH ${fts ?? ""}))
      ORDER BY ${sql.unsafe(clause)}
      LIMIT ${input.limit} OFFSET ${input.offset}`;
    const total = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM tracks t
      LEFT JOIN albums al ON al.id = t.album_id
      WHERE (${input.trackId ?? null} IS NULL OR t.id = ${input.trackId ?? null})
        AND (${input.albumId ?? null} IS NULL OR t.album_id = ${input.albumId ?? null})
        AND (${input.artistId ?? null} IS NULL OR EXISTS (
          SELECT 1 FROM track_artists ta WHERE ta.track_id = t.id AND ta.artist_id = ${input.artistId ?? null}))
        AND (${input.tagId ?? null} IS NULL OR t.id IN (
          SELECT tt.track_id FROM track_tags tt WHERE tt.tag_id = ${input.tagId ?? null}
          UNION SELECT tr.id FROM tracks tr JOIN album_tags at ON at.album_id = tr.album_id WHERE at.tag_id = ${input.tagId ?? null}
          UNION SELECT tr.id FROM tracks tr JOIN track_artists ta ON ta.track_id = tr.id
            JOIN artist_tags at2 ON at2.artist_id = ta.artist_id WHERE at2.tag_id = ${input.tagId ?? null}))
        AND (${fts ?? null} IS NULL OR t.rowid IN (
          SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH ${fts ?? ""}))`;
    const artists = yield* artistsForTracks(rows.map((row) => row.id));
    const effectiveTags = yield* effectiveAssertionsForTracks(rows.map((row) => row.id));
    return {
      items: rows.map((row) =>
        toTrack(
          row,
          artists.get(row.id) ?? [],
          effectiveTags.get(row.id) ?? [],
          effectiveVersionOf(effectiveTags.get(row.id) ?? []),
        ),
      ),
      total: total[0]?.total ?? 0,
      limit: input.limit,
      offset: input.offset,
    } satisfies ListResult<TrackDto>;
  });

export const listTracks = (input: {
  readonly q: string | undefined;
  readonly albumId: string | undefined;
  readonly artistId: string | undefined;
  readonly tagId: string | undefined;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
  readonly userId: string;
}) => queryTracks(input);

export const getTrack = (trackId: string, userId: string) =>
  Effect.gen(function* () {
    const result = yield* queryTracks({
      trackId,
      q: undefined,
      albumId: undefined,
      artistId: undefined,
      tagId: undefined,
      sort: undefined,
      limit: 1,
      offset: 0,
      userId,
    });
    const found = result.items[0];
    if (found === undefined) {
      return yield* Effect.fail(httpError(404, "track_not_found", "Unknown track"));
    }
    return found;
  });

export const search = (input: {
  readonly q: string;
  readonly types: ReadonlyArray<string>;
  readonly limit: number;
  readonly offset: number;
  readonly userId: string;
}) =>
  Effect.gen(function* () {
    const wanted = (type: string): boolean =>
      input.types.length === 0 || input.types.includes(type);
    const empty = { items: [], total: 0, limit: input.limit, offset: input.offset } as const;
    const tracks = wanted("track")
      ? yield* queryTracks({
          q: input.q,
          albumId: undefined,
          artistId: undefined,
          tagId: undefined,
          sort: undefined,
          limit: input.limit,
          offset: input.offset,
          userId: input.userId,
        })
      : empty;
    const albums = wanted("album")
      ? yield* listAlbums({
          q: input.q,
          artistId: undefined,
          year: undefined,
          releaseType: undefined,
          sort: undefined,
          limit: input.limit,
          offset: input.offset,
        })
      : empty;
    const artists = wanted("artist")
      ? yield* listArtists({
          q: input.q,
          sort: undefined,
          limit: input.limit,
          offset: input.offset,
        })
      : empty;
    return {
      query: input.q,
      tracks,
      albums,
      artists,
      tags: empty,
    };
  });

export const existsTrack = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`SELECT id FROM tracks WHERE id = ${id}`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const libraryStats = Effect.fn("Library.stats")(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  const tracks = yield* sql<{ total: number; bytes: number; duration: number }>`
    SELECT COUNT(*) AS total, COALESCE(SUM(size_bytes), 0) AS bytes,
           COALESCE(SUM(duration_ms), 0) AS duration FROM tracks`;
  const albums = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM albums`;
  const artists = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM artists`;
  const tags = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM tags`;
  const playlists = yield* sql<{ total: number }>`
    SELECT COUNT(*) AS total FROM playlists WHERE owner_id = ${userId}`;
  const scans = yield* sql<{ finished_at: string | null }>`
    SELECT finished_at FROM jobs WHERE kind = 'scan' AND state = 'succeeded'
    ORDER BY finished_at DESC LIMIT 1`;
  return {
    tracks: tracks[0]?.total ?? 0,
    albums: albums[0]?.total ?? 0,
    artists: artists[0]?.total ?? 0,
    tags: tags[0]?.total ?? 0,
    playlists: playlists[0]?.total ?? 0,
    totalBytes: tracks[0]?.bytes ?? 0,
    totalDurationMs: tracks[0]?.duration ?? 0,
    lastScanAt: scans[0]?.finished_at ?? null,
  };
});

export const tracksByIds = (ids: ReadonlyArray<string>, userId: string) =>
  Effect.gen(function* () {
    if (ids.length === 0) return [];
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<TrackRow>`
      SELECT t.id, t.title, t.album_id, COALESCE(al.title, '') AS album_title, al.cover_id AS cover_id,
        t.track_no, t.disc_no, t.duration_ms, t.added_at, t.release_date, t.isrc, t.mbid,
        t.path, t.format, t.bit_rate, t.sample_rate, t.channels, t.loudness_lufs, t.loudness_peak_db, t.size_bytes, t.explicit,
        t.version,
        EXISTS (SELECT 1 FROM track_favorites tf WHERE tf.track_id = t.id AND tf.user_id = ${userId}) AS favorite,
        (SELECT COUNT(*) FROM plays p WHERE p.track_id = t.id AND p.user_id = ${userId}) AS play_count,
        (SELECT MAX(p.played_at) FROM plays p WHERE p.track_id = t.id AND p.user_id = ${userId}) AS last_played_at
      FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
      WHERE t.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
    const artists = yield* artistsForTracks(rows.map((row) => row.id));
    const effectiveTags = yield* effectiveAssertionsForTracks(rows.map((row) => row.id));
    const byId = new Map(
      rows.map((row) => [
        row.id,
        toTrack(
          row,
          artists.get(row.id) ?? [],
          effectiveTags.get(row.id) ?? [],
          effectiveVersionOf(effectiveTags.get(row.id) ?? []),
        ),
      ]),
    );
    return ids.flatMap((id) => {
      const track = byId.get(id);
      return track === undefined ? [] : [track];
    });
  });

export const listTracksForTag = (input: {
  readonly tagId: string;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
  readonly userId: string;
}) =>
  queryTracks({
    q: undefined,
    albumId: undefined,
    artistId: undefined,
    tagId: input.tagId,
    sort: input.sort,
    limit: input.limit,
    offset: input.offset,
    userId: input.userId,
  });
