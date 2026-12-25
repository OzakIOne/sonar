const FILTER_FIELDS = new Set([
  "tag",
  "genre",
  "mood",
  "contexte",
  "energie",
  "langue",
  "epoque",
  "version",
  "bpm",
  "custom",
  "artist",
  "album",
  "title",
  "released",
  "added",
  "played",
  "year",
  "rating",
  "playcount",
  "is",
  "isrc",
  "mbid",
  "sort",
]);

const BOOLEAN_OPERATORS = new Set(["AND", "OR", "NOT"]);

export interface SplitSearchQuery {
  readonly text: string;
  readonly filters: ReadonlyArray<string>;
  readonly queryExpr: string;
}

const tokenizeRaw = (input: string): ReadonlyArray<string> => {
  const tokens: Array<string> = [];
  let index = 0;
  while (index < input.length) {
    const ch = input[index] ?? "";
    if (/\s/u.test(ch)) {
      index += 1;
      continue;
    }
    if (ch === "(" || ch === ")") {
      tokens.push(ch);
      index += 1;
      continue;
    }
    let current = "";
    let quoted = false;
    while (index < input.length) {
      const char = input[index] ?? "";
      if (char === '"') {
        quoted = !quoted;
        current += char;
        index += 1;
        continue;
      }
      if (!quoted && (/\s/u.test(char) || char === "(" || char === ")")) break;
      current += char;
      index += 1;
    }
    if (current.length > 0) tokens.push(current);
  }
  return tokens;
};

const normalizeFilterToken = (token: string): string | null => {
  const negated = token.startsWith("-");
  const body = negated ? token.slice(1) : token;
  if (body.length === 0) return null;
  if (body.startsWith("#")) {
    const tagValue = body.slice(1);
    if (tagValue.length === 0) return null;
    return `${negated ? "-" : ""}tag:${tagValue}`;
  }
  const colon = body.indexOf(":");
  if (colon <= 0) return null;
  const field = body.slice(0, colon).toLowerCase();
  const rest = body.slice(colon + 1);
  if (!FILTER_FIELDS.has(field) || rest.length === 0) return null;
  const canonicalField = field === "year" ? "released" : field;
  if (canonicalField === "sort" && negated) return null;
  return `${negated ? "-" : ""}${canonicalField}:${rest}`;
};

const isStructuralToken = (token: string): boolean =>
  token === "(" || token === ")" || BOOLEAN_OPERATORS.has(token.toUpperCase());

const BINARY_OPERATORS = new Set(["AND", "OR"]);

const isBinary = (token: string | undefined): boolean =>
  token !== undefined && BINARY_OPERATORS.has(token.toUpperCase());

const isNot = (token: string | undefined): boolean =>
  token !== undefined && token.toUpperCase() === "NOT";

const isDangling = (tokens: ReadonlyArray<string>, index: number): boolean => {
  const token = tokens[index];
  const previous = tokens[index - 1];
  const next = tokens[index + 1];
  if (isBinary(token)) {
    return (
      previous === undefined ||
      previous === "(" ||
      isBinary(previous) ||
      isNot(previous) ||
      next === undefined ||
      next === ")" ||
      isBinary(next)
    );
  }
  if (isNot(token)) return next === undefined || next === ")" || isBinary(next);
  return token === "(" && next === ")";
};

const pruneDanglingOperators = (tokens: ReadonlyArray<string>): ReadonlyArray<string> => {
  const current = [...tokens];
  for (;;) {
    const dangling = current.findIndex((_, index) => isDangling(current, index));
    if (dangling === -1) return current;
    const removeCount = current[dangling] === "(" ? 2 : 1;
    current.splice(dangling, removeCount);
  }
};

export const splitSearchQuery = (raw: string): SplitSearchQuery => {
  const tokens = tokenizeRaw(raw);
  const filters: Array<string> = [];
  const exprTokens: Array<string> = [];
  const plainTokens: Array<string> = [];

  for (const token of tokens) {
    const normalized = normalizeFilterToken(token);
    if (normalized !== null) {
      filters.push(normalized);
      exprTokens.push(normalized);
    } else if (isStructuralToken(token)) {
      exprTokens.push(token);
    } else {
      plainTokens.push(token);
    }
  }

  if (filters.length === 0) {
    return { text: raw.trim(), filters: [], queryExpr: "" };
  }

  return {
    text: plainTokens.join(" "),
    filters,
    queryExpr: pruneDanglingOperators(exprTokens).join(" "),
  };
};
