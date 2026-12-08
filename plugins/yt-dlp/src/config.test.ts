import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { DEFAULT_CONFIG, dataRoot, decodeConfig, defaultInboxDir, mergeConfig } from "./config.ts";

const originalDataDir = process.env["SONAR_DATA_DIR"];
const originalInbox = process.env["SONAR_INBOX_DIR"];
const originalXdg = process.env["XDG_DATA_HOME"];

beforeEach(() => {
  delete process.env["SONAR_DATA_DIR"];
  delete process.env["SONAR_INBOX_DIR"];
  delete process.env["XDG_DATA_HOME"];
});

afterEach(() => {
  const restore = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  restore("SONAR_DATA_DIR", originalDataDir);
  restore("SONAR_INBOX_DIR", originalInbox);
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

  test("puts the data folder under SONAR_DATA_DIR when it is set", () => {
    process.env["SONAR_DATA_DIR"] = "/srv/sonar";
    expect(dataRoot()).toBe("/srv/sonar");
    expect(defaultInboxDir()).toBe("/srv/sonar/inbox");
  });

  test("honours SONAR_INBOX_DIR over the data folder", () => {
    process.env["SONAR_DATA_DIR"] = "/srv/sonar";
    process.env["SONAR_INBOX_DIR"] = "/music/incoming";
    expect(defaultInboxDir()).toBe("/music/incoming");
  });

  test("falls back to the shared XDG data folder", () => {
    process.env["XDG_DATA_HOME"] = "/home/listener/.local/share";
    expect(dataRoot()).toBe("/home/listener/.local/share/sonar");
  });
});
