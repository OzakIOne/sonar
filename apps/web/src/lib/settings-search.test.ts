import { describe, expect, it } from "vitest";
import {
  SETTINGS_SEARCH_ENTRIES,
  hasAnySetting,
  normalizeSettingsQuery,
  visibleSettingsItems,
} from "./settings-search.ts";

describe("settings-search", () => {
  it("normalizes accents, casing, and whitespace", () => {
    expect(normalizeSettingsQuery("  Égaliseur  Basses  ")).toBe("egaliseur basses");
    expect(normalizeSettingsQuery("À   propos")).toBe("a propos");
  });

  it("returns all items when query is empty or whitespace", () => {
    expect(visibleSettingsItems("").size).toBe(SETTINGS_SEARCH_ENTRIES.length);
    expect(visibleSettingsItems("   ").size).toBe(SETTINGS_SEARCH_ENTRIES.length);
  });

  it("matches settings by French labels, English synonyms, and multi-word queries", () => {
    expect([...visibleSettingsItems("égaliseur")]).toEqual(["playback.equalizer"]);
    expect([...visibleSettingsItems("eq bass")]).toEqual(["playback.equalizer"]);
    expect([...visibleSettingsItems("replaygain")]).toEqual(["playback.normalization"]);
    expect([...visibleSettingsItems("autoplay")]).toEqual(["playback.autoplay"]);
    expect([...visibleSettingsItems("lecture automatique")]).toEqual(["playback.autoplay"]);
    expect([...visibleSettingsItems("crossfade")]).toEqual(["playback.transitions"]);
    expect([...visibleSettingsItems("lastfm")]).toEqual(["scrobbling.lastfm"]);
    expect([...visibleSettingsItems("backup json")]).toEqual(["library.export"]);
    expect([...visibleSettingsItems("subsonic")]).toEqual(["account.subsonic"]);
    expect([...visibleSettingsItems("mot de passe feishin")]).toEqual(["account.subsonic"]);

    const volumeMatches = visibleSettingsItems("volume");
    expect(hasAnySetting(volumeMatches, ["playback.volumeBoost", "playback.normalization"])).toBe(
      true,
    );
    expect(volumeMatches.has("about.version")).toBe(false);
  });

  it("returns an empty set for unmatched queries", () => {
    expect(visibleSettingsItems("introuvable-xyz").size).toBe(0);
  });
});
