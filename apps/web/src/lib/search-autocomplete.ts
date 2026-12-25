import type { AutocompleteTag } from "./rule-autocomplete.ts";

export interface SearchSuggestion {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly insert: string;
  readonly kind: "filter" | "tag" | "value";
}

const TAG_FACETS = new Set(["genre", "mood", "contexte", "version", "langue", "epoque", "custom"]);

interface FilterSpec {
  readonly key: string;
  readonly insert: string;
  readonly detail: string;
}

const FILTER_SPECS: ReadonlyArray<FilterSpec> = [
  { key: "tag:", insert: "tag:", detail: "tag:ambient" },
  { key: "genre:", insert: "genre:", detail: "genre:jazz" },
  { key: "mood:", insert: "mood:", detail: "mood:chill" },
  { key: "contexte:", insert: "contexte:", detail: "contexte:nuit" },
  { key: "is:favorite", insert: "is:favorite ", detail: "is:favorite" },
  { key: "rating:>=4", insert: "rating:>=4 ", detail: "rating:>=4" },
  { key: "bpm:", insert: "bpm:", detail: "bpm:120..140" },
  { key: "year:", insert: "year:", detail: "year:2024" },
  { key: "artist:", insert: "artist:", detail: "artist:daft" },
  { key: "album:", insert: "album:", detail: "album:discovery" },
  { key: "energie:", insert: "energie:", detail: "energie:>=4" },
  { key: "langue:", insert: "langue:", detail: "langue:fr" },
  { key: "epoque:", insert: "epoque:", detail: "epoque:90s" },
  { key: "version:", insert: "version:", detail: "version:live" },
  { key: "is:untagged", insert: "is:untagged ", detail: "is:untagged" },
  { key: "is:explicit", insert: "is:explicit ", detail: "is:explicit" },
  { key: "released:", insert: "released:", detail: "released:2024" },
  { key: "playcount:", insert: "playcount:", detail: "playcount:>5" },
  { key: "custom:", insert: "custom:", detail: "custom:..." },
];

const VALUE_SUGGESTIONS: Readonly<
  Record<string, ReadonlyArray<{ readonly value: string; readonly detail: string }>>
> = {
  is: [
    { value: "favorite", detail: "is:favorite" },
    { value: "untagged", detail: "is:untagged" },
    { value: "explicit", detail: "is:explicit" },
  ],
  rating: [
    { value: ">=4", detail: "4★+" },
    { value: ">=3", detail: "3★+" },
    { value: "5", detail: "5★" },
  ],
  energie: [
    { value: ">=4", detail: "4–5" },
    { value: "1..3", detail: "1–3" },
  ],
  bpm: [
    { value: "90..120", detail: "BPM" },
    { value: "120..140", detail: "BPM" },
    { value: ">=140", detail: "BPM" },
  ],
};

const activeTokenOf = (query: string): { readonly prefix: string; readonly token: string } => {
  if (query.length === 0 || /\s$/u.test(query)) return { prefix: query, token: "" };
  const lastSpace = query.search(/\s[^\s]*$/u);
  if (lastSpace === -1) return { prefix: "", token: query };
  return { prefix: query.slice(0, lastSpace + 1), token: query.slice(lastSpace + 1) };
};

const matchTags = (options: {
  readonly tags: ReadonlyArray<AutocompleteTag>;
  readonly valueQuery: string;
  readonly facet: string | null;
  readonly fieldPrefix: string;
  readonly negPrefix: string;
  readonly limit: number;
}): ReadonlyArray<SearchSuggestion> => {
  const pool =
    options.facet === null
      ? options.tags
      : options.tags.filter((tag) => tag.facet === options.facet);
  const needle = options.valueQuery.toLowerCase();
  return pool
    .filter((tag) => {
      if (needle.length === 0) return true;
      return (
        tag.slug.toLowerCase().includes(needle) ||
        tag.name.toLowerCase().includes(needle) ||
        tag.aliases.some((alias) => alias.toLowerCase().includes(needle))
      );
    })
    .slice(0, options.limit)
    .map((tag) => ({
      id: `tag:${options.fieldPrefix}:${tag.id}`,
      label: tag.name,
      detail: `${options.negPrefix}${options.fieldPrefix}${tag.slug}`,
      insert: `${options.negPrefix}${options.fieldPrefix}${tag.slug} `,
      kind: "tag",
    }));
};

