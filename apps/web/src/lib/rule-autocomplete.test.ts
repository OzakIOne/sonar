import { describe, expect, it } from "vitest";
import {
  applyRuleCompletion,
  extractRuleTagRefs,
  findMissingRuleTags,
  suggestRuleCompletions,
  type AutocompleteTag,
} from "./rule-autocomplete.ts";

const sampleTags: ReadonlyArray<AutocompleteTag> = [
  { id: "t1", facet: "genre", slug: "rap-fr", name: "Rap FR", aliases: ["rapfr"] },
  { id: "t2", facet: "genre", slug: "r-b", name: "R&B", aliases: ["rnb", "r&b"] },
  { id: "t3", facet: "humeur", slug: "nocturne", name: "Nocturne", aliases: [] },
];

describe("rule-autocomplete", () => {
  it("extracts facet tag references and detects missing tags when library has none or partial tags", () => {
    expect(extractRuleTagRefs("genre:synth-wave -humeur:nocturne energie>=4")).toEqual([
      { facet: "genre", rawValue: "synth-wave", slug: "synth-wave" },
      { facet: "humeur", rawValue: "nocturne", slug: "nocturne" },
    ]);

    expect(findMissingRuleTags("genre:synth-wave", [])).toEqual([
      { facet: "genre", rawValue: "synth-wave", slug: "synth-wave" },
    ]);

    expect(findMissingRuleTags("genre:rnb genre:synth-wave", sampleTags)).toEqual([
      { facet: "genre", rawValue: "synth-wave", slug: "synth-wave" },
    ]);
  });

  it("suggests matching facets and tags by facet, name, or alias", () => {
    const facetSuggestions = suggestRuleCompletions("gen", sampleTags);
    expect(facetSuggestions.some((item) => item.label === "genre:")).toBe(true);

    const genreTags = suggestRuleCompletions("genre:", sampleTags);
    expect(genreTags.map((item) => item.detail)).toEqual(["genre:rap-fr", "genre:r-b"]);

    const aliasMatch = suggestRuleCompletions("genre:rnb", sampleTags);
    expect(aliasMatch.map((item) => item.label)).toEqual(["R&B"]);

    const negated = suggestRuleCompletions("-humeur:noc", sampleTags);
    expect(negated[0]?.insert).toBe("-humeur:nocturne ");
  });

  it("applies completion cleanly replacing only the active token", () => {
    const [suggestion] = suggestRuleCompletions("energie>=4 genre:ra", sampleTags);
    expect(suggestion).toBeDefined();
    if (suggestion !== undefined) {
      expect(applyRuleCompletion("energie>=4 genre:ra", suggestion)).toBe(
        "energie>=4 genre:rap-fr ",
      );
    }
  });
});
