import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import type { SqlError } from "effect/sql/SqlError";
import { httpError, invalidQueryAt } from "../http/problem.ts";
import type { SqlParameter } from "../db/sql-parameter.ts";

import { tracksByIds, type TrackDto } from "./read.ts";
import { primaryArtistName, withTieBreak } from "./sort-sql.ts";

export class QueryError extends Schema.TaggedError<QueryError, { readonly brand: unique symbol }>()(
  "QueryError",
  {
    message: Schema.String,
    position: Schema.Number,
  },
) {}

const FACETS = new Set([
  "genre",
  "mood",
  "contexte",
  "energie",
  "langue",
  "epoque",
  "version",
  "bpm",
  "custom",
]);
const NUMBER_SCALARS = new Set(["energie", "bpm"]);
const DATE_FIELDS = new Set(["added", "released", "played"]);
const TEXT_FIELDS = new Set(["title", "artist", "album"]);
const EXACT_FIELDS = new Set(["isrc", "mbid"]);
type SpecialFilter = "untagged" | "explicit" | "favorite" | "missing";
const SORTS = new Set([
  "title",
  "-title",
  "artist",
  "-artist",
  "album",
  "-album",
  "addedAt",
  "-addedAt",
  "releaseDate",
  "-releaseDate",
  "durationMs",
  "-durationMs",
  "playCount",
  "-playCount",
]);

const SORT_ALIASES = new Map([
  ["added-", "-addedAt"],
  ["artist+", "artist"],
  ["playcount-", "-playCount"],
]);

type Operator = ":" | ">=" | "<=" | ">" | "<" | "=";

interface Predicate {
  readonly field: string;
  readonly op: Operator;
  readonly values: ReadonlyArray<string>;
  readonly position: number;
}

type Node =
  | { readonly kind: "and"; readonly left: Node; readonly right: Node }
  | { readonly kind: "or"; readonly left: Node; readonly right: Node }
  | { readonly kind: "not"; readonly child: Node }
  | {
      readonly kind: "tag";
      readonly facet: string | null;
      readonly value: string;
      readonly position: number;
    }
  | {
      readonly kind: "scalar";
      readonly facet: string;
      readonly op: Operator;
      readonly values: ReadonlyArray<string>;
      readonly position: number;
    }
  | {
      readonly kind: "date";
      readonly field: string;
      readonly op: Operator;
      readonly value: string;
      readonly position: number;
    }
  | {
      readonly kind: "text";
      readonly field: string;
      readonly value: string;
      readonly position: number;
    }
  | {
      readonly kind: "exact";
      readonly field: string;
      readonly value: string;
      readonly position: number;
    }
  | { readonly kind: "special"; readonly value: SpecialFilter; readonly position: number }
  | {
      readonly kind: "playcount";
      readonly op: Operator;
      readonly value: string;
      readonly position: number;
    };

export interface ParsedQuery {
  readonly root: Node | null;
  readonly sort: string | null;
  readonly limit: number | null;
}

type Token =
  | { readonly kind: "word"; readonly value: string; readonly position: number }
  | { readonly kind: "lparen"; readonly position: number }
  | { readonly kind: "rparen"; readonly position: number };

const tokenize = (input: string): ReadonlyArray<Token> => {
  const tokens: Token[] = [];
  let index = 0;
  while (index < input.length) {
    const character = input[index] ?? "";
    if (character === " ") {
      index += 1;
      continue;
    }
    if (character === "(") {
      tokens.push({ kind: "lparen", position: index });
      index += 1;
      continue;
    }
    if (character === ")") {
      tokens.push({ kind: "rparen", position: index });
      index += 1;
      continue;
    }
    const start = index;
    let value = "";
    let quoted = false;
    while (index < input.length) {
      const current = input[index] ?? "";
      if (current === '"') {
        quoted = !quoted;
        index += 1;
        continue;
      }
      if (!quoted && (current === " " || current === "(" || current === ")")) break;
      value += current;
      index += 1;
    }
    tokens.push({ kind: "word", value, position: start });
  }
  return tokens;
};

