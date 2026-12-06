export const normalizeSearchText = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");

export const matchesSearchText = (haystack: string, query: string): boolean => {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) return true;
  const normalizedHaystack = normalizeSearchText(haystack);
  return normalizedQuery.split(" ").every((token) => normalizedHaystack.includes(token));
};
