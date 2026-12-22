import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { fuzzyMatch } from "./fuzzy-match.ts";

const scoreOf = (query: string, text: string): number =>
  Option.match(fuzzyMatch(query, text), { onNone: () => -1, onSome: (match) => match.score });

const positionsOf = (query: string, text: string): ReadonlyArray<number> =>
  Option.match(fuzzyMatch(query, text), { onNone: () => [], onSome: (match) => match.positions });

describe("fuzzyMatch", () => {
  it("matches every text when the query is empty", () => {
    expect(scoreOf("  ", "Library")).toBe(0);
  });

  it("matches letters in order even with gaps", () => {
    expect(positionsOf("lbr", "Library")).toEqual([0, 2, 3]);
  });

  it("refuses letters out of order", () => {
    expect(Option.isNone(fuzzyMatch("yl", "Library"))).toBe(true);
  });

  it("ignores case and accents", () => {
    expect(positionsOf("biblio", "Bibliothèque")).toEqual([0, 1, 2, 3, 4, 5]);
    expect(positionsOf("theque", "Bibliothèque")).toEqual([6, 7, 8, 9, 10, 11]);
  });

  it("prefers word starts for initials", () => {
    expect(positionsOf("np", "New playlist")).toEqual([0, 4]);
  });

  it("still matches when a word start would come too late", () => {
    expect(positionsOf("bc", "abc bx")).toEqual([1, 2]);
  });

  it("ranks a prefix above a scattered match", () => {
    expect(scoreOf("set", "Settings")).toBeGreaterThan(scoreOf("set", "Search tracks"));
  });

  it("ranks a contiguous match above a scattered one", () => {
    expect(scoreOf("play", "Playlists")).toBeGreaterThan(scoreOf("play", "Open the playing album"));
    expect(scoreOf("play", "Open the playing album")).toBeGreaterThan(
      scoreOf("play", "Plugin library"),
    );
  });
});