const parsePredicate = (token: {
  readonly kind: "word";
  readonly value: string;
  readonly position: number;
}): Predicate => {
  const raw = token.value;
  const unquote = (value: string): string =>
    value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;

  const range = /^([A-Za-z]+):(.+)\.\.(.+)$/.exec(raw);
  if (range !== null) {
    const field = range[1] ?? "";
    return {
      field,
      op: ":",
      values: [unquote(range[2] ?? ""), unquote(range[3] ?? "")],
      position: token.position,
    };
  }
  const parseOperator = (raw: string): Operator => {
    switch (raw) {
      case ">=":
      case "<=":
      case ">":
      case "<":
      case "=":
        return raw;
      default:
        return ":";
    }
  };

  const comparison = /^([A-Za-z]+)(>=|<=|>|<|=)(.+)$/.exec(raw);
  if (comparison !== null) {
    return {
      field: comparison[1] ?? "",
      op: parseOperator(comparison[2] ?? ":"),
      values: [unquote(comparison[3] ?? "")],
      position: token.position,
    };
  }
  const colon = /^([A-Za-z]+):(.+)$/.exec(raw);
  if (colon !== null) {
    return {
      field: colon[1] ?? "",
      op: ":",
      values: [unquote(colon[2] ?? "")],
      position: token.position,
    };
  }
  throw new QueryError({ message: `Predicate invalide: ${raw}`, position: token.position });
};

const compilePredicate = (predicate: Predicate): Node => {
  const { field, op, values, position } = predicate;
  if (field === "special") {
    const value = values[0] ?? "";
    if (
      value !== "untagged" &&
      value !== "explicit" &&
      value !== "favorite" &&
      value !== "missing"
    ) {
      throw new QueryError({ message: `Filtre special inconnu: ${value}`, position });
    }
    return { kind: "special", value, position };
  }
  if (field === "tag") {
    if (op !== ":") throw new QueryError({ message: "tag: accepte seulement l'égalité", position });
    return { kind: "tag", facet: null, value: values[0] ?? "", position };
  }
  if (FACETS.has(field)) {
    if (field === "genre" || field === "mood" || field === "contexte" || field === "custom") {
      if (op !== ":") {
        throw new QueryError({
          message: `La facette ${field} n'accepte pas de comparateur`,
          position,
        });
      }
      return { kind: "tag", facet: field, value: values[0] ?? "", position };
    }
    return { kind: "scalar", facet: field, op, values, position };
  }
  if (DATE_FIELDS.has(field)) {
    if (op === ":" || values.length !== 1) {
      throw new QueryError({
        message: `La date ${field} exige un comparateur et une valeur`,
        position,
      });
    }
    return { kind: "date", field, op, value: values[0] ?? "", position };
  }
  if (TEXT_FIELDS.has(field)) {
    if (op !== ":")
      throw new QueryError({ message: `${field}: accepte seulement l'égalité`, position });
    return { kind: "text", field, value: values[0] ?? "", position };
  }
  if (EXACT_FIELDS.has(field)) {
    if (op !== ":")
      throw new QueryError({ message: `${field}: accepte seulement l'égalité`, position });
    return { kind: "exact", field, value: values[0] ?? "", position };
  }
  if (field === "playcount") {
    if (op === ":") throw new QueryError({ message: "playcount exige un comparateur", position });
    return { kind: "playcount", op, value: values[0] ?? "", position };
  }
  throw new QueryError({ message: `Champ inconnu: ${field}`, position });
};

