import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  decodeConfigResult,
  defaultDbPath,
  defaultDownloadsFolder,
  effectiveQuality,
  maxQuality,
} from "./config.ts";
import { defaultConfig, defaultTidalCredentials, type StreamripConfig } from "./types.ts";

const withEnv = (values: Readonly<Record<string, string | undefined>>, body: () => void): void => {
  const previous = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(values)) {
    previous.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    body();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const decoded = (raw: unknown, downloadsFolder = "/music"): StreamripConfig => {
  const result = decodeConfigResult(raw, downloadsFolder);
  if (!result.ok) throw new Error(`expected a decodable config: ${result.message}`);
  return result.config;
};

const rejection = (raw: unknown, downloadsFolder = "/music"): string => {
  const result = decodeConfigResult(raw, downloadsFolder);
  if (result.ok) throw new Error("expected the config to be rejected");
  return result.message;
};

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

describe("decodeConfigResult", () => {
  it("fills missing sections with defaults", () => {
    const config = decoded({ defaultQuality: 3 });
    expect(config.defaultQuality).toBe(3);
    expect(config.downloadsFolder).toBe("/music");
    expect(config.conversion.enabled).toBe(false);
    expect(config.database.downloadsEnabled).toBe(true);
  });

  it("merges nested sections instead of replacing them", () => {
    const config = decoded({ filepaths: { truncateTo: 80 } });
    expect(config.filepaths.truncateTo).toBe(80);
    expect(config.filepaths.folderFormat).toBe(defaultConfig("/music").filepaths.folderFormat);
  });

  it("keeps credentials and per-source quality", () => {
    const config = decoded({
      qobuz: {
        useAuthToken: false,
        emailOrUserId: "a@b.c",
        passwordOrToken: "x",
        appId: "id",
        secrets: [],
        quality: 3,
      },
    });
    expect(config.qobuz?.appId).toBe("id");
    expect(config.qobuz?.quality).toBe(3);
  });

  it("completes a partial credentials block instead of dropping the whole config", () => {
    const config = decoded({ qobuz: { appId: "id", secrets: ["s"] }, defaultQuality: 3 });
    expect(config.defaultQuality).toBe(3);
    expect(config.qobuz?.appId).toBe("id");
    expect(config.qobuz?.secrets).toEqual(["s"]);
    expect(config.qobuz?.useAuthToken).toBe(false);
    expect(config.qobuz?.emailOrUserId).toBe("");
  });

  it("gives every source the upstream quality when its block is absent", () => {
    const config = decoded({});
    expect(config.qobuz?.quality).toBe(3);
    expect(config.tidal?.quality).toBe(3);
    expect(config.deezer?.quality).toBe(2);
    expect(config.soundcloud?.quality).toBe(0);
    expect(config.qobuz?.appId).toBe("");
    expect(config.deezer?.arl).toBe("");
  });

  it("accepts the Qobuz hi-res level at the ceiling", () => {
    const config = decoded({
      defaultQuality: maxQuality,
      qobuz: { appId: "id", secrets: ["s"], quality: maxQuality },
    });
    expect(maxQuality).toBe(4);
    expect(config.defaultQuality).toBe(4);
    expect(config.qobuz?.quality).toBe(4);
  });

  it("rejects a quality above the ceiling instead of clamping it", () => {
    expect(rejection({ defaultQuality: maxQuality + 1 })).toContain("defaultQuality");
    expect(rejection({ defaultQuality: 9 })).toContain("defaultQuality");
    expect(rejection({ qobuz: { quality: maxQuality + 1 } })).toContain("qobuz");
  });

  it("rejects a quality that is not an integer", () => {
    expect(rejection({ defaultQuality: "loud" })).toContain("defaultQuality");
    expect(rejection({ defaultQuality: -1 })).toContain("defaultQuality");
  });

  it("reports a mistyped section instead of replacing it with the defaults", () => {
    expect(rejection({ conversion: "loud" })).toContain("config.conversion");
    expect(rejection({ filepaths: [] })).toContain("config.filepaths");
    expect(rejection({ database: null })).toContain("config.database");
    expect(rejection({ tidal: "qobuz" })).toContain("config.tidal");
  });

  it("reports a file without a config object", () => {
    expect(rejection(undefined)).toContain("config");
    expect(rejection("not a config")).toContain("config");
  });

  it("still decodes a valid file", () => {
    expect(decoded({ downloadsFolder: "/music" }).downloadsFolder).toBe("/music");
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

describe("default data paths", () => {
  it("puts the database and the inbox under SONAR_DATA_DIR", () => {
    withEnv(
      {
        SONAR_DATA_DIR: "/tmp/sonar-data",
        SONAR_INBOX_DIR: undefined,
        XDG_DATA_HOME: "/tmp/ignored",
      },
      () => {
        expect(defaultDbPath()).toBe("/tmp/sonar-data/plugins/streamrip/downloads.db");
        expect(defaultDownloadsFolder()).toBe("/tmp/sonar-data/inbox");
      },
    );
  });

  it("downloads into SONAR_INBOX_DIR so the library scan imports the files", () => {
    withEnv({ SONAR_DATA_DIR: "/tmp/sonar-data", SONAR_INBOX_DIR: "/srv/inbox" }, () => {
      expect(defaultDownloadsFolder()).toBe("/srv/inbox");
    });
  });

  it("falls back to XDG_DATA_HOME, then to the home share folder", () => {
    withEnv({ SONAR_DATA_DIR: undefined, XDG_DATA_HOME: "/tmp/xdg-data" }, () => {
      expect(defaultDbPath()).toBe("/tmp/xdg-data/sonar/plugins/streamrip/downloads.db");
    });
    withEnv(
      { SONAR_DATA_DIR: undefined, SONAR_INBOX_DIR: undefined, XDG_DATA_HOME: undefined },
      () => {
        expect(defaultDownloadsFolder()).toBe(join(homedir(), ".local", "share", "sonar", "inbox"));
      },
    );
  });

  it("never writes inside the source tree", () => {
    withEnv({ SONAR_DATA_DIR: undefined, XDG_DATA_HOME: undefined }, () => {
      expect(defaultDbPath()).not.toContain(join(import.meta.dirname, ".."));
      expect(defaultDbPath().startsWith(join(import.meta.dirname, ".."))).toBe(false);
    });
  });
});

describe("effectiveQuality", () => {
  const config = decoded({
    qobuz: {
      useAuthToken: false,
      emailOrUserId: "a@b.c",
      passwordOrToken: "x",
      appId: "id",
      secrets: [],
      quality: 1,
    },
  });

  it("prefers the explicit override", () => {
    expect(effectiveQuality({ config, source: "qobuz", override: 0 })).toBe(0);
  });

  it("prefers the per-source quality", () => {
    expect(effectiveQuality({ config, source: "qobuz" })).toBe(1);
  });

  it("falls back to the default quality when a source carries none", () => {
    const base = decoded({});
    const withoutSourceQuality = {
      ...base,
      tidal: { ...defaultTidalCredentials, quality: undefined },
    };
    expect(effectiveQuality({ config: withoutSourceQuality, source: "tidal" })).toBe(
      base.defaultQuality,
    );
  });

  it("resolves 3/3/2/0 when the file configures no source", () => {
    const empty = decoded({});
    expect(effectiveQuality({ config: empty, source: "qobuz" })).toBe(3);
    expect(effectiveQuality({ config: empty, source: "tidal" })).toBe(3);
    expect(effectiveQuality({ config: empty, source: "deezer" })).toBe(2);
    expect(effectiveQuality({ config: empty, source: "soundcloud" })).toBe(0);
  });
});
