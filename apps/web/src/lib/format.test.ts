import { describe, expect, test } from "vitest";
import { countLabel, formatDuration, formatTotalDuration, plural } from "./format.ts";

describe("formatDuration", () => {
  test.each([
    [0, "0:00"],
    [3, "0:03"],
    [59.6, "1:00"],
    [215, "3:35"],
    [3599, "59:59"],
    [3600, "1:00:00"],
    [4325, "1:12:05"],
    [-4, "0:00"],
    [Number.NaN, "0:00"],
  ])("%s seconds reads %s", (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });
});

describe("formatTotalDuration", () => {
  test.each([
    [0, "0 min"],
    [20, "< 1 min"],
    [2160, "36 min"],
    [3600, "1 h"],
    [4320, "1 h 12 min"],
    [3590, "1 h"],
  ])("%s seconds reads %s", (seconds, expected) => {
    expect(formatTotalDuration(seconds)).toBe(expected);
  });
});

describe("plural", () => {
  test("French treats 0 and 1 as singular", () => {
    expect(countLabel({ count: 0, noun: "tracks" })).toBe("0 piste");
    expect(countLabel({ count: 1, noun: "tracks" })).toBe("1 piste");
    expect(countLabel({ count: 2, noun: "tracks" })).toBe("2 pistes");
    expect(countLabel({ count: 1_000_000, noun: "albums" })).toBe(
      `${new Intl.NumberFormat("fr-FR").format(1_000_000)} albums`,
    );
  });

  test("English treats only 1 as singular", () => {
    expect(countLabel({ count: 0, noun: "results", locale: "en" })).toBe("0 results");
    expect(countLabel({ count: 1, noun: "results", locale: "en" })).toBe("1 result");
  });

  test("picks between any two keys", () => {
    expect(plural({ count: 3, one: "count.artists.one", other: "count.artists.other" })).toBe(
      "3 artistes",
    );
  });
});
