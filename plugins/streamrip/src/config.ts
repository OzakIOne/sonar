import { Schema } from "effect";
import { defaultConfig, StreamripConfig, type Source } from "./types.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mergeSection = <A extends object>(fallback: A, raw: unknown): A =>
  isRecord(raw) ? { ...fallback, ...raw } : fallback;

const credentialSkeletons = {
  qobuz: {
    useAuthToken: false,
    emailOrUserId: "",
    passwordOrToken: "",
    appId: "",
    secrets: [] as ReadonlyArray<string>,
  },
  tidal: {
    userId: "",
    countryCode: "US",
    accessToken: "",
    refreshToken: "",
    tokenExpiry: "0",
  },
  deezer: { arl: "", useDeezloader: false },
  soundcloud: { clientId: "", appVersion: "" },
};

const mergeCredentials = (skeleton: object, raw: unknown): unknown => {
  if (raw === undefined || raw === null) return undefined;
  return isRecord(raw) ? { ...skeleton, ...raw } : raw;
};

export const decodeConfig = (raw: unknown, downloadsFolder: string): StreamripConfig => {
  const defaults = defaultConfig(downloadsFolder);
  if (!isRecord(raw)) return defaults;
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
    return Schema.decodeUnknownSync(StreamripConfig)(merged);
  } catch {
    return defaults;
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
