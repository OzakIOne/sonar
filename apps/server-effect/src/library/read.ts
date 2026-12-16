import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import {
  effectiveAssertionsForTracks,
  effectiveVersionOf,
  type AssertionView,
} from "../repositories/tags.ts";
import { primaryArtistName, withTieBreak } from "./sort-sql.ts";
import type { SqlParameter } from "../db/sql-parameter.ts";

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

export const sortClause = (input: {
  readonly table: Record<string, string>;
  readonly sort: string | undefined;
  readonly fallback: string;
  readonly uniqueColumn: string;
}) => {
  const key = input.sort ?? input.fallback;
  const clause = Object.hasOwn(input.table, key) ? input.table[key] : undefined;
  if (clause === undefined) {
    return Effect.fail(
      httpError({ status: 422, code: "invalid_sort", detail: `Unknown sort value: ${key}` }),
    );
  }
  return Effect.succeed({ key, clause: withTieBreak(clause, input.uniqueColumn) });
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

const toTrack = (input: {
  readonly row: TrackRow;
  readonly artists: ReadonlyArray<ArtistRefDto>;
  readonly tags: ReadonlyArray<AssertionView>;
  readonly version: string | null;
}): TrackDto => ({
  id: input.row.id,
  title: input.row.title,
  albumId: input.row.album_id,
  albumTitle: input.row.album_title,
  coverId: input.row.cover_id,
  artists: input.artists,
  trackNo: input.row.track_no,
  discNo: input.row.disc_no,
  durationMs: input.row.duration_ms,
  addedAt: input.row.added_at,
  releaseDate: input.row.release_date,
  isrc: input.row.isrc,
  mbid: input.row.mbid,
  path: input.row.path,
  format: input.row.format,
  bitRate: input.row.bit_rate,
  sampleRate: input.row.sample_rate,
  channels: input.row.channels,
  loudnessLufs: input.row.loudness_lufs,
  loudnessPeakDb: input.row.loudness_peak_db,
  sizeBytes: input.row.size_bytes ?? 0,
  explicit: input.row.explicit === 1,
  favorite: input.row.favorite === 1,
  playCount: input.row.play_count,
  lastPlayedAt: input.row.last_played_at,
  tags: input.tags,
  version: input.version ?? input.row.version,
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

const artistCountsFor = (artistIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const counts = new Map<string, { readonly trackCount: number; readonly albumCount: number }>();
    if (artistIds.length === 0) return counts;
    const sql = yield* SqlClient.SqlClient;
    const json = JSON.stringify(artistIds);
    const trackRows = yield* sql<{ artist_id: string; total: number }>`
      SELECT artist_id, COUNT(DISTINCT track_id) AS total
      FROM track_artists
      WHERE artist_id IN (SELECT value FROM json_each(${json}))
      GROUP BY artist_id`;
    const albumRows = yield* sql<{ artist_id: string; total: number }>`
      SELECT artist_id, COUNT(DISTINCT album_id) AS total
      FROM album_artists
      WHERE artist_id IN (SELECT value FROM json_each(${json}))
      GROUP BY artist_id`;
    for (const id of artistIds) counts.set(id, { trackCount: 0, albumCount: 0 });
    for (const row of trackRows) {
      const current = counts.get(row.artist_id);
      if (current !== undefined) {
        counts.set(row.artist_id, { trackCount: row.total, albumCount: current.albumCount });
      }
    }
    for (const row of albumRows) {
      const current = counts.get(row.artist_id);
      if (current !== undefined) {
        counts.set(row.artist_id, { trackCount: current.trackCount, albumCount: row.total });
      }
    }
    return counts;
  });

const albumStatsFor = (albumIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const stats = new Map<string, { readonly trackCount: number; readonly durationMs: number }>();
    if (albumIds.length === 0) return stats;
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ album_id: string; track_count: number; duration_ms: number }>`
      SELECT album_id, COUNT(*) AS track_count, COALESCE(SUM(duration_ms), 0) AS duration_ms
      FROM tracks
      WHERE album_id IN (SELECT value FROM json_each(${JSON.stringify(albumIds)}))
      GROUP BY album_id`;
    for (const row of rows) {
      stats.set(row.album_id, { trackCount: row.track_count, durationMs: row.duration_ms });
    }
    return stats;
  });

