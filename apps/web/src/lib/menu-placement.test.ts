import { expect, test } from "vitest";
import { menuPlacementOf } from "./menu-placement.ts";

test("menu opens below when the room below fits it", () => {
  expect(
    menuPlacementOf({
      anchor: { top: 100, bottom: 132 },
      boundary: { top: 0, bottom: 600 },
      menuHeight: 240,
    }),
  ).toBe("below");
});

test("menu flips above when the room below is too short and above is larger", () => {
  expect(
    menuPlacementOf({
      anchor: { top: 500, bottom: 532 },
      boundary: { top: 0, bottom: 600 },
      menuHeight: 240,
    }),
  ).toBe("above");
});

test("menu stays below when neither side fits and below is larger", () => {
  expect(
    menuPlacementOf({
      anchor: { top: 100, bottom: 132 },
      boundary: { top: 0, bottom: 300 },
      menuHeight: 240,
    }),
  ).toBe("below");
});
