import { describe, expect, it } from "vitest";
import {
  cleanFilepath,
  cleanFilename,
  formatFolderPath,
  formatTrackPath,
  truncatePath,
} from "./filepath-utils.ts";

type TrackMeta = Parameters<typeof formatTrackPath>[1];
type FolderMeta = Parameters<typeof formatFolderPath>[1];

const trackMeta = (overrides: Partial<TrackMeta> = {}): TrackMeta => ({
  id: "track-1",
  tracknumber: 3,
  artist: "Fleetwood Mac",
  albumartist: "Fleetwood Mac",
  composer: null,
  title: "Dreams",
  albumcomposer: null,
  explicit: false,
  ...overrides,
});

const folderMeta = (overrides: Partial<FolderMeta> = {}): FolderMeta => ({
  albumartist: "Fleetwood Mac",
  title: "Rumours",
  year: "1977",
  bitDepth: 16,
  samplingRate: 44.1,
  container: "flac",
  id: "123",
  albumcomposer: null,
  ...overrides,
});

describe("formatTrackPath", () => {
  it("keeps a replacement pattern in the title literal", () => {
    expect(formatTrackPath("{title}", trackMeta({ title: "A$&B" }))).toBe("A$&B");
    expect(formatTrackPath("{artist} - {title}", trackMeta({ title: "A$&B" }))).toBe(
      "Fleetwood Mac - A$&B",
    );
  });

  it("keeps a post-match pattern in the title literal", () => {
    expect(formatTrackPath("{title}", trackMeta({ title: "A$'B" }))).toBe("A$'B");
  });

  it("keeps a dollar escape in the title literal", () => {
    expect(formatTrackPath("{title}", trackMeta({ title: "A$$B" }))).toBe("A$$B");
  });

  it("keeps a capture reference in the title literal", () => {
    expect(formatTrackPath("{title}", trackMeta({ title: "A$1B" }))).toBe("A$1B");
  });

  it("does not expand a placeholder that comes from the data", () => {
    expect(formatTrackPath("{title}", trackMeta({ title: "{artist}" }))).toBe("{artist}");
  });

  it("pads the track number and leaves unknown placeholders alone", () => {
    expect(formatTrackPath("{tracknumber:02}. {title}", trackMeta())).toBe("03. Dreams");
    expect(formatTrackPath("{unknown} {title}", trackMeta())).toBe("{unknown} Dreams");
  });

  it("marks explicit tracks", () => {
    expect(formatTrackPath("{title}{explicit}", trackMeta({ explicit: true }))).toBe(
      "Dreams (Explicit) ",
    );
  });
});

describe("formatFolderPath", () => {
  it("keeps replacement patterns in every field literal", () => {
    expect(
      formatFolderPath("{albumartist}/{title}", folderMeta({ albumartist: "A$&B", title: "A$`B" })),
    ).toBe("A$&B/A$`B");
  });

  it("does not expand a placeholder that comes from the data", () => {
    expect(formatFolderPath("{albumartist}/{title}", folderMeta({ title: "{albumartist}" }))).toBe(
      "Fleetwood Mac/{albumartist}",
    );
  });

  it("cleans every substituted field", () => {
    expect(formatFolderPath("{albumartist} - {title}", folderMeta({ title: "Rumours/Live" }))).toBe(
      "Fleetwood Mac - Rumours_Live",
    );
  });
});

describe("cleanFilename", () => {
  it("replaces forbidden characters with an underscore", () => {
    expect(cleanFilename('AC/DC: "Highway to Hell"')).toBe("AC_DC_ _Highway to Hell_");
    expect(cleanFilename("A|B?C*D<E>F\\G")).toBe("A_B_C_D_E_F_G");
  });

  it("falls back to Unknown only when nothing usable came in", () => {
    expect(cleanFilename("")).toBe("Unknown");
    expect(cleanFilename("   ")).toBe("Unknown");
    expect(cleanFilename("...")).toBe("Unknown");
  });

  it("truncates on code points, never inside a surrogate pair", () => {
    expect(cleanFilename("😀".repeat(100))).toBe("😀".repeat(63));
  });

  it("transliterates the diacritics instead of deleting the letters", () => {
    expect(cleanFilename("Sigur Rós", true)).toBe("Sigur Ros");
    expect(cleanFilename("Motörhead", true)).toBe("Motorhead");
    expect(cleanFilename("Ágætis byrjun", true)).toBe("Agaetis byrjun");
    expect(cleanFilename("Straße", true)).toBe("Strasse");
  });

  it("leaves a name alone unless the restriction is asked for", () => {
    expect(cleanFilename("Sigur Rós")).toBe("Sigur Rós");
  });

  it("never renders the original once the restriction empties the name", () => {
    expect(cleanFilename("日本語", true)).toBe("Unknown");
  });
});

describe("cleanFilepath", () => {
  it("drops separators that name no directory instead of inventing Unknown", () => {
    expect(cleanFilepath("/a//b/")).toBe("a/b");
    expect(cleanFilepath("a\\\\b")).toBe("a/b");
    expect(cleanFilepath("//")).toBe("");
    expect(cleanFilepath("")).toBe("");
    expect(cleanFilepath("/a//b/")).not.toContain("Unknown");
  });

  it("cleans every remaining segment", () => {
    expect(cleanFilepath("Fleetwood Mac/Rumours: Live")).toBe("Fleetwood Mac/Rumours_ Live");
    expect(cleanFilepath("Sigur Rós/Ágætis", true)).toBe("Sigur Ros/Agaetis");
  });
});

describe("truncatePath", () => {
  it("truncates on code points", () => {
    expect(truncatePath("a😀b", 2)).toBe("a😀");
    expect(truncatePath("😀😀😀", 2)).toBe("😀😀");
  });

  it("leaves a path that already fits untouched", () => {
    expect(truncatePath("abc", 5)).toBe("abc");
    expect(truncatePath("abc", 0)).toBe("abc");
  });
});