interface ArtistBaseRow {
  readonly id: string;
  readonly name: string;
  readonly sort_name: string;
  readonly mbid: string | null;
  readonly image_id: string | null;
  readonly added_at: string;
}

interface AlbumBaseRow {
  readonly id: string;
  readonly title: string;
  readonly sort_title: string;
  readonly year: number | null;
  readonly release_date: string | null;
  readonly release_type: string;
  readonly mbid: string | null;
  readonly cover_id: string | null;
  readonly added_at: string;
}

export const listArtists = (input: {
  readonly q: string | undefined;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { key, clause } = yield* sortClause({
      table: ARTIST_SORTS,
      sort: input.sort,
      fallback: "name",
      uniqueColumn: "a.id",
    });
    const needsCountsForSort =
      key === "trackCount" ||
      key === "-trackCount" ||
      key === "albumCount" ||
      key === "-albumCount";

    if (input.q === undefined && !needsCountsForSort) {
      const page = yield* sql<ArtistBaseRow>`
        SELECT a.id, a.name, a.sort_name, a.mbid, a.image_id, a.added_at
        FROM artists a
        ORDER BY ${sql.unsafe(clause)}
        LIMIT ${input.limit} OFFSET ${input.offset}`;
      const total =
        page.length < input.limit && input.offset === 0
          ? page.length
          : ((yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM artists`)[0]?.total ?? 0);
      const counts = yield* artistCountsFor(page.map((row) => row.id));
      return {
        items: page.map((row) => {
          const stat = counts.get(row.id);
          return toArtist({
            ...row,
            track_count: stat?.trackCount ?? 0,
            album_count: stat?.albumCount ?? 0,
          });
        }),
        total,
        limit: input.limit,
        offset: input.offset,
      } satisfies ListResult<ArtistDto>;
    }

    if (!needsCountsForSort && input.q !== undefined) {
      const needle = normalize(input.q);
      const rows = yield* sql<ArtistBaseRow>`
        SELECT a.id, a.name, a.sort_name, a.mbid, a.image_id, a.added_at
        FROM artists a
        ORDER BY ${sql.unsafe(clause)}`;
      const filtered = rows.filter((row) => normalize(row.name).includes(needle));
      const page = filtered.slice(input.offset, input.offset + input.limit);
      const counts = yield* artistCountsFor(page.map((row) => row.id));
      return {
        items: page.map((row) => {
          const stat = counts.get(row.id);
          return toArtist({
            ...row,
            track_count: stat?.trackCount ?? 0,
            album_count: stat?.albumCount ?? 0,
          });
        }),
        total: filtered.length,
        limit: input.limit,
        offset: input.offset,
      } satisfies ListResult<ArtistDto>;
    }

    const rows = yield* sql<ArtistRow>`
      SELECT a.id, a.name, a.sort_name, a.mbid, a.image_id, a.added_at,
        COALESCE(tc.total, 0) AS track_count,
        COALESCE(ac.total, 0) AS album_count
      FROM artists a
      LEFT JOIN (SELECT artist_id, COUNT(DISTINCT track_id) AS total FROM track_artists GROUP BY artist_id) tc
        ON tc.artist_id = a.id
      LEFT JOIN (SELECT artist_id, COUNT(DISTINCT album_id) AS total FROM album_artists GROUP BY artist_id) ac
        ON ac.artist_id = a.id
      ORDER BY ${sql.unsafe(clause)}`;
    const needle = input.q === undefined ? null : normalize(input.q);
    const filtered =
      needle === null ? rows : rows.filter((row) => normalize(row.name).includes(needle));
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
      return yield* Effect.fail(
        httpError({ status: 404, code: "artist_not_found", detail: "Unknown artist" }),
      );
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
    const { key, clause } = yield* sortClause({
      table: ALBUM_SORTS,
      sort: input.sort,
      fallback: "-addedAt",
      uniqueColumn: "al.id",
    });
    const needsDurationForSort = key === "durationMs" || key === "-durationMs";
    const conditions: Array<string> = [];
    const params: Array<SqlParameter> = [];
    if (input.artistId !== undefined) {
      conditions.push(
        "EXISTS (SELECT 1 FROM album_artists aa WHERE aa.album_id = al.id AND aa.artist_id = ?)",
      );
      params.push(input.artistId);
    }
    if (input.year !== undefined) {
      conditions.push("al.year = ?");
      params.push(input.year);
    }
    if (input.releaseType !== undefined) {
      conditions.push("al.release_type = ?");
      params.push(input.releaseType);
    }
    const whereSql = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;

    if (input.q === undefined && !needsDurationForSort) {
      const page = yield* sql.unsafe<AlbumBaseRow>(
        `SELECT al.id, al.title, al.sort_title, al.year, al.release_date, al.release_type,
          al.mbid, al.cover_id, al.added_at
         FROM albums al
         ${whereSql}
         ORDER BY ${clause}
         LIMIT ? OFFSET ?`,
        [...params, input.limit, input.offset],
      );
      const total =
        page.length < input.limit && input.offset === 0
          ? page.length
          : ((yield* sql.unsafe<{ total: number }>(
              `SELECT COUNT(*) AS total FROM albums al ${whereSql}`,
              params,
            ))[0]?.total ?? 0);
      const pageIds = page.map((row) => row.id);
      const stats = yield* albumStatsFor(pageIds);
      const artists = yield* artistsForAlbums(pageIds);
      return {
        items: page.map((row) => {
          const stat = stats.get(row.id);
          return toAlbum(
            { ...row, track_count: stat?.trackCount ?? 0, duration_ms: stat?.durationMs ?? 0 },
            artists.get(row.id) ?? [],
          );
        }),
        total,
        limit: input.limit,
        offset: input.offset,
      } satisfies ListResult<AlbumDto>;
    }

    if (!needsDurationForSort && input.q !== undefined) {
      const needle = normalize(input.q);
      const rows = yield* sql.unsafe<AlbumBaseRow>(
        `SELECT al.id, al.title, al.sort_title, al.year, al.release_date, al.release_type,
          al.mbid, al.cover_id, al.added_at
         FROM albums al
         ${whereSql}
         ORDER BY ${clause}`,
        params,
      );
      const filtered = rows.filter((row) => normalize(row.title).includes(needle));
      const page = filtered.slice(input.offset, input.offset + input.limit);
      const pageIds = page.map((row) => row.id);
      const stats = yield* albumStatsFor(pageIds);
      const artists = yield* artistsForAlbums(pageIds);
      return {
        items: page.map((row) => {
          const stat = stats.get(row.id);
          return toAlbum(
            { ...row, track_count: stat?.trackCount ?? 0, duration_ms: stat?.durationMs ?? 0 },
            artists.get(row.id) ?? [],
          );
        }),
        total: filtered.length,
        limit: input.limit,
        offset: input.offset,
      } satisfies ListResult<AlbumDto>;
    }

    const rows = yield* sql.unsafe<AlbumRow>(
      `SELECT al.id, al.title, al.sort_title, al.year, al.release_date, al.release_type,
        al.mbid, al.cover_id, al.added_at,
        COALESCE(ts.track_count, 0) AS track_count,
        COALESCE(ts.duration_ms, 0) AS duration_ms
       FROM albums al
       LEFT JOIN (
         SELECT album_id, COUNT(*) AS track_count, COALESCE(SUM(duration_ms), 0) AS duration_ms
         FROM tracks GROUP BY album_id
       ) ts ON ts.album_id = al.id
       ${whereSql}
       ORDER BY ${clause}`,
      params,
    );
    const needle = input.q === undefined ? null : normalize(input.q);
    const filtered =
      needle === null ? rows : rows.filter((row) => normalize(row.title).includes(needle));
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
      return yield* Effect.fail(
        httpError({ status: 404, code: "album_not_found", detail: "Unknown album" }),
      );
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
        : yield* sortClause({
            table: TRACK_SORTS,
            sort: input.sort,
            fallback: "-addedAt",
            uniqueColumn: "t.id",
          });
    const { clause } = sorting;
    const fts = input.q === undefined ? null : ftsQuery(input.q) || null;
    if (input.q !== undefined && fts === null) {
      return { items: [], total: 0, limit: input.limit, offset: input.offset };
    }
    const conditions: Array<string> = ["t.missing = 0"];
    const whereParams: Array<SqlParameter> = [];
    if (input.trackId !== undefined) {
      conditions.push("t.id = ?");
      whereParams.push(input.trackId);
    }
    if (input.albumId !== undefined) {
      conditions.push("t.album_id = ?");
      whereParams.push(input.albumId);
    }
    if (input.artistId !== undefined) {
      conditions.push(
        "EXISTS (SELECT 1 FROM track_artists ta WHERE ta.track_id = t.id AND ta.artist_id = ?)",
      );
      whereParams.push(input.artistId);
    }
    if (input.tagId !== undefined) {
      conditions.push(`t.id IN (
        SELECT tt.track_id FROM track_tags tt WHERE tt.tag_id = ?
        UNION SELECT tr.id FROM tracks tr JOIN album_tags at ON at.album_id = tr.album_id WHERE at.tag_id = ?
        UNION SELECT tr.id FROM tracks tr JOIN track_artists ta ON ta.track_id = tr.id
          JOIN artist_tags at2 ON at2.artist_id = ta.artist_id WHERE at2.tag_id = ?)`);
      whereParams.push(input.tagId, input.tagId, input.tagId);
    }
    if (fts !== null) {
      conditions.push("t.rowid IN (SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH ?)");
      whereParams.push(fts);
    }
    const whereSql = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;

    const rows = yield* sql.unsafe<TrackRow>(
      `SELECT t.id, t.title, t.album_id, COALESCE(al.title, '') AS album_title, al.cover_id AS cover_id,
        t.track_no, t.disc_no, t.duration_ms, t.added_at, t.release_date, t.isrc, t.mbid,
        t.path, t.format, t.bit_rate, t.sample_rate, t.channels, t.loudness_lufs, t.loudness_peak_db, t.size_bytes, t.explicit,
        t.version,
        EXISTS (SELECT 1 FROM track_favorites tf WHERE tf.track_id = t.id AND tf.user_id = ?) AS favorite,
        (SELECT COUNT(*) FROM plays p WHERE p.user_id = ? AND p.track_id = t.id) AS play_count,
        (SELECT MAX(p.played_at) FROM plays p WHERE p.user_id = ? AND p.track_id = t.id) AS last_played_at
      FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
      ${whereSql}
      ORDER BY ${clause}
      LIMIT ? OFFSET ?`,
      [input.userId, input.userId, input.userId, ...whereParams, input.limit, input.offset],
    );
    const totalCount =
      rows.length < input.limit && input.offset === 0
        ? rows.length
        : ((yield* sql.unsafe<{ total: number }>(
            `SELECT COUNT(*) AS total FROM tracks t ${whereSql}`,
            whereParams,
          ))[0]?.total ?? 0);
    if (rows.length === 0) {
      return {
        items: [],
        total: totalCount,
        limit: input.limit,
        offset: input.offset,
      } satisfies ListResult<TrackDto>;
    }
    const rowIds = rows.map((row) => row.id);
    const artists = yield* artistsForTracks(rowIds);
    const effectiveTags = yield* effectiveAssertionsForTracks(rowIds);
    return {
      items: rows.map((row) => {
        const trackTags = effectiveTags.get(row.id) ?? [];
        return toTrack({
          row,
          artists: artists.get(row.id) ?? [],
          tags: trackTags,
          version: effectiveVersionOf(trackTags),
        });
      }),
      total: totalCount,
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
    const items = yield* tracksByIds([trackId], userId);
    const found = items[0];
    if (found === undefined) {
      return yield* Effect.fail(
        httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
      );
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
  const rows = yield* sql<{
    tracks: number;
    bytes: number;
    duration: number;
    albums: number;
    artists: number;
    tags: number;
    playlists: number;
    last_scan_at: string | null;
  }>`
    SELECT
      (SELECT COUNT(*) FROM tracks WHERE missing = 0) AS tracks,
      (SELECT COALESCE(SUM(size_bytes), 0) FROM tracks WHERE missing = 0) AS bytes,
      (SELECT COALESCE(SUM(duration_ms), 0) FROM tracks WHERE missing = 0) AS duration,
      (SELECT COUNT(*) FROM albums) AS albums,
      (SELECT COUNT(*) FROM artists) AS artists,
      (SELECT COUNT(*) FROM tags) AS tags,
      (SELECT COUNT(*) FROM playlists WHERE owner_id = ${userId}) AS playlists,
      (SELECT finished_at FROM jobs WHERE kind = 'scan' AND state = 'succeeded'
        ORDER BY finished_at DESC LIMIT 1) AS last_scan_at`;
  const row = rows[0];
  return {
    tracks: row?.tracks ?? 0,
    albums: row?.albums ?? 0,
    artists: row?.artists ?? 0,
    tags: row?.tags ?? 0,
    playlists: row?.playlists ?? 0,
    totalBytes: row?.bytes ?? 0,
    totalDurationMs: row?.duration ?? 0,
    lastScanAt: row?.last_scan_at ?? null,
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
        toTrack({
          row,
          artists: artists.get(row.id) ?? [],
          tags: effectiveTags.get(row.id) ?? [],
          version: effectiveVersionOf(effectiveTags.get(row.id) ?? []),
        }),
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

export const albumsByIds = Effect.fn("Library.albumsByIds")(function* (ids: ReadonlyArray<string>) {
  if (ids.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<AlbumBaseRow>`
    SELECT al.id, al.title, al.sort_title, al.year, al.release_date, al.release_type,
      al.mbid, al.cover_id, al.added_at
    FROM albums al
    WHERE al.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  const stats = yield* albumStatsFor(ids);
  const artists = yield* artistsForAlbums(ids);
  const byId = new Map(
    rows.map((row) => {
      const stat = stats.get(row.id);
      return [
        row.id,
        toAlbum(
          { ...row, track_count: stat?.trackCount ?? 0, duration_ms: stat?.durationMs ?? 0 },
          artists.get(row.id) ?? [],
        ),
      ];
    }),
  );
  return ids.flatMap((id) => {
    const album = byId.get(id);
    return album === undefined ? [] : [album];
  });
});

export const artistsByIds = Effect.fn("Library.artistsByIds")(function* (
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<ArtistBaseRow>`
    SELECT a.id, a.name, a.sort_name, a.mbid, a.image_id, a.added_at
    FROM artists a
    WHERE a.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  const counts = yield* artistCountsFor(ids);
  const byId = new Map(
    rows.map((row) => {
      const stat = counts.get(row.id);
      return [
        row.id,
        toArtist({
          ...row,
          track_count: stat?.trackCount ?? 0,
          album_count: stat?.albumCount ?? 0,
        }),
      ];
    }),
  );
  return ids.flatMap((id) => {
    const artist = byId.get(id);
    return artist === undefined ? [] : [artist];
  });
});
