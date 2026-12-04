const shortHash = (value: string): string => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

const stripDiacritics = (value: string): string =>
  value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

export const slugifyTag = (name: string): string => {
  const normalized = stripDiacritics(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized.length > 0 ? normalized : `tag-${shortHash(name.trim())}`;
};

export const autoAliasesForTag = (name: string, slug: string): ReadonlyArray<string> => {
  const trimmed = name.trim();
  if (trimmed.length === 0) return [];
  const lower = trimmed.toLowerCase();
  const hasSpecial = /[^a-z0-9]/u.test(lower);
  if (!hasSpecial) return [];

  const candidates = new Set<string>();
  const add = (value: string): void => {
    const clean = value.trim();
    if (clean.length === 0 || clean.length > 64) return;
    if (clean.toLowerCase() === slug.toLowerCase()) return;
    candidates.add(clean);
  };

  if (lower !== slug) add(lower);

  const ascii = stripDiacritics(lower);
  if (ascii !== lower && ascii !== slug) add(ascii);

  const collapsed = ascii.replace(/[^a-z0-9]+/g, "");
  if (collapsed.length >= 2 && collapsed !== slug) add(collapsed);

  if (lower.includes("&")) {
    const withN = ascii.replace(/\s*&\s*/g, "n").replace(/[^a-z0-9]+/g, "");
    if (withN.length >= 2) add(withN);
    const withAnd = ascii
      .replace(/\s*&\s*/g, "-and-")
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (withAnd.length >= 2) add(withAnd);
  }

  return [...candidates];
};

export const displayNameFromRuleValue = (raw: string): string => {
  const trimmed = raw.trim().replace(/^"|"$/g, "");
  if (trimmed.length === 0) return "";
  if (/[A-Z]/u.test(trimmed)) return trimmed;
  return trimmed
    .split("-")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
};
