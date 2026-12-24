import { Effect } from "effect";

export const ftsMatch = (input: {
  readonly text: string;
  readonly columns: ReadonlyArray<string>;
}): string | null => {
  const tokens = input.text
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0)
    .map((token, index, all) => (index === all.length - 1 ? `"${token}"*` : `"${token}"`));
  if (tokens.length === 0) return null;
  return `{${input.columns.join(" ")}} : (${tokens.join(" AND ")})`;
};

const matchJoin = (input: { readonly table: string; readonly alias: string }): string =>
  `JOIN (SELECT rowid AS match_rowid, rank AS match_rank FROM ${input.table} WHERE ${input.table} MATCH ?) m ON m.match_rowid = ${input.alias}.rowid`;

export interface TextFilter {
  readonly join: string;
  readonly condition: string | null;
  readonly params: ReadonlyArray<string>;
  readonly ranked: boolean;
}

const noTextFilter: TextFilter = { join: "", condition: null, params: [], ranked: false };

export const likeContains = (text: string): string =>
  `%${text.replace(/[\\%_]/g, (special) => `\\${special}`)}%`;

export const textFilters = (input: {
  readonly q: string | undefined;
  readonly table: string;
  readonly alias: string;
  readonly columns: ReadonlyArray<string>;
  readonly likeExpressions: ReadonlyArray<string>;
}): ReadonlyArray<TextFilter> => {
  if (input.q === undefined) return [noTextFilter];
  const needle = input.q.trim().replace(/\s+/g, " ");
  if (needle.length === 0) return [];
  const pattern = likeContains(needle);
  const substring: TextFilter = {
    join: "",
    condition: `(${input.likeExpressions.map((expression) => `${expression} LIKE ? ESCAPE '\\'`).join(" OR ")})`,
    params: input.likeExpressions.map(() => pattern),
    ranked: false,
  };
  const match = ftsMatch({ text: needle, columns: input.columns });
  if (match === null) return [substring];
  return [
    {
      join: matchJoin({ table: input.table, alias: input.alias }),
      condition: null,
      params: [match],
      ranked: true,
    },
    substring,
  ];
};

export const firstNonEmpty = <A extends { readonly total: number }, E, R>(input: {
  readonly filters: ReadonlyArray<TextFilter>;
  readonly empty: A;
  readonly run: (filter: TextFilter) => Effect.Effect<A, E, R>;
}) =>
  Effect.gen(function* () {
    for (const filter of input.filters) {
      const result = yield* input.run(filter);
      if (result.total > 0) return result;
    }
    return input.empty;
  });

export const ftsText = (value: string): string => {
  const tokens = value
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0)
    .map((token) => `"${token}"`);
  return tokens.join(" AND ");
};
