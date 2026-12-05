import { describe, expect, it } from "vitest";
import {
  SETTINGS_SEARCH_ENTRIES,
  hasAnySetting,
  normalizeSettingsQuery,
  visibleSettingsItems,
} from "./settings-search.ts";

const owner = { owner: true };

describe("settings-search", () => {
  it("normalizes accents, casing, and whitespace", () => {
    expect(normalizeSettingsQuery("  Égaliseur  Basses  ")).toBe("egaliseur basses");
    expect(normalizeSettingsQuery("À   propos")).toBe("a propos");
  });

  it("returns all items when query is empty or whitespace", () => {
    expect(visibleSettingsItems("", owner).size).toBe(SETTINGS_SEARCH_ENTRIES.length);
    expect(visibleSettingsItems("   ", owner).size).toBe(SETTINGS_SEARCH_ENTRIES.length);
  });

  it("matches settings by French labels, English synonyms, and multi-word queries", () => {
    expect([...visibleSettingsItems("égaliseur", owner)]).toEqual(["playback.equalizer"]);
    expect([...visibleSettingsItems("eq bass", owner)]).toEqual(["playback.equalizer"]);
    expect([...visibleSettingsItems("replaygain", owner)]).toEqual(["playback.normalization"]);
    expect([...visibleSettingsItems("autoplay", owner)]).toEqual(["playback.autoplay"]);
    expect([...visibleSettingsItems("lecture automatique", owner)]).toEqual(["playback.autoplay"]);
    expect([...visibleSettingsItems("crossfade", owner)]).toEqual(["playback.transitions"]);
    expect([...visibleSettingsItems("lastfm", owner)]).toEqual(["scrobbling.lastfm"]);
    expect([...visibleSettingsItems("backup json", owner)]).toEqual(["library.export"]);
    expect([...visibleSettingsItems("subsonic", owner)]).toEqual(["account.subsonic"]);
    expect([...visibleSettingsItems("mot de passe feishin", owner)]).toEqual(["account.subsonic"]);

    const volumeMatches = visibleSettingsItems("volume", owner);
    expect(hasAnySetting(volumeMatches, ["playback.volumeBoost", "playback.normalization"])).toBe(
      true,
    );
    expect(volumeMatches.has("about.version")).toBe(false);
  });

  it("hides owner-only settings from members", () => {
    const member = { owner: false };
    expect(visibleSettingsItems("famille", owner).has("family.accounts")).toBe(true);
    expect(visibleSettingsItems("famille", member).size).toBe(0);
    const all = visibleSettingsItems("", member);
    expect(all.size).toBe(SETTINGS_SEARCH_ENTRIES.length - 3);
    for (const id of ["family.accounts", "library.imports", "library.export"] as const) {
      expect(all.has(id)).toBe(false);
    }
    expect(all.has("library.offline")).toBe(true);
  });

  it("returns an empty set for unmatched queries", () => {
    expect(visibleSettingsItems("introuvable-xyz", owner).size).toBe(0);
  });
});
