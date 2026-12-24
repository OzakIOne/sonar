import { slugifyTag } from "./tag-helpers.ts";

export const TAG_FACETS = [
  "genre",
  "mood",
  "contexte",
  "version",
  "langue",
  "epoque",
  "custom",
] as const;

export type TagFacet = (typeof TAG_FACETS)[number];

const TAG_FACET_SET: ReadonlySet<string> = new Set(TAG_FACETS);

export interface AutocompleteTag {
  readonly id: string;
  readonly facet: string;
  readonly slug: string;
  readonly name: string;
  readonly aliases: ReadonlyArray<string>;
}

export interface RuleTagRef {
  readonly facet: TagFacet;
  readonly rawValue: string;
  readonly slug: string;
}

export interface RuleSuggestion {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly insert: string;
  readonly kind: "facet" | "tag";
  readonly facet?: string;
}

const STATIC_COMPLETIONS: ReadonlyArray<RuleSuggestion> = [
  {
    id: "f:genre",
    label: "genre:",
    detail: "Facet",
    insert: "genre:",
    kind: "facet",
    facet: "genre",
  },
  {
    id: "f:mood",
    label: "mood:",
    detail: "Facet",
    insert: "mood:",
    kind: "facet",
    facet: "mood",
  },
  {
    id: "f:contexte",
    label: "contexte:",
    detail: "Facet",
    insert: "contexte:",
    kind: "facet",
    facet: "contexte",
  },
  {
    id: "f:version",
    label: "version:",
    detail: "Facet",
    insert: "version:",
    kind: "facet",
    facet: "version",
  },
  {
    id: "f:langue",
    label: "langue:",
    detail: "Facet",
    insert: "langue:",
    kind: "facet",
    facet: "langue",
  },
  {
    id: "f:epoque",
    label: "epoque:",
    detail: "Facet",
    insert: "epoque:",
    kind: "facet",
    facet: "epoque",
  },
  {
    id: "f:custom",
    label: "custom:",
    detail: "Facet",
    insert: "custom:",
    kind: "facet",
    facet: "custom",
  },
  { id: "f:tag", label: "tag:", detail: "Facet", insert: "tag:", kind: "facet" },
  { id: "f:energie", label: "energie>=4", detail: "Scalar", insert: "energie>=4", kind: "facet" },
  { id: "f:rating", label: "rating>=4", detail: "Scalar", insert: "rating>=4", kind: "facet" },
  { id: "f:bpm", label: "bpm>=120", detail: "Scalar", insert: "bpm>=120", kind: "facet" },
  {
    id: "f:sort",
    label: "sort:-playCount",
    detail: "Sort",
    insert: "sort:-playCount",
    kind: "facet",
  },
  {
    id: "f:untagged",
    label: "special:untagged",
    detail: "Special",
    insert: "special:untagged",
    kind: "facet",
  },
];

const isTagFacet = (value: string): value is TagFacet => TAG_FACET_SET.has(value);

