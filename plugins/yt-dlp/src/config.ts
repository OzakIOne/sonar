import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Schema } from "effect";
import type { PluginContext } from "../../../packages/contract/src/plugin.ts";

export const AUDIO_FORMATS = ["best", "flac", "m4a", "mp3", "opus", "ogg", "wav"] as const;

export const Config = Schema.Struct({
  audioFormat: Schema.Literals(AUDIO_FORMATS),
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  concurrency: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
  cookieFile: Schema.NullOr(Schema.String),
  proxy: Schema.NullOr(Schema.String),
  retries: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
});

export type YtdlpConfig = Schema.Schema.Type<typeof Config>;

export const ConfigPatch = Schema.Struct({
  audioFormat: Schema.optionalKey(Schema.Literals(AUDIO_FORMATS)),
  playlist: Schema.optionalKey(Schema.Boolean),
  embedMetadata: Schema.optionalKey(Schema.Boolean),
  embedThumbnail: Schema.optionalKey(Schema.Boolean),
  concurrency: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))),
  cookieFile: Schema.optionalKey(Schema.NullOr(Schema.String)),
  proxy: Schema.optionalKey(Schema.NullOr(Schema.String)),
  retries: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))),
});

export type ConfigPatch = Schema.Schema.Type<typeof ConfigPatch>;

export const DEFAULT_CONFIG: YtdlpConfig = {
  audioFormat: "best",
  playlist: false,
  embedMetadata: true,
  embedThumbnail: true,
  concurrency: 1,
  cookieFile: null,
  proxy: null,
  retries: 3,
};

export class ConfigError extends Schema.TaggedError<ConfigError>()("yt-dlp/ConfigError", {
  message: Schema.String,
}) {}

const configured = (name: string): string | undefined => {
  const value = process.env[name];
  return value === undefined || value.length === 0 ? undefined : value;
};

export const dataRoot = (): string => {
  const sonarDataDir = configured("SONAR_DATA_DIR");
  if (sonarDataDir !== undefined) return sonarDataDir;
  const shared = configured("XDG_DATA_HOME") ?? join(homedir(), ".local", "share");
  return join(shared, "sonar");
};

export const pluginDataFolder = (): string => join(dataRoot(), "plugins", "yt-dlp");

export const defaultInboxDir = (): string =>
  configured("SONAR_INBOX_DIR") ?? join(dataRoot(), "inbox");

export const pythonProjectDir = (): string => fileURLToPath(new URL("../python", import.meta.url));

export const venvDir = (): string => join(pluginDataFolder(), "venv");

export const uvCacheDir = (): string => join(pluginDataFolder(), "uv-cache");

export const pythonInstallDir = (): string => join(pluginDataFolder(), "python");

export const uvBinary = (): string => configured("SONAR_YTDLP_UV") ?? "uv";

const PASS_THROUGH_VARIABLES = [
  "PATH",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
] as const;

export const childEnvironment = (): NodeJS.ProcessEnv => {
  const environment: NodeJS.ProcessEnv = {
    HOME: process.env["HOME"] ?? homedir(),
    LANG: process.env["LANG"] ?? "C.UTF-8",
    UV_PROJECT_ENVIRONMENT: venvDir(),
    UV_CACHE_DIR: uvCacheDir(),
    UV_PYTHON_INSTALL_DIR: pythonInstallDir(),
    UV_PYTHON_DOWNLOADS: "automatic",
  };
  for (const name of PASS_THROUGH_VARIABLES) {
    const value = process.env[name];
    if (value !== undefined && value.length > 0) environment[name] = value;
  }
  return environment;
};

export const jobsRoot = (): string => join(pluginDataFolder(), "jobs");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const decodeConfig = (raw: unknown): YtdlpConfig | null => {
  if (!isRecord(raw)) return null;
  const inner = raw["config"];
  if (!isRecord(inner)) return null;
  const decoded = Schema.decodeUnknownOption(Config)(inner);
  return decoded._tag === "Some" ? decoded.value : null;
};

export const readConfig = (context: PluginContext): Effect.Effect<YtdlpConfig, ConfigError> =>
  Effect.gen(function* () {
    const stored = yield* Effect.tryPromise({
      try: () => context.storage.read(),
      catch: (error) =>
        new ConfigError({ message: `Cannot read the plugin state: ${String(error)}` }),
    });
    return decodeConfig(stored) ?? DEFAULT_CONFIG;
  });

export const writeConfig = (
  context: PluginContext,
  config: YtdlpConfig,
): Effect.Effect<YtdlpConfig, ConfigError> =>
  Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () => context.storage.write({ config }),
      catch: (error) =>
        new ConfigError({ message: `Cannot write the plugin state: ${String(error)}` }),
    });
    return config;
  });

export const mergeConfig = (current: YtdlpConfig, patch: ConfigPatch): YtdlpConfig => {
  const merged: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) merged[key] = value;
  }
  try {
    return Schema.decodeUnknownSync(Config)(merged);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError({ message: "Invalid configuration: " + detail });
  }
};
