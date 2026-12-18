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
