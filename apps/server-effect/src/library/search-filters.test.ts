import { describe, expect, test } from "vitest";
import { splitSearchQuery } from "./search-filters.ts";

describe("splitSearchQuery", () => {
  test("keeps plain text out of the filter expression", () => {
    expect(splitSearchQuery("daft punk")).toEqual({
      text: "daft punk",
      filters: [],
      queryExpr: "",
    });
  });

  test("keeps OR and parentheses when free text is mixed in", () => {
    expect(splitSearchQuery("(#rock OR #jazz) beatles NOT mood:calm")).toEqual({
      text: "beatles",
      filters: ["tag:rock", "tag:jazz", "mood:calm"],
      queryExpr: "( tag:rock OR tag:jazz ) NOT mood:calm",
    });
  });

  test("drops operators left dangling by removed text", () => {
    expect(splitSearchQuery("beatles OR #jazz AND").queryExpr).toBe("tag:jazz");
    expect(splitSearchQuery("#jazz OR (beatles) NOT").queryExpr).toBe("tag:jazz");
    expect(splitSearchQuery("#jazz AND OR beatles OR #rock").queryExpr).toBe(
      "tag:jazz OR tag:rock",
    );
  });
});
