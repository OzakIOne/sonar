import { Context, Layer } from "effect";

export interface ServerConfigShape {
  readonly secret: string;
  readonly sessionTtlMs: number;
  readonly sessionCookie: string;
  readonly csrfCookie: string;
  readonly csrfHeader: string;
  readonly secureCookies: boolean;
  readonly libraryDir: string;
  readonly inboxDir: string;
  readonly databasePath: string;
  readonly acquisitionManifestPath: string;
  readonly lastfmApiKey: string | undefined;
  readonly lastfmSharedSecret: string | undefined;
  readonly scrobbleOffline: boolean;
  readonly listenbrainzApiUrl: string;
  readonly lastfmApiUrl: string;
  readonly ytmusicImportPath: string;
  readonly importDir: string;
  readonly cacheDir: string;
  readonly transcodeCacheBytes: number;
}

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigShape>()(
  "sonar/ServerConfig",
) {}

const DEFAULT_SECRETS = new Set(["dev-secret-change-me", "change-me", "test-secret"]);

const resolveSecret = (): string => {
  const secret = process.env.SONAR_SECRET ?? "dev-secret-change-me";
  const production = process.env.NODE_ENV === "production";
  if (production && (DEFAULT_SECRETS.has(secret) || secret.length < 32)) {
    throw new Error("SONAR_SECRET must be set to at least 32 characters in production");
  }
  return secret;
};

export const serverConfigLayer = (
  overrides?: Partial<ServerConfigShape>,
): Layer.Layer<ServerConfig> =>
  Layer.succeed(ServerConfig, {
    secret: resolveSecret(),
    sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
    sessionCookie: "sonar_session",
    csrfCookie: "sonar_csrf",
    csrfHeader: "x-sonar-csrf",
    secureCookies: process.env.NODE_ENV === "production",
    libraryDir: process.env.SONAR_LIBRARY_DIR ?? "./data/library",
    inboxDir: process.env.SONAR_INBOX_DIR ?? "./data/inbox",
    databasePath: process.env.SONAR_DB_PATH ?? "./data/sonar.db",
    acquisitionManifestPath: process.env.SONAR_ACQUISITION_MANIFEST ?? "",
    lastfmApiKey: process.env.SONAR_LASTFM_API_KEY ?? process.env.LASTFM_API_KEY,
    lastfmSharedSecret: process.env.SONAR_LASTFM_SHARED_SECRET ?? process.env.LASTFM_SHARED_SECRET,
    scrobbleOffline: process.env.SONAR_SCROBBLE_OFFLINE === "1",
    listenbrainzApiUrl: process.env.SONAR_LISTENBRAINZ_URL ?? "https://api.listenbrainz.org",
    lastfmApiUrl: process.env.SONAR_LASTFM_URL ?? "https://ws.audioscrobbler.com/2.0/",
    ytmusicImportPath: process.env.SONAR_YTMUSIC_IMPORT_PATH ?? "",
    importDir: process.env.SONAR_IMPORT_DIR ?? "./data/imports",
    cacheDir: process.env.SONAR_CACHE_DIR ?? "./data/cache",
    transcodeCacheBytes: Number(process.env.SONAR_TRANSCODE_CACHE_BYTES ?? 2 * 1024 * 1024 * 1024),
    ...overrides,
  });
