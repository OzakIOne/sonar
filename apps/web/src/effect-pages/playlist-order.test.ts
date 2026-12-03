import { expect, test } from "vitest";
import { planPlaylistMove, positionBetween } from "./playlist-order.ts";

const items = [
  { trackId: "first", position: 0 },
  { trackId: "second", position: 1 },
  { trackId: "third", position: 2 },
];

test("adjacent swaps use the destination's neighbors after taking out the moved track", () => {
  const up = planPlaylistMove({ items, total: 3, trackId: "third", direction: "up" });
  const down = planPlaylistMove({ items, total: 3, trackId: "first", direction: "down" });
  expect(up && positionBetween(up)).toBe(0.5);
  expect(down && positionBetween(down)).toBe(1.5);
  expect(planPlaylistMove({ items, total: 3, trackId: "first", direction: "up" })).toBeNull();
  expect(planPlaylistMove({ items, total: 4, trackId: "third", direction: "down" })).toBeNull();
});

test("moving onto the last visible row needs a bounding item from the next page", () => {
  const plan = planPlaylistMove({ items, total: 4, trackId: "second", direction: "down" });
  expect(plan).toMatchObject({ neighborId: "third", lower: 2, upper: null, tailOffset: 2 });
});

test.each([
  { lower: 3, upper: 3 },
  { lower: 2, upper: 1 },
  { lower: 1, upper: 1 + Number.EPSILON },
  { lower: 0, upper: Number.MIN_VALUE },
  { lower: Number.MAX_VALUE, upper: null },
  { lower: null, upper: -Number.MAX_VALUE },
  { lower: 0, upper: Number.POSITIVE_INFINITY },
])("does not write an ambiguous position for $lower to $upper", (bounds) => {
  expect(positionBetween(bounds)).toBeNull();
});

test("extends true edges and finds an interior position even across extreme signs", () => {
  expect(positionBetween({ lower: null, upper: 0 })).toBe(-1);
  expect(positionBetween({ lower: 2, upper: null })).toBe(3);
  expect(positionBetween({ lower: -Number.MAX_VALUE, upper: Number.MAX_VALUE })).toBe(0);
});
