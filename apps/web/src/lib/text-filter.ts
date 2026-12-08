export const normalizeSearchText = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");

export const createTextMatcher = (query: string): ((haystack: string) => boolean) => {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) return () => true;
  const tokens = normalizedQuery.split(" ");
  return (haystack: string): boolean => {
    const normalizedHaystack = normalizeSearchText(haystack);
    for (const token of tokens) {
      if (!normalizedHaystack.includes(token)) return false;
    }
    return true;
  };
};

export const matchesSearchText = (haystack: string, query: string): boolean =>
  createTextMatcher(query)(haystack);