const tokenizeRule = (rule: string): ReadonlyArray<string> => {
  const tokens: Array<string> = [];
  let current = "";
  let inQuotes = false;
  for (let index = 0; index < rule.length; index += 1) {
    const ch = rule[index] ?? "";
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (!inQuotes && /\s/u.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
};

export const extractRuleTagRefs = (rule: string): ReadonlyArray<RuleTagRef> => {
  const seen = new Set<string>();
  const refs: Array<RuleTagRef> = [];
  for (const token of tokenizeRule(rule)) {
    const stripped = token.startsWith("-") ? token.slice(1) : token;
    const colon = stripped.indexOf(":");
    if (colon <= 0) continue;
    const facet = stripped.slice(0, colon).toLowerCase();
    if (!isTagFacet(facet)) continue;
    const rawValue = stripped
      .slice(colon + 1)
      .replace(/^"|"$/g, "")
      .trim();
    if (rawValue.length === 0) continue;
    const slug = slugifyTag(rawValue);
    const key = `${facet}:${slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push({ facet, rawValue, slug });
  }
  return refs;
};

const tagMatchesRef = (tag: AutocompleteTag, ref: RuleTagRef): boolean => {
  if (tag.facet !== ref.facet) return false;
  const rawLower = ref.rawValue.toLowerCase();
  if (tag.slug.toLowerCase() === ref.slug || tag.slug.toLowerCase() === rawLower) return true;
  if (tag.name.toLowerCase() === rawLower) return true;
  return tag.aliases.some(
    (alias) => alias.toLowerCase() === rawLower || alias.toLowerCase() === ref.slug,
  );
};

export const findMissingRuleTags = (
  rule: string,
  tags: ReadonlyArray<AutocompleteTag>,
): ReadonlyArray<RuleTagRef> =>
  extractRuleTagRefs(rule).filter((ref) => !tags.some((tag) => tagMatchesRef(tag, ref)));

const activeTokenOf = (rule: string): { readonly prefix: string; readonly token: string } => {
  const trailingSpace = /\s$/u.test(rule);
  if (trailingSpace) return { prefix: rule, token: "" };
  const lastSpace = rule.search(/\s[^\s]*$/u);
  if (lastSpace === -1) return { prefix: "", token: rule };
  return { prefix: rule.slice(0, lastSpace + 1), token: rule.slice(lastSpace + 1) };
};

export const suggestRuleCompletions = ({
  rule,
  tags,
  limit = 8,
}: {
  readonly rule: string;
  readonly tags: ReadonlyArray<AutocompleteTag>;
  readonly limit?: number | undefined;
}): ReadonlyArray<RuleSuggestion> => {
  const { token } = activeTokenOf(rule);
  const negated = token.startsWith("-");
  const body = negated ? token.slice(1) : token;
  const negPrefix = negated ? "-" : "";
  const colon = body.indexOf(":");

  if (colon !== -1) {
    const field = body.slice(0, colon).toLowerCase();
    const valueQuery = body
      .slice(colon + 1)
      .replace(/^"/, "")
      .toLowerCase();
    if (!isTagFacet(field) && field !== "tag") return [];
    const pool = field === "tag" ? tags : tags.filter((tag) => tag.facet === field);
    return pool
      .filter((tag) => {
        if (valueQuery.length === 0) return true;
        return (
          tag.slug.toLowerCase().includes(valueQuery) ||
          tag.name.toLowerCase().includes(valueQuery) ||
          tag.aliases.some((alias) => alias.toLowerCase().includes(valueQuery))
        );
      })
      .slice(0, limit)
      .map((tag) => ({
        id: `t:${tag.id}`,
        label: tag.name,
        detail: `${tag.facet}:${tag.slug}`,
        insert: `${negPrefix}${field}:${tag.slug} `,
        kind: "tag" as const,
        facet: tag.facet,
      }));
  }

  const query = body.toLowerCase();
  const facetMatches = STATIC_COMPLETIONS.filter((item) =>
    query.length === 0 ? true : item.label.toLowerCase().includes(query),
  ).map((item) => ({
    ...item,
    insert: `${negPrefix}${item.insert}${item.insert.endsWith(":") ? "" : " "}`,
  }));

  if (query.length === 0) return facetMatches.slice(0, limit);

  const tagMatches: Array<RuleSuggestion> = tags
    .filter(
      (tag) =>
        tag.slug.toLowerCase().includes(query) ||
        tag.name.toLowerCase().includes(query) ||
        tag.aliases.some((alias) => alias.toLowerCase().includes(query)),
    )
    .slice(0, Math.max(0, limit - facetMatches.length))
    .map((tag) => ({
      id: `t:${tag.id}`,
      label: tag.name,
      detail: `${tag.facet}:${tag.slug}`,
      insert: `${negPrefix}${tag.facet}:${tag.slug} `,
      kind: "tag",
      facet: tag.facet,
    }));

  return [...facetMatches, ...tagMatches].slice(0, limit);
};

export const applyRuleCompletion = (rule: string, suggestion: RuleSuggestion): string => {
  const { prefix } = activeTokenOf(rule);
  return `${prefix}${suggestion.insert}`;
};
