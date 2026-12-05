export const MINIMUM_FAVORITES = 5;
const PICKS_PER_GROUP = 2;

export type TasteBlendResult =
  | { readonly state: "insufficient_signal"; readonly basis: "favorites" }
  | {
      readonly state: "ready";
      readonly basis: "favorites";
      readonly scorePercent: number;
      readonly trackIds: ReadonlyArray<string>;
    };

const lexical = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const lowest = (ids: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...ids].sort(lexical).slice(0, PICKS_PER_GROUP);

export const computeTasteBlend = (input: {
  readonly first: ReadonlyArray<string>;
  readonly second: ReadonlyArray<string>;
}): TasteBlendResult => {
  const first = new Set(input.first);
  const second = new Set(input.second);
  if (first.size < MINIMUM_FAVORITES || second.size < MINIMUM_FAVORITES) {
    return { state: "insufficient_signal", basis: "favorites" };
  }
  const common = [...first].filter((id) => second.has(id));
  const onlyFirst = [...first].filter((id) => !second.has(id));
  const onlySecond = [...second].filter((id) => !first.has(id));
  const union = common.length + onlyFirst.length + onlySecond.length;
  const scorePercent = Math.floor((200 * common.length + union) / (2 * union));
  const trackIds = [...lowest(common), ...lowest(onlyFirst), ...lowest(onlySecond)].sort(lexical);
  return { state: "ready", basis: "favorites", scorePercent, trackIds };
};
