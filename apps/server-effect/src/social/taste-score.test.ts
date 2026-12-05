import { describe, expect, test } from "vitest";
import { computeTasteBlend } from "./taste-score.ts";

const ids = (letters: string): ReadonlyArray<string> =>
  letters.split("").map((letter) => `id-${letter}`);

describe("taste blend score", () => {
  test.each([
    {
      first: "ABCD",
      second: "ABCDE",
      expected: { state: "insufficient_signal", basis: "favorites" },
    },
    {
      first: "ABCDE",
      second: "FGHIJ",
      expected: { state: "ready", basis: "favorites", scorePercent: 0, trackIds: ids("ABFG") },
    },
    {
      first: "ABCDE",
      second: "ABCDE",
      expected: { state: "ready", basis: "favorites", scorePercent: 100, trackIds: ids("AB") },
    },
    {
      first: "ABCDE",
      second: "ACDFGH",
      expected: { state: "ready", basis: "favorites", scorePercent: 38, trackIds: ids("ABCEFG") },
    },
  ])("vector $first | $second", (vector) => {
    expect(computeTasteBlend({ first: ids(vector.first), second: ids(vector.second) })).toEqual(
      vector.expected,
    );
    expect(computeTasteBlend({ first: ids(vector.second), second: ids(vector.first) })).toEqual(
      vector.expected,
    );
  });

  test("rounds an exact half up", () => {
    const others = Array.from({ length: 35 }, (_, index) => `other-${index}`);
    const result = computeTasteBlend({ first: ids("ABCDE"), second: ["id-A", ...others] });
    expect(result).toMatchObject({ scorePercent: 3 });
  });

  test("counts a repeated favorite once", () => {
    expect(computeTasteBlend({ first: ids("AABCD"), second: ids("ABCDE") })).toEqual({
      state: "insufficient_signal",
      basis: "favorites",
    });
  });
});
