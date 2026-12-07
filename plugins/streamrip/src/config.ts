import { Schema } from "effect";
import {
  defaultConfig,
  defaultDeezerCredentials,
  defaultQobuzCredentials,
  defaultSoundcloudCredentials,
  defaultTidalCredentials,
  StreamripConfig,
  type Source,
} from "./types.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mergeSection = <A extends object>(fallback: A, raw: unknown): A =>
  isRecord(raw) ? { ...fallback, ...raw } : fallback;

const credentialSkeletons = {
  qobuz: defaultQobuzCredentials,
  tidal: defaultTidalCredentials,
  deezer: defaultDeezerCredentials,
  soundcloud: defaultSoundcloudCredentials,
};

const mergeCredentials = (skeleton: object, raw: unknown): unknown => {
  if (raw === undefined || raw === null) return { ...skeleton };
  return isRecord(raw) ? { ...skeleton, ...raw } : raw;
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
  const defaults = defaultConfig(downloadsFolder);
  const merged = {
    ...defaults,
    ...raw,
    conversion: mergeSection(defaults.conversion, raw["conversion"]),
    artwork: mergeSection(defaults.artwork, raw["artwork"]),
    metadata: mergeSection(defaults.metadata, raw["metadata"]),
    filters: mergeSection(defaults.filters, raw["filters"]),
    filepaths: mergeSection(defaults.filepaths, raw["filepaths"]),
    database: mergeSection(defaults.database, raw["database"]),
    lastfm: mergeSection(defaults.lastfm, raw["lastfm"]),
    qobuz: mergeCredentials(credentialSkeletons.qobuz, raw["qobuz"]),
    tidal: mergeCredentials(credentialSkeletons.tidal, raw["tidal"]),
    deezer: mergeCredentials(credentialSkeletons.deezer, raw["deezer"]),
    soundcloud: mergeCredentials(credentialSkeletons.soundcloud, raw["soundcloud"]),
  };
  try {
    return { ok: true, config: Schema.decodeUnknownSync(StreamripConfig)(merged) };
  } catch (error) {
    return { ok: false, message: summarize(error) };
  }
};

export const decodeConfig = (raw: unknown, downloadsFolder: string): StreamripConfig => {
  const result = decodeConfigResult(raw, downloadsFolder);
  return result.ok ? result.config : defaultConfig(downloadsFolder);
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