export const suggestSearchCompletions = (options: {
  readonly query: string;
  readonly tags: ReadonlyArray<AutocompleteTag>;
  readonly limit?: number | undefined;
}): ReadonlyArray<SearchSuggestion> => {
  const limit = options.limit ?? 8;
  const { token } = activeTokenOf(options.query);
  const negated = token.startsWith("-");
  const negPrefix = negated ? "-" : "";
  const body = negated ? token.slice(1) : token;

  if (body.length === 0) {
    return FILTER_SPECS.slice(0, limit).map((spec) => ({
      id: `filter:${spec.key}`,
      label: `${negPrefix}${spec.key}`,
      detail: spec.detail,
      insert: `${negPrefix}${spec.insert}`,
      kind: "filter",
    }));
  }

  if (body.startsWith("#")) {
    return matchTags({
      tags: options.tags,
      valueQuery: body.slice(1).replace(/^"/u, ""),
      facet: null,
      fieldPrefix: "#",
      negPrefix,
      limit,
    });
  }

  const colon = body.indexOf(":");
  if (colon !== -1) {
    const field = body.slice(0, colon).toLowerCase();
    const valueQuery = body.slice(colon + 1).replace(/^"/u, "");
    if (field === "tag" || TAG_FACETS.has(field)) {
      return matchTags({
        tags: options.tags,
        valueQuery,
        facet: field === "tag" ? null : field,
        fieldPrefix: `${field}:`,
        negPrefix,
        limit,
      });
    }
    const presetValues = VALUE_SUGGESTIONS[field];
    if (presetValues !== undefined) {
      const needle = valueQuery.toLowerCase();
      return presetValues
        .filter((entry) => needle.length === 0 || entry.value.toLowerCase().includes(needle))
        .slice(0, limit)
        .map((entry) => ({
          id: `value:${field}:${entry.value}`,
          label: `${negPrefix}${field}:${entry.value}`,
          detail: entry.detail,
          insert: `${negPrefix}${field}:${entry.value} `,
          kind: "value",
        }));
    }
    return [];
  }

  const needle = body.toLowerCase();
  const filterMatches = FILTER_SPECS.filter((spec) => spec.key.startsWith(needle)).map((spec) => ({
    id: `filter:${spec.key}`,
    label: `${negPrefix}${spec.key}`,
    detail: spec.detail,
    insert: `${negPrefix}${spec.insert}`,
    kind: "filter" as const,
  }));

  const remaining = Math.max(0, limit - filterMatches.length);
  const tagMatches =
    remaining > 0 && needle.length >= 2
      ? options.tags
          .filter(
            (tag) =>
              tag.slug.toLowerCase().includes(needle) ||
              tag.name.toLowerCase().includes(needle) ||
              tag.aliases.some((alias) => alias.toLowerCase().includes(needle)),
          )
          .slice(0, remaining)
          .map((tag) => ({
            id: `tag:direct:${tag.id}`,
            label: tag.name,
            detail: `${negPrefix}${tag.facet}:${tag.slug}`,
            insert: `${negPrefix}${tag.facet}:${tag.slug} `,
            kind: "tag" as const,
          }))
      : [];

  return [...filterMatches, ...tagMatches].slice(0, limit);
};

export const applySearchCompletion = (query: string, suggestion: SearchSuggestion): string => {
  const { prefix } = activeTokenOf(query);
  return `${prefix}${suggestion.insert}`;
};
