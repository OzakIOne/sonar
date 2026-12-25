import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Schema } from "effect";
import type { PluginContext } from "../../../packages/contract/src/plugin.ts";

export const AUDIO_FORMATS = ["best", "flac", "m4a", "mp3", "opus", "ogg", "wav"] as const;
export const MEDIA_MODES = ["audio", "video", "both"] as const;
export const VIDEO_FORMATS = ["mp4", "webm", "mkv"] as const;
export const MAX_URL_LENGTH = 2048;
export const MAX_QUERY_LENGTH = 256;

export const Config = Schema.Struct({
  audioFormat: Schema.Literals(AUDIO_FORMATS),
  mediaMode: Schema.Literals(MEDIA_MODES),
  videoFormat: Schema.Literals(VIDEO_FORMATS),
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
  mediaMode: Schema.optionalKey(Schema.Literals(MEDIA_MODES)),
  videoFormat: Schema.optionalKey(Schema.Literals(VIDEO_FORMATS)),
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
  mediaMode: "audio",
  videoFormat: "mp4",
  playlist: false,
  embedMetadata: true,
  embedThumbnail: true,
  concurrency: 1,
  cookieFile: null,
  proxy: null,
  retries: 3,
};

export class ConfigError extends Schema.TaggedError<
  ConfigError,
  { readonly brand: unique symbol }
>()("yt-dlp/ConfigError", {
  message: Schema.String,
}) {}

const configured = (name: string): string | undefined => {
  const value = process.env[name];
  return value === undefined || value.length === 0 ? undefined : value;
};

export const dataRoot = (): string => resolve(configured("SONAR_DATA_DIR") ?? "./data");

export const pluginDataFolder = (): string => join(dataRoot(), "plugins", "yt-dlp");

export const pythonProjectDir = (): string => fileURLToPath(new URL("../python", import.meta.url));

export const venvDir = (): string => join(pluginDataFolder(), "venv");

export const uvCacheDir = (): string => join(pluginDataFolder(), "uv-cache");

export const pythonInstallDir = (): string => join(pluginDataFolder(), "python");

export const jobsRoot = (): string => join(pluginDataFolder(), "jobs");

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

const StoredConfig = Schema.Struct({
  audioFormat: Schema.Literals(AUDIO_FORMATS),
  mediaMode: Schema.optionalKey(Schema.Literals(MEDIA_MODES)),
  videoFormat: Schema.optionalKey(Schema.Literals(VIDEO_FORMATS)),
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  concurrency: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
  cookieFile: Schema.NullOr(Schema.String),
  proxy: Schema.NullOr(Schema.String),
  retries: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
});

const StoredState = Schema.Struct({ config: StoredConfig });

export const decodeConfig = (raw: unknown): YtdlpConfig | null => {
  const decoded = Schema.decodeUnknownOption(StoredState)(raw);
  if (decoded._tag !== "Some") return null;
  const stored = decoded.value.config;
  return {
    ...stored,
    mediaMode: stored.mediaMode ?? DEFAULT_CONFIG.mediaMode,
    videoFormat: stored.videoFormat ?? DEFAULT_CONFIG.videoFormat,
  };
};

export const readConfig = Effect.fn("yt-dlp.readConfig")(function* (context: PluginContext) {
  const stored = yield* Effect.tryPromise({
    try: () => context.storage.read(),
    catch: (error) =>
      new ConfigError({ message: "Cannot read the plugin state: " + String(error) }),
  });
  return decodeConfig(stored) ?? DEFAULT_CONFIG;
});

export const writeConfig = Effect.fn("yt-dlp.writeConfig")(function* (
  context: PluginContext,
  config: YtdlpConfig,
) {
  yield* Effect.tryPromise({
    try: () => context.storage.write({ config }),
    catch: (error) =>
      new ConfigError({ message: "Cannot write the plugin state: " + String(error) }),
  });
  return config;
});

export const mergeConfig = (current: YtdlpConfig, patch: ConfigPatch): YtdlpConfig => {
  const merged: Record<string, YtdlpConfig[keyof YtdlpConfig]> = { ...current };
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