const parseQuery = (input: string): ParsedQuery => {
  const tokens = tokenize(input);
  if (tokens.length === 0) throw new QueryError({ message: "Requête vide", position: 0 });
  let cursor = 0;
  let sort: string | null = null;
  let limit: number | null = null;

  const peek = (): Token | undefined => tokens[cursor];
  const next = (): Token | undefined => {
    const token = tokens[cursor];
    cursor += 1;
    return token;
  };
  const isWord = (token: Token | undefined, expected: string): boolean =>
    token !== undefined && token.kind === "word" && token.value.toUpperCase() === expected;
  const missingOperand = (position: number) =>
    new QueryError({ message: "Opérande manquant", position });

  const parseUnary = (): Node | null => {
    const token = peek();
    if (token === undefined) return null;
    if (token.kind === "lparen") {
      next();
      if (peek()?.kind === "rparen") throw missingOperand(token.position);
      const inner = parseOr();
      const closing = next();
      if (closing === undefined || closing.kind !== "rparen") {
        throw new QueryError({ message: "Parenthèse non fermée", position: token.position });
      }
      if (inner === null) throw missingOperand(token.position);
      return inner;
    }
    if (token.kind === "rparen") {
      throw new QueryError({ message: "Parenthèse inattendue", position: token.position });
    }
    if (isWord(token, "AND") || isWord(token, "OR")) throw missingOperand(token.position);
    next();
    let raw = token.value;
    let negated = false;
    while (raw.startsWith("-") && raw.length > 1) {
      negated = true;
      raw = raw.slice(1);
    }
    if (raw.length === 0) {
      throw new QueryError({ message: "Terme vide", position: token.position });
    }
    if (raw.startsWith("sort:")) {
      const value = raw.slice("sort:".length);
      const canonical = SORT_ALIASES.get(value) ?? value;
      if (!SORTS.has(canonical)) {
        throw new QueryError({ message: `Tri inconnu: ${value}`, position: token.position });
      }
      sort = canonical;
      return null;
    }
    if (raw.startsWith("limit:")) {
      const digits = raw.slice("limit:".length);
      const parsed = Number(digits);
      if (!/^\d+$/.test(digits) || parsed < 1 || parsed > 500) {
        throw new QueryError({
          message: "limit doit être un entier entre 1 et 500",
          position: token.position,
        });
      }
      limit = parsed;
      return null;
    }
    const node = compilePredicate(parsePredicate({ ...token, value: raw }));
    return negated ? { kind: "not", child: node } : node;
  };

  const parseOperand = (operator: Token): Node => {
    if (peek()?.kind === "rparen") throw missingOperand(operator.position);
    const node = parseUnary();
    if (node === null) throw missingOperand(operator.position);
    return node;
  };

  const parseAnd = (afterOr?: Token): Node | null => {
    let node = afterOr === undefined ? parseUnary() : parseOperand(afterOr);
    while (true) {
      const token = peek();
      if (token === undefined || token.kind === "rparen" || isWord(token, "OR")) break;
      if (isWord(token, "AND")) {
        if (node === null) throw missingOperand(token.position);
        next();
        node = { kind: "and", left: node, right: parseOperand(token) };
        continue;
      }
      const right = parseUnary();
      if (right === null) continue;
      node = node === null ? right : { kind: "and", left: node, right };
    }
    return node;
  };

  const parseOr = (): Node | null => {
    let node = parseAnd();
    while (true) {
      const operator = peek();
      if (operator === undefined || !isWord(operator, "OR")) return node;
      if (node === null) throw missingOperand(operator.position);
      next();
      node = { kind: "or", left: node, right: parseAnd(operator) ?? parseOperand(operator) };
    }
  };

  const root = parseOr();
  if (cursor < tokens.length) {
    const token = tokens[cursor];
    throw new QueryError({
      message: "Expression invalide après ce point",
      position: token?.position ?? input.length,
    });
  }
  return { root, sort, limit };
};

const relativeDate = (value: string): string | null => {
  const match = /^-(\d+)([hdwmy])$/.exec(value);
  if (match === null) return null;
  const amount = Number.parseInt(match[1] ?? "0", 10);
  const unit = match[2] ?? "d";
  const milliseconds =
    unit === "h"
      ? amount * 3600_000
      : unit === "d"
        ? amount * 86_400_000
        : unit === "w"
          ? amount * 7 * 86_400_000
          : unit === "m"
            ? amount * 30 * 86_400_000
            : amount * 365 * 86_400_000;
  return new Date(Date.now() - milliseconds).toISOString().replace(".000Z", "Z");
};

const ftsText = (value: string): string => {
  const tokens = value
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0)
    .map((token) => `"${token}"`);
  return tokens.join(" AND ");
};

interface SqlPart {
  readonly clause: string;
  readonly params: ReadonlyArray<SqlParameter>;
}

