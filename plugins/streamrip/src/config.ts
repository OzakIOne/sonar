import { Schema } from "effect";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  defaultConfig,
  defaultDeezerCredentials,
  defaultQobuzCredentials,
  defaultSoundcloudCredentials,
  defaultTidalCredentials,
  maxQuality,
  StreamripConfig,
  type Source,
} from "./types.ts";

export { maxQuality };

const configured = (name: string): string | undefined => {
  const value = process.env[name];
  return value === undefined || value.length === 0 ? undefined : value;
};

const dataRoot = (): string => {
  const sonarDataDir = configured("SONAR_DATA_DIR");
  if (sonarDataDir !== undefined) return sonarDataDir;
  const shared = configured("XDG_DATA_HOME") ?? join(homedir(), ".local", "share");
  return join(shared, "sonar");
};

const pluginDataFolder = (): string => join(dataRoot(), "plugins", "streamrip");

export const defaultDbPath = (): string => join(pluginDataFolder(), "downloads.db");

export const defaultDownloadsFolder = (): string => join(pluginDataFolder(), "downloads");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const objectSections: ReadonlyArray<string> = [
  "conversion",
  "artwork",
  "metadata",
  "filters",
  "filepaths",
  "database",
  "lastfm",
  "qobuz",
  "tidal",
  "deezer",
  "soundcloud",
];

const mistypedSections = (raw: Record<string, unknown>): ReadonlyArray<string> =>
  objectSections
    .filter((name) => raw[name] !== undefined && !isRecord(raw[name]))
    .map((name) => `config.${name} must be an object`);

const mergeSection = <A extends object>(fallback: A, raw: unknown): A =>
  isRecord(raw) ? { ...fallback, ...raw } : fallback;

const credentialSkeletons = {
  qobuz: defaultQobuzCredentials,
  tidal: defaultTidalCredentials,
  deezer: defaultDeezerCredentials,
  soundcloud: defaultSoundcloudCredentials,
};

export type ConfigDecodeResult =
  | { readonly ok: true; readonly config: StreamripConfig }
  | { readonly ok: false; readonly message: string };

const summarize = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error))
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");

export const decodeConfigResult = (raw: unknown, downloadsFolder: string): ConfigDecodeResult => {
  if (!isRecord(raw)) {
    return { ok: false, message: "the file has no `config` object" };
  }
  const mistyped = mistypedSections(raw);
  if (mistyped.length > 0) {
    return { ok: false, message: mistyped.join("; ") };
  }
  const defaults = defaultConfig(downloadsFolder);
  const merged = {
    ...defaults,
    ...raw,
    defaultQuality: raw["defaultQuality"] ?? defaults.defaultQuality,
    conversion: mergeSection(defaults.conversion, raw["conversion"]),
    artwork: mergeSection(defaults.artwork, raw["artwork"]),
    metadata: mergeSection(defaults.metadata, raw["metadata"]),
    filters: mergeSection(defaults.filters, raw["filters"]),
    filepaths: mergeSection(defaults.filepaths, raw["filepaths"]),
    database: mergeSection(defaults.database, raw["database"]),
    lastfm: mergeSection(defaults.lastfm, raw["lastfm"]),
    qobuz: mergeSection(credentialSkeletons.qobuz, raw["qobuz"]),
    tidal: mergeSection(credentialSkeletons.tidal, raw["tidal"]),
    deezer: mergeSection(credentialSkeletons.deezer, raw["deezer"]),
    soundcloud: mergeSection(credentialSkeletons.soundcloud, raw["soundcloud"]),
  };
  try {
    return { ok: true, config: Schema.decodeUnknownSync(StreamripConfig)(merged) };
  } catch (error) {
    return { ok: false, message: summarize(error) };
  }
};

export const effectiveQuality = (
  config: StreamripConfig,
  source: Source,
  override?: number,
): number => {
  if (typeof override === "number") return override;
  const credentials = config[source];
  if (credentials?.quality !== undefined) return credentials.quality;
  return config.defaultQuality;
};
