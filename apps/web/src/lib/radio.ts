export const RADIO_SEEDS = 3;
export const RADIO_COLLECTION_PICKS = 5;
export const RADIO_LENGTH = 40;
export const RADIO_SIMILAR_LIMIT = 20;

const SIMILAR_PER_PICK = 2;

const roundRobin = <Item>(lists: ReadonlyArray<ReadonlyArray<Item>>): ReadonlyArray<Item> => {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, row) =>
    lists.flatMap((list) => {
      const item = list[row];
      return item === undefined ? [] : [item];
    }),
  ).flat();
};

export const radioQueue = <Item extends { readonly id: string }>(options: {
  readonly picks: ReadonlyArray<Item>;
  readonly similar: ReadonlyArray<ReadonlyArray<Item>>;
}): ReadonlyArray<Item> => {
  const seen = new Set(options.picks.map((item) => item.id));
  const related = roundRobin(options.similar).filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  const queue: Array<Item> = [];
  let relatedIndex = 0;
  for (const pick of options.picks) {
    queue.push(pick);
    queue.push(...related.slice(relatedIndex, relatedIndex + SIMILAR_PER_PICK));
    relatedIndex += SIMILAR_PER_PICK;
  }
  queue.push(...related.slice(relatedIndex));
  return queue.slice(0, RADIO_LENGTH);
};
