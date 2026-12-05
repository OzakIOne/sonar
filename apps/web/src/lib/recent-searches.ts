import { Option, Schema } from "effect";

const limit = 8;
const storedSearches = Schema.fromJsonString(Schema.Array(Schema.String));
const searchKey = (term: string): string => term.normalize("NFC").toLowerCase();
const storageKey = (userId: string): string => `sonar:library:recent-searches:${userId}`;

const distinctSearches = (terms: readonly string[]): readonly string[] => {
  const seen = new Set<string>();
  const recent: string[] = [];
  for (const value of terms) {
    const term = value.trim();
    const key = searchKey(term);
    if (term.length === 0 || seen.has(key)) continue;
    seen.add(key);
    recent.push(term);
    if (recent.length === limit) break;
  }
  return recent;
};

export const RecentSearchAction = Schema.TaggedUnion({
  Read: {},
  Record: { term: Schema.String },
  Clear: {},
});

export const updateRecentSearches = (options: {
  readonly storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly userId: string;
  readonly action: typeof RecentSearchAction.Type;
}): readonly string[] | undefined => {
  try {
    const storage = options.storage();
    const key = storageKey(options.userId);
    if (options.action._tag === "Clear") {
      storage.removeItem(key);
      return [];
    }
    const stored = Schema.decodeUnknownOption(storedSearches)(storage.getItem(key));
    const terms = Option.getOrElse(stored, () => []);
    if (options.action._tag === "Read" || options.action.term.trim().length === 0) {
      return distinctSearches(terms);
    }
    const recent = distinctSearches([options.action.term, ...terms]);
    storage.setItem(key, JSON.stringify(recent));
    return recent;
  } catch {
    return options.action._tag === "Clear" ? undefined : [];
  }
};
