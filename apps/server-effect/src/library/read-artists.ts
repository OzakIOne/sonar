import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { SqlParameter } from "../db/sql-parameter.ts";
import { httpError } from "../http/problem.ts";
import { firstNonEmpty, textFilters, type TextFilter } from "./fts.ts";
import { sortClause, type ListResult } from "./sort-sql.ts";
import { albumShown, artistShown, trackShown } from "../repositories/track-visibility.ts";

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

const artistCountsFor = (artistIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const counts = new Map<string, { readonly trackCount: number; readonly albumCount: number }>();
    if (artistIds.length === 0) return counts;
    const sql = yield* SqlClient.SqlClient;
    const json = JSON.stringify(artistIds);
    const trackRows = yield* sql<{ artist_id: string; total: number }>`
      SELECT artist_id, COUNT(DISTINCT track_id) AS total
      FROM track_artists ta JOIN tracks t ON t.id = ta.track_id
      WHERE ${sql.unsafe(trackShown("t"))} AND artist_id IN (SELECT value FROM json_each(${json}))
      GROUP BY artist_id`;
    const albumRows = yield* sql<{ artist_id: string; total: number }>`
      SELECT artist_id, COUNT(DISTINCT album_id) AS total
      FROM album_artists aa JOIN albums al ON al.id = aa.album_id
      WHERE ${sql.unsafe(albumShown("al"))} AND artist_id IN (SELECT value FROM json_each(${json}))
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

interface ArtistBaseRow {
  readonly id: string;
  readonly name: string;
  readonly sort_name: string;
  readonly mbid: string | null;
  readonly image_id: string | null;
  readonly added_at: string;
}

export const listArtists = (input: {
  readonly q: string | undefined;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
  readonly rank?: boolean | undefined;
  readonly favoritesOf?: string | undefined;
  readonly extraWhere?:
    | { readonly clause: string; readonly params: ReadonlyArray<SqlParameter> }
    | undefined;
}) =>
  Effect.gen(function* () {
    const { key, clause } = yield* sortClause({
      table: ARTIST_SORTS,
      sort: input.sort,
      fallback: "name",
      uniqueColumn: "a.id",
    });
    const empty: ListResult<ArtistDto> = {
      items: [],
      total: 0,
      limit: input.limit,
      offset: input.offset,
    };
    return yield* firstNonEmpty({
      filters: textFilters({
        q: input.q,
        table: "artists_fts",
        alias: "a",
        columns: ["name"],
        likeExpressions: ["a.name"],
      }),
      empty,
      run: (filter) => artistPage({ ...input, filter, key, clause }),
    });
  });

const artistPage = (input: {
  readonly filter: TextFilter;
  readonly key: string;
  readonly clause: string;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
  readonly rank?: boolean | undefined;
  readonly favoritesOf?: string | undefined;
  readonly extraWhere?:
    | { readonly clause: string; readonly params: ReadonlyArray<SqlParameter> }
    | undefined;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const key = input.key;
    const join = input.filter.join;
    const conditions = [artistShown("a")];
    const matchParams: Array<SqlParameter> = [...input.filter.params];
    if (input.filter.condition !== null) conditions.push(input.filter.condition);
    if (input.favoritesOf !== undefined) {
      conditions.push(
        "EXISTS (SELECT 1 FROM artist_stars s WHERE s.artist_id = a.id AND s.user_id = ?)",
      );
      matchParams.push(input.favoritesOf);
    }
    if (input.extraWhere !== undefined) {
      conditions.push(input.extraWhere.clause);
      matchParams.push(...input.extraWhere.params);
    }
    const whereSql = `WHERE ${conditions.join(" AND ")}`;
    const order =
      input.rank === true && input.filter.ranked && input.sort === undefined
        ? "m.match_rank ASC, a.id ASC"
        : input.clause;
    const needsCountsForSort =
      key === "trackCount" ||
      key === "-trackCount" ||
      key === "albumCount" ||
      key === "-albumCount";
    const total =
      (yield* sql.unsafe<{ total: number }>(
        `SELECT COUNT(*) AS total FROM artists a ${join} ${whereSql}`,
        matchParams,
      ))[0]?.total ?? 0;

    if (needsCountsForSort) {
      const rows = yield* sql.unsafe<ArtistRow>(
        `SELECT a.id, a.name, a.sort_name, a.mbid, a.image_id, a.added_at,
          COALESCE(tc.total, 0) AS track_count,
          COALESCE(ac.total, 0) AS album_count
        FROM artists a
        ${join}
        LEFT JOIN (
          SELECT artist_id, COUNT(DISTINCT track_id) AS total
          FROM track_artists ta JOIN tracks t ON t.id = ta.track_id
          WHERE ${trackShown("t")} GROUP BY artist_id
        ) tc
          ON tc.artist_id = a.id
        LEFT JOIN (
          SELECT artist_id, COUNT(DISTINCT album_id) AS total
          FROM album_artists aa JOIN albums al ON al.id = aa.album_id
          WHERE ${albumShown("al")} GROUP BY artist_id
        ) ac
          ON ac.artist_id = a.id
        ${whereSql}
        ORDER BY ${order}
        LIMIT ? OFFSET ?`,
        [...matchParams, input.limit, input.offset],
      );
      return {
        items: rows.map(toArtist),
        total,
        limit: input.limit,
        offset: input.offset,
      } satisfies ListResult<ArtistDto>;
    }

    const page = yield* sql.unsafe<ArtistBaseRow>(
      `SELECT a.id, a.name, a.sort_name, a.mbid, a.image_id, a.added_at
      FROM artists a
      ${join}
      ${whereSql}
      ORDER BY ${order}
      LIMIT ? OFFSET ?`,
      [...matchParams, input.limit, input.offset],
    );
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
  });

export const getArtist = (artistId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<ArtistRow>`
      SELECT a.id, a.name, a.sort_name, a.mbid, a.image_id, a.added_at,
        (SELECT COUNT(DISTINCT ta.track_id) FROM track_artists ta JOIN tracks t ON t.id = ta.track_id
          WHERE ta.artist_id = a.id AND ${sql.unsafe(trackShown("t"))}) AS track_count,
        (SELECT COUNT(DISTINCT aa.album_id) FROM album_artists aa JOIN albums al ON al.id = aa.album_id
          WHERE aa.artist_id = a.id AND ${sql.unsafe(albumShown("al"))}) AS album_count
      FROM artists a WHERE a.id = ${artistId}`;
    const row = rows[0];
    if (row === undefined) {
      return yield* Effect.fail(
        httpError({ status: 404, code: "artist_not_found", detail: "Unknown artist" }),
      );
    }
    return toArtist(row);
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
