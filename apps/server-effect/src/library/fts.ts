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

export const matchJoin = (input: {
  readonly table: string;
  readonly alias: string;
  readonly match: string | null;
}): string =>
  input.match === null
    ? ""
    : `JOIN (SELECT rowid AS match_rowid, rank AS match_rank FROM ${input.table} WHERE ${input.table} MATCH ?) m ON m.match_rowid = ${input.alias}.rowid`;
