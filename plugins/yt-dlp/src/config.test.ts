import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  DEFAULT_CONFIG,
  childEnvironment,
  dataRoot,
  decodeConfig,
  mergeConfig,
  pluginDataFolder,
  pythonInstallDir,
  uvCacheDir,
  venvDir,
} from "./config.ts";

const originalDataDir = process.env["SONAR_DATA_DIR"];
const originalXdg = process.env["XDG_DATA_HOME"];

beforeEach(() => {
  delete process.env["SONAR_DATA_DIR"];
  delete process.env["XDG_DATA_HOME"];
});

afterEach(() => {
  const restore = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  restore("SONAR_DATA_DIR", originalDataDir);
  restore("XDG_DATA_HOME", originalXdg);
});

describe("yt-dlp config", () => {
  test("ignores an empty or foreign state blob", () => {
    expect(decodeConfig(null)).toBeNull();
    expect(decodeConfig({})).toBeNull();
    expect(decodeConfig({ config: { audioFormat: "alac" } })).toBeNull();
  });

  test("reads a stored configuration back", () => {
    const stored = { config: { ...DEFAULT_CONFIG, audioFormat: "opus", concurrency: 2 } };
    expect(decodeConfig(stored)).toMatchObject({ audioFormat: "opus", concurrency: 2 });
  });

  test("upgrades a legacy stored configuration without mediaMode or videoFormat", () => {
    const legacy = {
      config: {
        audioFormat: "flac",
        playlist: true,
        embedMetadata: true,
        embedThumbnail: false,
        concurrency: 3,
        cookieFile: null,
        proxy: null,
        retries: 4,
      },
    };
    expect(decodeConfig(legacy)).toEqual({
      ...legacy.config,
      mediaMode: "audio",
      videoFormat: "mp4",
    });
  });

  test("refuses a configuration outside the allowed bounds", () => {
    expect(decodeConfig({ config: { ...DEFAULT_CONFIG, concurrency: 0 } })).toBeNull();
    expect(decodeConfig({ config: { ...DEFAULT_CONFIG, retries: 42 } })).toBeNull();
  });

  test("patches one key and keeps the rest", () => {
    const next = mergeConfig(DEFAULT_CONFIG, { audioFormat: "flac", playlist: true });
    expect(next.audioFormat).toBe("flac");
    expect(next.playlist).toBe(true);
    expect(next.concurrency).toBe(DEFAULT_CONFIG.concurrency);
  });

  test("an empty patch leaves the configuration untouched", () => {
    expect(mergeConfig(DEFAULT_CONFIG, {})).toEqual(DEFAULT_CONFIG);
  });

  test("passes a minimal environment to the worker and no server secret", () => {
    process.env["SONAR_SECRET"] = "server-secret";
    process.env["SONAR_API_TOKEN"] = "server-token";
    const environment = childEnvironment();
    expect(environment["SONAR_SECRET"]).toBeUndefined();
    expect(environment["SONAR_API_TOKEN"]).toBeUndefined();
    expect(environment["UV_PROJECT_ENVIRONMENT"]).toBe(venvDir());
    expect(environment["UV_CACHE_DIR"]).toBe(uvCacheDir());
    expect(environment["UV_PYTHON_INSTALL_DIR"]).toBe(pythonInstallDir());
    delete process.env["SONAR_SECRET"];
    delete process.env["SONAR_API_TOKEN"];
  });

  test("uses SONAR_DATA_DIR and keeps the plugin state beside the server's", () => {
    process.env["SONAR_DATA_DIR"] = "/srv/sonar";
    expect(dataRoot()).toBe("/srv/sonar");
    expect(pluginDataFolder()).toBe("/srv/sonar/plugins/yt-dlp");
  });

  test("falls back to the server's own defaults", () => {
    expect(dataRoot()).toBe(resolve("./data"));
  });
});
