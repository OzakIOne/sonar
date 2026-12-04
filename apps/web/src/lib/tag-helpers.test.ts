import { describe, expect, it } from "vitest";
import { autoAliasesForTag, displayNameFromRuleValue, slugifyTag } from "./tag-helpers.ts";

describe("tag-helpers", () => {
  it("slugifies accented and special-character tag names", () => {
    expect(slugifyTag("Électro")).toBe("electro");
    expect(slugifyTag("R&B")).toBe("r-b");
    expect(slugifyTag("Rap FR")).toBe("rap-fr");
    expect(slugifyTag("Post-Punk")).toBe("post-punk");
  });

  it("generates automatic aliases for special-character tags and none for plain ASCII", () => {
    expect(autoAliasesForTag("rock", "rock")).toEqual([]);
    expect(autoAliasesForTag("Électro", "electro")).toEqual(["électro"]);

    const rnb = autoAliasesForTag("R&B", "r-b");
    expect(rnb).toContain("r&b");
    expect(rnb).toContain("rb");
    expect(rnb).toContain("rnb");
    expect(rnb).toContain("r-and-b");
    expect(rnb).not.toContain("r-b");

    const postPunk = autoAliasesForTag("Post-Punk", "post-punk");
    expect(postPunk).toContain("postpunk");
    expect(postPunk).not.toContain("post-punk");
  });

  it("formats rule slug values into readable tag display names", () => {
    expect(displayNameFromRuleValue("synth-wave")).toBe("Synth Wave");
    expect(displayNameFromRuleValue("R&B")).toBe("R&B");
    expect(displayNameFromRuleValue('"drum & bass"')).toBe("Drum & bass");
  });
});
