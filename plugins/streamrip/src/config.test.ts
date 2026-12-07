import { describe, expect, it } from "vitest";
import { decodeConfig, effectiveQuality } from "./config.ts";
import { defaultConfig } from "./types.ts";

describe("decodeConfig", () => {
  it("fills missing sections with defaults", () => {
    const config = decodeConfig({ defaultQuality: 4 }, "/music");
    expect(config.defaultQuality).toBe(4);
    expect(config.downloadsFolder).toBe("/music");
    expect(config.conversion.enabled).toBe(false);
    expect(config.database.downloadsEnabled).toBe(true);
  });

  it("merges nested sections instead of replacing them", () => {
    const config = decodeConfig({ filepaths: { truncateTo: 80 } }, "/music");
    expect(config.filepaths.truncateTo).toBe(80);
    expect(config.filepaths.folderFormat).toBe(defaultConfig("/music").filepaths.folderFormat);
  });

  it("keeps credentials and per-source quality", () => {
    const config = decodeConfig(
      {
        qobuz: {
          useAuthToken: false,
          emailOrUserId: "a@b.c",
          passwordOrToken: "x",
          appId: "id",
          secrets: [],
          quality: 4,
        },
      },
      "/music",
    );
    expect(config.qobuz?.appId).toBe("id");
    expect(config.qobuz?.quality).toBe(4);
  });

  it("completes a partial credentials block instead of dropping the whole config", () => {
    const config = decodeConfig(
      { qobuz: { appId: "id", secrets: ["s"] }, defaultQuality: 4 },
      "/music",
    );
    expect(config.defaultQuality).toBe(4);
    expect(config.qobuz?.appId).toBe("id");
    expect(config.qobuz?.secrets).toEqual(["s"]);
    expect(config.qobuz?.useAuthToken).toBe(false);
    expect(config.qobuz?.emailOrUserId).toBe("");
  });

  it("leaves a source unconfigured when its block is absent", () => {
    const config = decodeConfig({ defaultQuality: 4 }, "/music");
    expect(config.qobuz).toBeUndefined();
    expect(config.tidal).toBeUndefined();
    expect(config.deezer).toBeUndefined();
    expect(config.soundcloud).toBeUndefined();
  });

  it("falls back to defaults on invalid values", () => {
    const config = decodeConfig({ defaultQuality: "loud" }, "/music");
    expect(config.defaultQuality).toBe(2);
  });
});

describe("effectiveQuality", () => {
  const config = decodeConfig(
    {
      qobuz: {
        useAuthToken: false,
        emailOrUserId: "a@b.c",
        passwordOrToken: "x",
        appId: "id",
        secrets: [],
        quality: 4,
      },
    },
    "/music",
  );

  it("prefers the explicit override", () => {
    expect(effectiveQuality(config, "qobuz", 1)).toBe(1);
  });

  it("prefers the per-source quality", () => {
    expect(effectiveQuality(config, "qobuz")).toBe(4);
  });

  it("falls back to the default quality", () => {
    expect(effectiveQuality(config, "tidal")).toBe(2);
  });
});