const tagPredicate = (facet: string | null, value: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const facetFilter = facet === null ? sql`1 = 1` : sql`f.key = ${facet}`;
    const rows = yield* sql<{ id: string }>`
      SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id
      WHERE ${facetFilter}
        AND (t.slug = ${value} COLLATE NOCASE
          OR t.name = ${value} COLLATE NOCASE
          OR EXISTS (SELECT 1 FROM tag_aliases a WHERE a.tag_id = t.id AND a.alias = ${value} COLLATE NOCASE))`;
    const ids = new Set(rows.map((row) => row.id));
    let frontier = [...ids];
    while (frontier.length > 0) {
      const children = yield* sql<{ child_id: string }>`
        SELECT child_id FROM tag_parents
        WHERE parent_id IN (SELECT value FROM json_each(${JSON.stringify(frontier)}))`;
      const next: string[] = [];
      for (const child of children) {
        if (ids.has(child.child_id)) continue;
        ids.add(child.child_id);
        next.push(child.child_id);
      }
      frontier = next;
    }
    const list = JSON.stringify([...ids]);
    return {
      clause: `(
        EXISTS (SELECT 1 FROM track_tags tt WHERE tt.track_id = t.id
                AND tt.tag_id IN (SELECT value FROM json_each(?)))
        OR EXISTS (SELECT 1 FROM album_tags at WHERE at.album_id = t.album_id
                AND at.tag_id IN (SELECT value FROM json_each(?)))
        OR EXISTS (SELECT 1 FROM artist_tags at2 JOIN track_artists ta ON ta.artist_id = at2.artist_id
                WHERE ta.track_id = t.id AND at2.tag_id IN (SELECT value FROM json_each(?)))
      )`,
      params: [list, list, list],
    };
  });

const scalarExpression = (facet: string, numeric: boolean): SqlPart => {
  const column = numeric ? "value_num" : "value_text";
  return {
    clause: `COALESCE(
      (SELECT tt.${column} FROM track_tags tt JOIN tags g ON g.id = tt.tag_id JOIN facets f ON f.id = g.facet_id
       WHERE tt.track_id = t.id AND f.key = ? ORDER BY tt.updated_at DESC LIMIT 1),
      (SELECT at.${column} FROM album_tags at JOIN tags g ON g.id = at.tag_id JOIN facets f ON f.id = g.facet_id
       WHERE at.album_id = t.album_id AND f.key = ? ORDER BY at.updated_at DESC LIMIT 1),
      (SELECT at2.${column} FROM artist_tags at2 JOIN tags g ON g.id = at2.tag_id JOIN facets f ON f.id = g.facet_id
       JOIN track_artists ta ON ta.artist_id = at2.artist_id
       WHERE ta.track_id = t.id AND f.key = ? ORDER BY at2.updated_at DESC LIMIT 1)
    )`,
    params: [facet, facet, facet],
  };
};

const compareOperator = (op: Operator): string => (op === ":" ? "=" : op);

interface CompileContext {
  readonly userId: string;
}

