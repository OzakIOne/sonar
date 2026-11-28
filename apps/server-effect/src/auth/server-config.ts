import { Config, ConfigProvider, Context, Effect, Layer, Option } from "effect";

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
  readonly port: number;
  readonly host: string;
  readonly dataDir: string;
  readonly pluginsDir: string;
  readonly otlpEndpoint: string;
  readonly logFormat: "json" | "pretty";
}

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigShape>()(
  "sonar/ServerConfig",
) {}

const DEFAULT_SECRETS = new Set(["dev-secret-change-me", "change-me", "test-secret"]);

const optionalString = (name: string) =>
  Config.String(name).pipe(Config.option, Effect.map(Option.getOrUndefined));

const loadFromProvider = (overrides?: Partial<ServerConfigShape>) =>
  Effect.gen(function* () {
    const nodeEnv = yield* Config.String("NODE_ENV").pipe(Config.withDefault("development"));
    const secret = yield* Config.String("SONAR_SECRET").pipe(
      Config.withDefault("dev-secret-change-me"),
    );
    const libraryDir = yield* Config.String("SONAR_LIBRARY_DIR").pipe(
      Config.withDefault("./data/library"),
    );
    const inboxDir = yield* Config.String("SONAR_INBOX_DIR").pipe(
      Config.withDefault("./data/inbox"),
    );
    const databasePath = yield* Config.String("SONAR_DB_PATH").pipe(
      Config.withDefault("./data/sonar.db"),
    );
    const dataDir = yield* Config.String("SONAR_DATA_DIR").pipe(Config.withDefault("./data"));
    const pluginsDir = yield* Config.String("SONAR_PLUGINS_DIR").pipe(
      Config.withDefault("./plugins"),
    );
    const otlpEndpoint = yield* Config.String("SONAR_OTLP_ENDPOINT").pipe(Config.withDefault(""));
    const logFormat = yield* Config.String("SONAR_LOG_FORMAT").pipe(Config.withDefault("pretty"));
    const transcodeCacheBytes = yield* Config.Int("SONAR_TRANSCODE_CACHE_BYTES").pipe(
      Config.withDefault(2 * 1024 * 1024 * 1024),
    );
    const port = yield* Config.Int("SONAR_PORT").pipe(Config.withDefault(8080));
    const host = yield* Config.String("SONAR_HOST").pipe(Config.withDefault("127.0.0.1"));
    const scrobbleOffline = yield* Config.String("SONAR_SCROBBLE_OFFLINE").pipe(
      Config.withDefault(""),
    );
    const effectiveSecret = overrides?.secret ?? secret;
    if (
      nodeEnv === "production" &&
      (DEFAULT_SECRETS.has(effectiveSecret) || effectiveSecret.length < 32)
    ) {
      return yield* Effect.fail(
        new Error("SONAR_SECRET must be set to at least 32 characters in production"),
      );
    }
    return {
      secret: effectiveSecret,
      sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
      sessionCookie: "sonar_session",
      csrfCookie: "sonar_csrf",
      csrfHeader: "x-sonar-csrf",
      secureCookies: nodeEnv === "production",
      libraryDir,
      inboxDir,
      databasePath,
      acquisitionManifestPath: yield* Config.String("SONAR_ACQUISITION_MANIFEST").pipe(
        Config.withDefault(""),
      ),
      lastfmApiKey:
        overrides?.lastfmApiKey ??
        (yield* optionalString("SONAR_LASTFM_API_KEY")) ??
        (yield* optionalString("LASTFM_API_KEY")),
      lastfmSharedSecret:
        overrides?.lastfmSharedSecret ??
        (yield* optionalString("SONAR_LASTFM_SHARED_SECRET")) ??
        (yield* optionalString("LASTFM_SHARED_SECRET")),
      scrobbleOffline: overrides?.scrobbleOffline ?? scrobbleOffline === "1",
      listenbrainzApiUrl: yield* Config.String("SONAR_LISTENBRAINZ_URL").pipe(
        Config.withDefault("https://api.listenbrainz.org"),
      ),
      lastfmApiUrl: yield* Config.String("SONAR_LASTFM_URL").pipe(
        Config.withDefault("https://ws.audioscrobbler.com/2.0/"),
      ),
      ytmusicImportPath: yield* Config.String("SONAR_YTMUSIC_IMPORT_PATH").pipe(
        Config.withDefault(""),
      ),
      importDir: yield* Config.String("SONAR_IMPORT_DIR").pipe(
        Config.withDefault("./data/imports"),
      ),
      cacheDir: yield* Config.String("SONAR_CACHE_DIR").pipe(Config.withDefault("./data/cache")),
      transcodeCacheBytes: overrides?.transcodeCacheBytes ?? transcodeCacheBytes,
      port: overrides?.port ?? port,
      host: overrides?.host ?? host,
      dataDir: overrides?.dataDir ?? dataDir,
      pluginsDir: overrides?.pluginsDir ?? pluginsDir,
      otlpEndpoint: overrides?.otlpEndpoint ?? otlpEndpoint,
      logFormat: (overrides?.logFormat ?? logFormat) === "json" ? "json" : "pretty",
      ...overrides,
    } satisfies ServerConfigShape;
  });

export const loadServerConfig = (
  overrides?: Partial<ServerConfigShape>,
): Effect.Effect<ServerConfigShape, import("effect/Config").ConfigError | Error> => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  return Effect.provideService(
    loadFromProvider(overrides),
    ConfigProvider.ConfigProvider,
    ConfigProvider.fromEnv({ env }),
  );
};

export const serverConfigLayer = (
  overrides?: Partial<ServerConfigShape>,
): Layer.Layer<ServerConfig, import("effect/Config").ConfigError | Error> =>
  Layer.effect(ServerConfig, loadServerConfig(overrides));
