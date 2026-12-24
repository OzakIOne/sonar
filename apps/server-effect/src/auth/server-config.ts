import { API_TOKEN_SCOPES, type ApiTokenScope } from "@sonar/contract/domain";
import { Config, ConfigProvider, Context, Effect, Layer, Option, Result, Schema } from "effect";
import { IpInterface, IpNetwork } from "effect/net";
import { delimiter, join } from "node:path";

export class ServerConfigError extends Schema.TaggedError<
  ServerConfigError,
  { readonly brand: unique symbol }
>()("ServerConfigError", {
  message: Schema.String,
}) {}

export interface PinnedPaths {
  readonly inboxDir: boolean;
  readonly libraryDir: boolean;
  readonly folders: boolean;
}

export interface PinnedIntegrations {
  readonly lidarrProfiles: boolean;
  readonly search: boolean;
  readonly listenbrainz: boolean;
  readonly lyrics: boolean;
}

export interface ServerConfigShape {
  readonly secret: string;
  readonly sessionTtlMs: number;
  readonly sessionCookie: string;
  readonly csrfCookie: string;
  readonly csrfHeader: string;
  readonly secureCookies: boolean;
  readonly libraryDir: string;
  readonly inboxDir: string;
  readonly libraryFolders: ReadonlyArray<string>;
  readonly pinnedPaths: PinnedPaths;
  readonly pinnedIntegrations: PinnedIntegrations;
  readonly databasePath: string;
  readonly acquisitionManifestPath: string;
  readonly apiToken: string;
  readonly apiTokenScope: ApiTokenScope;
  readonly trustedProxies: ReadonlyArray<IpNetwork.IpNetwork>;
  readonly allowedOrigins: ReadonlyArray<string>;
  readonly publicOrigin: string | undefined;
  readonly maxBodyBytes: number;
  readonly lidarrUrl: string;
  readonly lidarrApiKey: string;
  readonly lidarrRootFolder: string;
  readonly lidarrQualityProfileId: number;
  readonly lidarrMetadataProfileId: number;
  readonly searchProviders: ReadonlyArray<string>;
  readonly deezerApiUrl: string;
  readonly discogsApiUrl: string;
  readonly discogsToken: string | undefined;
  readonly musicbrainzApiUrl: string;
  readonly musicbrainzContact: string;
  readonly musicbrainzIntervalMs: number;
  readonly lastfmApiKey: string | undefined;
  readonly lastfmSharedSecret: string | undefined;
  readonly scrobbleOffline: boolean;
  readonly lyricsOffline: boolean;
  readonly listenbrainzApiUrl: string;
  readonly listenbrainzLabsUrl: string;
  readonly recommendationsOffline: boolean;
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
  readonly debug: boolean;
  readonly ffmpegPath: string;
  readonly ffprobePath: string;
  readonly contractPath: string | undefined;
  readonly version: string;
  readonly commit: string;
  readonly builtAt: string;
  readonly prototypesEnabled: boolean;
}

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigShape>()(
  "sonar/ServerConfig",
) {}

/** `User-Agent` of every call to a MetaBrainz service, which asks for a contact. */
export const outboundUserAgent = (
  config: Pick<ServerConfigShape, "version" | "musicbrainzContact">,
): string =>
  config.musicbrainzContact.length > 0
    ? `Sonar/${config.version} ( ${config.musicbrainzContact} )`
    : `Sonar/${config.version}`;

const DEFAULT_SECRETS = new Set(["dev-secret-change-me", "change-me", "test-secret"]);
const PLACEHOLDER_SECRET_PATTERN = /^(?:change[-_]?me|dev[-_]?secret|test[-_]?secret)/i;

const isPlaceholderSecret = (value: string): boolean =>
  DEFAULT_SECRETS.has(value) || PLACEHOLDER_SECRET_PATTERN.test(value);
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const DEFAULT_BUILT_AT = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

const parseTrustedProxy = (entry: string) =>
  Result.flatMap(IpInterface.fromString(entry), (parsed) =>
    IpNetwork.make(parsed.address, parsed.prefixLength),
  );

const optionalString = (name: string) =>
  Config.String(name).pipe(Config.option, Effect.map(Option.getOrUndefined));

const optionalPath = (name: string) =>
  Config.String(name).pipe(
    Config.option,
    Effect.map(Option.filter((value) => value.trim().length > 0)),
    Effect.map(Option.getOrUndefined),
  );

