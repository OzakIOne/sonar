import { expect, test } from "vitest";
import { RADIO_LENGTH, radioQueue } from "./radio.ts";

const items = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}` }));

const ids = (list: ReadonlyArray<{ readonly id: string }>) => list.map((item) => item.id);

test("starts with a collection track and interleaves merged similar tracks", () => {
  const queue = radioQueue({
    picks: items("c", 2),
    similar: [
      [{ id: "a0" }, { id: "a1" }],
      [{ id: "b0" }, { id: "b1" }],
    ],
  });
  expect(ids(queue)).toEqual(["c0", "a0", "b0", "c1", "a1", "b1"]);
});

test("drops duplicates and similar tracks that already belong to the picks", () => {
  const queue = radioQueue({
    picks: [{ id: "c0" }],
    similar: [
      [{ id: "c0" }, { id: "x" }],
      [{ id: "x" }, { id: "y" }],
    ],
  });
  expect(ids(queue)).toEqual(["c0", "x", "y"]);
});

test("caps the radio length", () => {
  const queue = radioQueue({ picks: items("c", 5), similar: [items("a", 50), items("b", 50)] });
  expect(queue).toHaveLength(RADIO_LENGTH);
  expect(new Set(ids(queue)).size).toBe(RADIO_LENGTH);
});

test("falls back to the picks when nothing is similar", () => {
  expect(ids(radioQueue({ picks: items("c", 3), similar: [[], []] }))).toEqual(["c0", "c1", "c2"]);
});
