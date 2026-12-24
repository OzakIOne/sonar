import { Effect } from "effect";
import { httpError } from "../http/problem.ts";

export interface ListResult<T> {
  readonly items: ReadonlyArray<T>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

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

export const withTieBreak = (clause: string, uniqueColumn: string): string =>
  `${clause}, ${uniqueColumn} ASC`;

export const primaryArtistName = (trackAlias: string): string =>
  `COALESCE(
    (SELECT a.name FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
      WHERE ta.track_id = ${trackAlias}.id AND ta.role = 'primary' ORDER BY ta.position LIMIT 1),
    (SELECT a.name FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
      WHERE ta.track_id = ${trackAlias}.id ORDER BY ta.position LIMIT 1)
  )`;

export const sortSql = (sort: string): { readonly clause: string; readonly needsUser: boolean } => {
  const descending = sort.startsWith("-");
  const field = descending ? sort.slice(1) : sort;
  const direction = descending ? "DESC" : "ASC";
  switch (field) {
    case "title":
      return { clause: `t.title COLLATE NOCASE ${direction}`, needsUser: false };
    case "artist":
      return {
        clause: `${primaryArtistName("t")} COLLATE NOCASE ${direction}`,
        needsUser: false,
      };
    case "album":
      return { clause: `al.title COLLATE NOCASE ${direction}`, needsUser: false };
    case "addedAt":
      return { clause: `t.added_at ${direction}`, needsUser: false };
    case "releaseDate":
      return { clause: `t.release_date ${direction}`, needsUser: false };
    case "durationMs":
      return { clause: `t.duration_ms ${direction}`, needsUser: false };
    case "playCount":
      return {
        clause: `(SELECT COUNT(*) FROM plays p WHERE p.track_id = t.id AND p.user_id = ?) ${direction}`,
        needsUser: true,
      };
    case "rating":
      return {
        clause: `(SELECT r.rating FROM track_ratings r WHERE r.track_id = t.id AND r.user_id = ?) ${direction} NULLS LAST`,
        needsUser: true,
      };
    default:
      return { clause: `t.added_at DESC`, needsUser: false };
  }
};