const parsePublicOrigin = (raw: string): Option.Option<string> => {
  if (/[\t\r\n?#@]/.test(raw) || !URL.canParse(raw)) return Option.none();
  const url = new URL(raw);
  const isBareOrigin =
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.username === "" &&
    url.password === "" &&
    url.pathname === "/" &&
    url.search === "" &&
    url.hash === "";
  return isBareOrigin ? Option.some(url.origin) : Option.none();
};

const parseLibraryFolders = (raw: string): ReadonlyArray<string> =>
  raw
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

const parseSearchProviders = (raw: string): ReadonlyArray<string> =>
  raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

const parseApiTokenScope = (raw: string): ApiTokenScope | undefined => {
  const value = raw.trim();
  const candidate = value.length === 0 ? "full" : value;
  return API_TOKEN_SCOPES.find((scope) => scope === candidate);
};

const loadFromProvider = (overrides?: Partial<ServerConfigShape>) =>
  Effect.gen(function* () {
    const nodeEnv = yield* Config.String("NODE_ENV").pipe(Config.withDefault("development"));
    const secret = yield* Config.String("SONAR_SECRET").pipe(
      Config.withDefault("dev-secret-change-me"),
    );
    const configuredLibraryDir = yield* optionalPath("SONAR_LIBRARY_DIR");
    const configuredInboxDir = yield* optionalPath("SONAR_INBOX_DIR");
    const configuredFolders = yield* optionalPath("SONAR_LIBRARY_FOLDERS");
    const databasePath = yield* Config.String("SONAR_DB_PATH").pipe(
      Config.withDefault("./data/sonar.db"),
    );
    const dataDir = yield* Config.String("SONAR_DATA_DIR").pipe(Config.withDefault("./data"));
    const pluginsDir = yield* Config.String("SONAR_PLUGINS_DIR").pipe(
      Config.withDefault("./plugins"),
    );
    const otlpEndpoint = yield* Config.String("SONAR_OTLP_ENDPOINT").pipe(Config.withDefault(""));
    const logFormat = yield* Config.String("SONAR_LOG_FORMAT").pipe(Config.withDefault("pretty"));
    const debug = yield* Config.Boolean("SONAR_DEBUG").pipe(Config.withDefault(false));
    const transcodeCacheBytes = yield* Config.Int("SONAR_TRANSCODE_CACHE_BYTES").pipe(
      Config.withDefault(2 * 1024 * 1024 * 1024),
    );
    const port = yield* Config.Int("SONAR_PORT").pipe(Config.withDefault(8080));
    const host = yield* Config.String("SONAR_HOST").pipe(Config.withDefault("127.0.0.1"));
    const scrobbleOffline = yield* Config.String("SONAR_SCROBBLE_OFFLINE").pipe(
      Config.withDefault(""),
    );
    const configuredLyricsOffline = yield* optionalPath("SONAR_LYRICS_OFFLINE");
    const lyricsOffline = configuredLyricsOffline ?? "";
    const configuredRecommendationsOffline = yield* optionalPath("SONAR_RECOMMENDATIONS_OFFLINE");
    const recommendationsOffline = configuredRecommendationsOffline ?? "";
    const configuredLidarrQualityProfile = yield* optionalPath("SONAR_LIDARR_QUALITY_PROFILE_ID");
    const configuredLidarrMetadataProfile = yield* optionalPath("SONAR_LIDARR_METADATA_PROFILE_ID");
    const configuredSearchProviders = yield* optionalString("SONAR_SEARCH_PROVIDERS");
    const configuredMusicbrainzContact = yield* optionalPath("SONAR_MUSICBRAINZ_CONTACT");
    const configuredListenbrainzUrl = yield* optionalPath("SONAR_LISTENBRAINZ_URL");
    const configuredListenbrainzLabsUrl = yield* optionalPath("SONAR_LISTENBRAINZ_LABS_URL");
    const effectiveSecret = overrides?.secret ?? secret;
    if (
      nodeEnv === "production" &&
      (isPlaceholderSecret(effectiveSecret) || effectiveSecret.length < 32)
    ) {
      return yield* Effect.fail(
        new ServerConfigError({
          message: "SONAR_SECRET must be set to at least 32 characters in production",
        }),
      );
    }
    const apiToken =
      overrides?.apiToken ?? (yield* Config.String("SONAR_API_TOKEN").pipe(Config.withDefault("")));
    if (apiToken.length > 0 && apiToken.length < 24) {
      return yield* Effect.fail(
        new ServerConfigError({
          message: "SONAR_API_TOKEN must be at least 24 characters when set",
        }),
      );
    }
    const rawApiTokenScope = yield* Config.String("SONAR_API_TOKEN_SCOPE").pipe(
      Config.withDefault("full"),
    );
    const parsedApiTokenScope = parseApiTokenScope(rawApiTokenScope);
    if (parsedApiTokenScope === undefined) {
      return yield* Effect.fail(
        new ServerConfigError({
          message: "SONAR_API_TOKEN_SCOPE must be read, write or full",
        }),
      );
    }
    const trustedProxyEntries = (yield* Config.String("SONAR_TRUSTED_PROXIES").pipe(
      Config.withDefault(""),
    ))
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    const trustedProxies = Result.all(trustedProxyEntries.map(parseTrustedProxy));
    if (Result.isFailure(trustedProxies)) {
      return yield* Effect.fail(
        new ServerConfigError({
          message:
            "SONAR_TRUSTED_PROXIES must list IP addresses or CIDR ranges separated by commas",
        }),
      );
    }
    const publicUrl = (yield* Config.String("SONAR_PUBLIC_URL").pipe(
      Config.withDefault(""),
    )).trim();
    const publicOrigin = parsePublicOrigin(publicUrl);
    if (publicUrl.length > 0 && Option.isNone(publicOrigin)) {
      return yield* Effect.fail(
        new ServerConfigError({
          message:
            "SONAR_PUBLIC_URL must be an http(s) origin such as https://sonar.example.ts.net, without path, query or credentials",
        }),
      );
    }
    const rawAllowedOrigins = yield* Config.String("SONAR_ALLOWED_ORIGINS").pipe(
      Config.withDefault(""),
    );
    const parsedAllowedOrigins: Array<string> = [];
    for (const entry of rawAllowedOrigins
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0)) {
      const origin = parsePublicOrigin(entry);
      if (Option.isNone(origin)) {
        return yield* Effect.fail(
          new ServerConfigError({
            message: `SONAR_ALLOWED_ORIGINS contains invalid origin: ${entry}`,
          }),
        );
      }
      parsedAllowedOrigins.push(origin.value);
    }
    const allowedOrigins = overrides?.allowedOrigins ?? parsedAllowedOrigins;
    const maxBodyBytes = yield* Config.Int("SONAR_MAX_BODY_BYTES").pipe(
      Config.withDefault(DEFAULT_MAX_BODY_BYTES),
    );
    if (maxBodyBytes < 1) {
      return yield* Effect.fail(
        new ServerConfigError({ message: "SONAR_MAX_BODY_BYTES must be a positive integer" }),
      );
    }
    const lidarrUrl =
      overrides?.lidarrUrl ??
      (yield* Config.String("SONAR_LIDARR_URL").pipe(Config.withDefault("")));
    const lidarrApiKey =
      overrides?.lidarrApiKey ??
      (yield* Config.String("SONAR_LIDARR_API_KEY").pipe(Config.withDefault("")));
    if (lidarrUrl.length > 0 !== lidarrApiKey.length > 0) {
      return yield* Effect.fail(
        new ServerConfigError({
          message: "SONAR_LIDARR_URL and SONAR_LIDARR_API_KEY must be set together",
        }),
      );
    }
    const ffmpegPath = yield* Config.String("SONAR_FFMPEG").pipe(Config.withDefault("ffmpeg"));
    const ffprobePath = yield* Config.String("SONAR_FFPROBE").pipe(Config.withDefault("ffprobe"));
    const contractPath = yield* optionalString("SONAR_CONTRACT_PATH");
    const version = yield* Config.String("SONAR_VERSION").pipe(Config.withDefault("1.0.0"));
    const commit = yield* Config.String("SONAR_COMMIT").pipe(Config.withDefault("dev"));
    const builtAt = yield* Config.String("SONAR_BUILT_AT").pipe(
      Config.withDefault(DEFAULT_BUILT_AT),
    );
    const prototypesFlag = yield* Config.String("SONAR_PROTOTYPES").pipe(Config.withDefault(""));

    return {
      sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
      sessionCookie: "sonar_session",
      csrfCookie: "sonar_csrf",
      csrfHeader: "x-sonar-csrf",
      secureCookies: nodeEnv === "production",
      libraryDir: configuredLibraryDir ?? join(dataDir, "library"),
      inboxDir: configuredInboxDir ?? join(dataDir, "inbox"),
      libraryFolders: parseLibraryFolders(configuredFolders ?? ""),
      pinnedPaths: {
        inboxDir: configuredInboxDir !== undefined,
        libraryDir: configuredLibraryDir !== undefined,
        folders: configuredFolders !== undefined,
      },
      pinnedIntegrations: {
        lidarrProfiles:
          configuredLidarrQualityProfile !== undefined ||
          configuredLidarrMetadataProfile !== undefined ||
          overrides?.lidarrQualityProfileId !== undefined ||
          overrides?.lidarrMetadataProfileId !== undefined,
        search:
          configuredSearchProviders !== undefined ||
          configuredMusicbrainzContact !== undefined ||
          overrides?.searchProviders !== undefined ||
          overrides?.musicbrainzContact !== undefined,
        listenbrainz:
          configuredListenbrainzUrl !== undefined ||
          configuredListenbrainzLabsUrl !== undefined ||
          configuredRecommendationsOffline !== undefined ||
          overrides?.listenbrainzApiUrl !== undefined ||
          overrides?.listenbrainzLabsUrl !== undefined ||
          overrides?.recommendationsOffline !== undefined,
        lyrics: configuredLyricsOffline !== undefined || overrides?.lyricsOffline !== undefined,
      },
      databasePath,
      acquisitionManifestPath: yield* Config.String("SONAR_ACQUISITION_MANIFEST").pipe(
        Config.withDefault(""),
      ),
      lidarrRootFolder: yield* Config.String("SONAR_LIDARR_ROOT_FOLDER").pipe(
        Config.withDefault(""),
      ),
      lidarrQualityProfileId: yield* Config.Int("SONAR_LIDARR_QUALITY_PROFILE_ID").pipe(
        Config.withDefault(0),
      ),
      lidarrMetadataProfileId: yield* Config.Int("SONAR_LIDARR_METADATA_PROFILE_ID").pipe(
        Config.withDefault(0),
      ),
      searchProviders: parseSearchProviders(
        yield* Config.String("SONAR_SEARCH_PROVIDERS").pipe(
          Config.withDefault("deezer,musicbrainz"),
        ),
      ),
      deezerApiUrl: (yield* Config.String("SONAR_DEEZER_API_URL").pipe(
        Config.withDefault("https://api.deezer.com"),
      )).replace(/\/+$/, ""),
      discogsApiUrl: (yield* Config.String("SONAR_DISCOGS_API_URL").pipe(
        Config.withDefault("https://api.discogs.com"),
      )).replace(/\/+$/, ""),
      discogsToken: yield* optionalString("SONAR_DISCOGS_TOKEN"),
      musicbrainzApiUrl: (yield* Config.String("SONAR_MUSICBRAINZ_API_URL").pipe(
        Config.withDefault("https://musicbrainz.org/ws/2"),
      )).replace(/\/+$/, ""),
      musicbrainzContact: yield* Config.String("SONAR_MUSICBRAINZ_CONTACT").pipe(
        Config.withDefault(""),
      ),
      musicbrainzIntervalMs: 1000,
      lastfmApiKey:
        (yield* optionalString("SONAR_LASTFM_API_KEY")) ??
        (yield* optionalString("LASTFM_API_KEY")),
      lastfmSharedSecret:
        (yield* optionalString("SONAR_LASTFM_SHARED_SECRET")) ??
        (yield* optionalString("LASTFM_SHARED_SECRET")),
      scrobbleOffline: scrobbleOffline === "1",
      lyricsOffline: lyricsOffline === "1",
      listenbrainzApiUrl: (configuredListenbrainzUrl ?? "https://api.listenbrainz.org").replace(
        /\/+$/,
        "",
      ),
      listenbrainzLabsUrl: (
        configuredListenbrainzLabsUrl ?? "https://labs.api.listenbrainz.org"
      ).replace(/\/+$/, ""),
      recommendationsOffline: recommendationsOffline === "1",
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
      transcodeCacheBytes,
      port,
      host,
      dataDir,
      pluginsDir,
      otlpEndpoint,
      debug,
      ffmpegPath,
      ffprobePath,
      contractPath,
      version,
      commit,
      builtAt,
      prototypesEnabled: prototypesFlag === "1",
      trustedProxies: trustedProxies.success,
      allowedOrigins,
      publicOrigin: Option.getOrUndefined(publicOrigin),
      maxBodyBytes,
      ...overrides,
      secret: effectiveSecret,
      apiToken,
      apiTokenScope: overrides?.apiTokenScope ?? parsedApiTokenScope,
      lidarrUrl: lidarrUrl.replace(/\/+$/, ""),
      lidarrApiKey,
      logFormat: (overrides?.logFormat ?? logFormat) === "json" ? "json" : "pretty",
    } satisfies ServerConfigShape;
  });

export const loadServerConfig = (
  overrides?: Partial<ServerConfigShape>,
): Effect.Effect<ServerConfigShape, import("effect/Config").ConfigError | ServerConfigError> => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  const explicitProviders = env["SONAR_SEARCH_PROVIDERS"];
  const searchOverride =
    explicitProviders === undefined
      ? {}
      : { searchProviders: parseSearchProviders(explicitProviders) };
  return Effect.provideService(
    loadFromProvider({ ...searchOverride, ...overrides }),
    ConfigProvider.ConfigProvider,
    ConfigProvider.fromEnv({ env }),
  );
};

export const serverConfigLayer = (
  overrides?: Partial<ServerConfigShape>,
): Layer.Layer<ServerConfig, import("effect/Config").ConfigError | ServerConfigError> =>
  Layer.effect(ServerConfig, loadServerConfig(overrides));
