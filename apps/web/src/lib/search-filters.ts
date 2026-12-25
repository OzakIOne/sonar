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

export interface ParsedSearchFilter {
  readonly raw: string;
  readonly canonical: string;
}

export interface SplitSearchQuery {
  readonly text: string;
  readonly filters: ReadonlyArray<ParsedSearchFilter>;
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

export const splitSearchQuery = (raw: string): SplitSearchQuery => {
  const tokens = tokenizeRaw(raw);
  const filters: Array<ParsedSearchFilter> = [];
  const exprTokens: Array<string> = [];
  const plainTokens: Array<string> = [];

  for (const token of tokens) {
    const canonical = normalizeFilterToken(token);
    if (canonical !== null) {
      filters.push({ raw: token, canonical });
      exprTokens.push(canonical);
    } else if (isStructuralToken(token)) {
      exprTokens.push(token);
    } else {
      plainTokens.push(token);
    }
  }

  if (filters.length === 0) {
    return { text: raw.trim(), filters: [], queryExpr: "" };
  }

  if (plainTokens.length === 0) {
    return { text: "", filters, queryExpr: exprTokens.join(" ") };
  }

  return {
    text: plainTokens.join(" "),
    filters,
    queryExpr: filters.map((item) => item.canonical).join(" "),
  };
};

export const hasFilterToken = (raw: string, filter: string): boolean => {
  const target = normalizeFilterToken(filter) ?? filter.toLowerCase();
  return splitSearchQuery(raw).filters.some(
    (entry) => entry.canonical.toLowerCase() === target.toLowerCase(),
  );
};

export const removeFilterToken = (raw: string, filter: string): string => {
  const target = (normalizeFilterToken(filter) ?? filter).toLowerCase();
  const remaining = tokenizeRaw(raw).filter((token) => {
    const normalized = normalizeFilterToken(token);
    return normalized === null || normalized.toLowerCase() !== target;
  });
  return remaining.join(" ").trim();
};

export const addFilterToken = (raw: string, filter: string): string => {
  if (hasFilterToken(raw, filter)) return raw.trim();
  const base = raw.trim();
  return base.length === 0 ? filter : `${base} ${filter}`;
};

export const toggleFilterToken = (raw: string, filter: string): string =>
  hasFilterToken(raw, filter) ? removeFilterToken(raw, filter) : addFilterToken(raw, filter);

export const clearFilterTokens = (raw: string): string => splitSearchQuery(raw).text;
