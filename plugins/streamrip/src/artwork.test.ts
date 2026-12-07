import { describe, expect, it } from "vitest";
import { pickCover } from "./artwork.ts";
import type { CoverEntry } from "./types.ts";

const covers: ReadonlyArray<CoverEntry> = [
  { size: "thumbnail", url: "thumb", path: null },
  { size: "large", url: "large", path: null },
  { size: "original", url: "original", path: null },
];

describe("pickCover", () => {
  it("returns the requested size when present", () => {
    expect(pickCover(covers, "large")?.url).toBe("large");
  });

  it("falls back to the largest available size", () => {
    expect(pickCover(covers, "small")?.url).toBe("original");
  });

  it("ignores covers without a url", () => {
    expect(
      pickCover(
        [
          { size: "original", url: null, path: null },
          { size: "small", url: "small", path: null },
        ],
        "original",
      )?.url,
    ).toBe("small");
  });

  it("returns null when nothing is available", () => {
    expect(pickCover([], "large")).toBeNull();
  });
});