const compileNode = (
  node: Node,
  context: CompileContext,
): Effect.Effect<SqlPart, QueryError | SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    switch (node.kind) {
      case "and": {
        const left = yield* compileNode(node.left, context);
        const right = yield* compileNode(node.right, context);
        return {
          clause: `(${left.clause}) AND (${right.clause})`,
          params: [...left.params, ...right.params],
        };
      }
      case "or": {
        const left = yield* compileNode(node.left, context);
        const right = yield* compileNode(node.right, context);
        return {
          clause: `(${left.clause}) OR (${right.clause})`,
          params: [...left.params, ...right.params],
        };
      }
      case "not": {
        const child = yield* compileNode(node.child, context);
        return { clause: `NOT (${child.clause})`, params: child.params };
      }
      case "tag": {
        const part = yield* tagPredicate(node.facet, node.value);
        return part;
      }
      case "scalar": {
        const numeric = NUMBER_SCALARS.has(node.facet);
        const expression = scalarExpression(node.facet, numeric);
        if (node.op === ":" && node.values.length === 1) {
          if (numeric) {
            const parsed = Number(node.values[0]);
            return {
              clause: `(${expression.clause}) = ?`,
              params: [...expression.params, Number.isNaN(parsed) ? -1 : parsed],
            };
          }
          return {
            clause: `LOWER(${expression.clause}) = LOWER(?)`,
            params: [...expression.params, node.values[0] ?? ""],
          };
        }
        if (node.op === ":" && node.values.length === 2) {
          if (!numeric) {
            return yield* Effect.fail(
              new QueryError({
                message: "Intervalle réservé aux facettes numériques",
                position: node.position,
              }),
            );
          }
          const start = Number(node.values[0]);
          const end = Number(node.values[1]);
          if (Number.isNaN(start) || Number.isNaN(end)) {
            return yield* Effect.fail(
              new QueryError({
                message: "Intervalle numérique invalide",
                position: node.position,
              }),
            );
          }
          return {
            clause: `(${expression.clause}) BETWEEN ? AND ?`,
            params: [...expression.params, start, end],
          };
        }
        if (!numeric) {
          return yield* Effect.fail(
            new QueryError({
              message: "Comparateur réservé aux facettes numériques",
              position: node.position,
            }),
          );
        }
        const value = Number(node.values[0]);
        if (Number.isNaN(value)) {
          return yield* Effect.fail(
            new QueryError({ message: "Valeur numérique invalide", position: node.position }),
          );
        }
        return {
          clause: `(${expression.clause}) ${compareOperator(node.op)} ?`,
          params: [...expression.params, value],
        };
      }
      case "date": {
        const relative = relativeDate(node.value);
        if (relative !== null) {
          if (node.field === "played") {
            const operator = node.op === ">" ? "<=" : ">=";
            return {
              clause: `EXISTS (SELECT 1 FROM plays p WHERE p.track_id = t.id AND p.user_id = ? AND p.played_at ${operator} ?)`,
              params: [context.userId, relative],
            };
          }
          const column = node.field === "added" ? "t.added_at" : "t.release_date";
          const operator = node.op === ">" ? "<=" : ">=";
          return { clause: `${column} ${operator} ?`, params: [relative] };
        }
        if (node.field === "played") {
          return {
            clause: `EXISTS (SELECT 1 FROM plays p WHERE p.track_id = t.id AND p.user_id = ? AND p.played_at ${compareOperator(node.op)} ?)`,
            params: [context.userId, node.value],
          };
        }
        const column = node.field === "added" ? "t.added_at" : "t.release_date";
        return { clause: `${column} ${compareOperator(node.op)} ?`, params: [node.value] };
      }
      case "text": {
        const column =
          node.field === "title" ? "title" : node.field === "artist" ? "artists" : "album";
        const fts = ftsText(node.value);
        if (fts.length === 0) return { clause: "1 = 0", params: [] };
        return {
          clause: `t.rowid IN (SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH ?)`,
          params: [`{${column}} : (${fts})`],
        };
      }
      case "exact": {
        const column = node.field === "isrc" ? "t.isrc" : "t.mbid";
        return { clause: `${column} = ?`, params: [node.value] };
      }
      case "special": {
        const special = node.value;
        switch (special) {
          case "untagged":
            return {
              clause: `NOT (
              EXISTS (SELECT 1 FROM track_tags tt WHERE tt.track_id = t.id)
              OR EXISTS (SELECT 1 FROM album_tags at WHERE at.album_id = t.album_id)
              OR EXISTS (SELECT 1 FROM artist_tags at2 JOIN track_artists ta ON ta.artist_id = at2.artist_id WHERE ta.track_id = t.id)
            )`,
              params: [],
            };
          case "explicit":
            return { clause: "t.explicit = 1", params: [] };
          case "missing":
            return { clause: "t.missing = 1", params: [] };
          case "favorite":
            return {
              clause:
                "EXISTS (SELECT 1 FROM track_favorites tf WHERE tf.track_id = t.id AND tf.user_id = ?)",
              params: [context.userId],
            };
          default: {
            const _exhaustive: never = special;
            return _exhaustive;
          }
        }
      }
      case "playcount": {
        const value = Number(node.value);
        if (Number.isNaN(value)) {
          return yield* Effect.fail(
            new QueryError({ message: "playcount invalide", position: node.position }),
          );
        }
        return {
          clause: `(SELECT COUNT(*) FROM plays p WHERE p.track_id = t.id AND p.user_id = ?) ${compareOperator(node.op)} ?`,
          params: [context.userId, value],
        };
      }
      default: {
        const _exhaustive: never = node;
        return _exhaustive;
      }
    }
  });

