import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeConfig, decodeConfigResult, effectiveQuality } from "./config.ts";
import { defaultConfig, defaultTidalCredentials } from "./types.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

describe("defaultConfig", () => {
  it("matches the config example shipped in the README", async () => {
    const readme = await readFile(join(import.meta.dirname, "..", "README.md"), "utf8");
    const block = readme.split("```json\n")[1]?.split("```")[0];
    expect(block).toBeDefined();
    const parsed: unknown = JSON.parse(block ?? "");
    const raw = isRecord(parsed) ? parsed["config"] : undefined;
    const folder =
      isRecord(raw) && typeof raw["downloadsFolder"] === "string" ? raw["downloadsFolder"] : "";
    expect(raw).toEqual(defaultConfig(folder));
  });
});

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

  it("gives every source the upstream quality when its block is absent", () => {
    const config = decodeConfig({ defaultQuality: 4 }, "/music");
    expect(config.qobuz?.quality).toBe(3);
    expect(config.tidal?.quality).toBe(3);
    expect(config.deezer?.quality).toBe(2);
    expect(config.soundcloud?.quality).toBe(0);
    expect(config.qobuz?.appId).toBe("");
    expect(config.deezer?.arl).toBe("");
  });

  it("falls back to defaults on invalid values", () => {
    const config = decodeConfig({ defaultQuality: "loud" }, "/music");
    expect(config.defaultQuality).toBe(2);
  });

  it("matches the upstream defaults of config.toml", () => {
    const config = defaultConfig("/music");
    expect(config.sourceSubdirectories).toBe(false);
    expect(config.discSubdirectories).toBe(true);
    expect(config.maxConnections).toBe(6);
    expect(config.filepaths.addSinglesToFolder).toBe(false);
    expect(config.conversion.codec).toBe("alac");
    expect(config.conversion.bitDepth).toBe(24);
    expect(config.conversion.samplingRate).toBe(48000);
  });
});

describe("decodeConfigResult", () => {
  it("reports a file that exists but does not decode", () => {
    const result = decodeConfigResult({ defaultQuality: "loud" }, "/music");
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.message).toContain("defaultQuality");
  });

  it("reports a file without a config object", () => {
    const missing = decodeConfigResult(undefined, "/music");
    expect(missing.ok).toBe(false);
    expect(missing.ok ? "" : missing.message).toContain("config");
  });

  it("still decodes a valid file", () => {
    const result = decodeConfigResult({ downloadsFolder: "/music" }, "/music");
    expect(result.ok).toBe(true);
    expect(result.ok ? result.config.downloadsFolder : "").toBe("/music");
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

  it("falls back to the default quality when a source carries none", () => {
    const base = decodeConfig({}, "/music");
    const withoutSourceQuality = {
      ...base,
      tidal: { ...defaultTidalCredentials, quality: undefined },
    };
    expect(effectiveQuality(withoutSourceQuality, "tidal")).toBe(base.defaultQuality);
  });

  it("resolves 3/3/2/0 when the file configures no source", () => {
    const empty = decodeConfig({}, "/music");
    expect(effectiveQuality(empty, "qobuz")).toBe(3);
    expect(effectiveQuality(empty, "tidal")).toBe(3);
    expect(effectiveQuality(empty, "deezer")).toBe(2);
    expect(effectiveQuality(empty, "soundcloud")).toBe(0);
  });
});
