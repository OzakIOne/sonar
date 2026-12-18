import { expect, test } from "vitest";
import { previewOffsets } from "./queue-drag.ts";

const metrics = ["a", "b", "c", "d", "e"].map((key, index) => ({
  key,
  top: index * 60,
  height: 56,
}));

test("queue drag: the dragged block slides into the gap and the rows it passes shift up", () => {
  const offsets = previewOffsets({
    metrics,
    dragging: new Set(["a", "b"]),
    target: { key: "d", side: "after" },
  });
  expect(Object.fromEntries(offsets)).toEqual({ a: 120, b: 120, c: -120, d: -120 });
});

test("queue drag: dropping a lower row higher shifts the rows it passes down", () => {
  const offsets = previewOffsets({
    metrics,
    dragging: new Set(["e"]),
    target: { key: "b", side: "before" },
  });
  expect(Object.fromEntries(offsets)).toEqual({ e: -180, b: 60, c: 60, d: 60 });
});

test("queue drag: nothing moves until the pointer is over a resting row", () => {
  expect(previewOffsets({ metrics, dragging: new Set(["a"]), target: null }).size).toBe(0);
  expect(
    previewOffsets({ metrics, dragging: new Set(["a"]), target: { key: "a", side: "after" } }).size,
  ).toBe(0);
});