const sortSql = (sort: string): { readonly clause: string; readonly needsUser: boolean } => {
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
    default:
      return { clause: `t.added_at DESC`, needsUser: false };
  }
};

export interface QueryResultDto {
  readonly query: string;
  readonly sort: string;
  readonly items: ReadonlyArray<TrackDto>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  readonly special: ReadonlyArray<string>;
}

const collectSpecial = (node: Node | null, into: Set<string>): void => {
  if (node === null) return;
  if (node.kind === "special") {
    into.add(node.value);
    return;
  }
  if (node.kind === "and" || node.kind === "or") {
    collectSpecial(node.left, into);
    collectSpecial(node.right, into);
    return;
  }
  if (node.kind === "not") collectSpecial(node.child, into);
};

const compileQuery = (input: { readonly query: string; readonly userId: string }) =>
  Effect.gen(function* () {
    const parsed = yield* Effect.try({
      try: () => parseQuery(input.query),
      catch: (error) =>
        error instanceof QueryError
          ? invalidQueryAt(error)
          : httpError({ status: 422, code: "invalid_query", detail: "Requête invalide" }),
    });

    const compiled =
      parsed.root === null
        ? { clause: "1 = 1", params: [] }
        : yield* compileNode(parsed.root, { userId: input.userId }).pipe(
            Effect.mapError((error) =>
              error instanceof QueryError
                ? invalidQueryAt(error)
                : httpError({
                    status: 500,
                    code: "internal_error",
                    detail: "Erreur interne de la requête",
                  }),
            ),
          );
    return { parsed, ...compiled };
  });

export const validateQuery = (input: { readonly query: string; readonly userId: string }) =>
  compileQuery(input).pipe(Effect.asVoid);

export const runQueryTrackSummaries = (input: {
  readonly query: string;
  readonly limit: number;
  readonly offset: number;
  readonly userId: string;
}) =>
  Effect.gen(function* () {
    const { parsed, clause, params } = yield* compileQuery(input);
    const sort = parsed.sort ?? "-addedAt";
    const sortSpec = sortSql(sort);
    const effectiveLimit =
      parsed.limit === null ? input.limit : Math.min(input.limit, parsed.limit);

    const sql = yield* SqlClient.SqlClient;
    const sortParams = sortSpec.needsUser ? [input.userId] : [];
    const rows = yield* sql.unsafe<{ id: string; duration_ms: number }>(
      `SELECT t.id, t.duration_ms FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
       WHERE ${clause}
       ORDER BY ${withTieBreak(sortSpec.clause, "t.id")}
       LIMIT ? OFFSET ?`,
      [...params, ...sortParams, effectiveLimit, input.offset],
    );
    return rows;
  });

export const runQuery = (input: {
  readonly query: string;
  readonly limit: number;
  readonly offset: number;
  readonly userId: string;
}) =>
  Effect.gen(function* () {
    const { parsed, clause, params } = yield* compileQuery(input);
    const sort = parsed.sort ?? "-addedAt";
    const sortSpec = sortSql(sort);
    const effectiveLimit =
      parsed.limit === null ? input.limit : Math.min(input.limit, parsed.limit);

    const sql = yield* SqlClient.SqlClient;
    const sortParams = sortSpec.needsUser ? [input.userId] : [];
    const rows = yield* sql.unsafe<{ id: string }>(
      `SELECT t.id FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
       WHERE ${clause}
       ORDER BY ${withTieBreak(sortSpec.clause, "t.id")}
       LIMIT ? OFFSET ?`,
      [...params, ...sortParams, effectiveLimit, input.offset],
    );
    const total =
      rows.length < effectiveLimit && input.offset === 0
        ? rows.length
        : ((yield* sql.unsafe<{ total: number }>(
            `SELECT COUNT(*) AS total FROM tracks t LEFT JOIN albums al ON al.id = t.album_id WHERE ${clause}`,
            [...params],
          ))[0]?.total ?? 0);
    const items = yield* tracksByIds(
      rows.map((row) => row.id),
      input.userId,
    );
    const specials = new Set<string>();
    collectSpecial(parsed.root, specials);
    return {
      query: input.query,
      sort,
      items,
      total,
      limit: effectiveLimit,
      offset: input.offset,
      special: [...specials],
    } satisfies QueryResultDto;
  });
