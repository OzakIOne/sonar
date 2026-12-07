import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Effect, Layer, Option, Schema } from "effect";
import type {
  PluginActionHandler,
  PluginContext,
  PluginModule,
} from "../../packages/contract/src/plugin.ts";
import { ClientRegistry, makeClient } from "./src/clients.ts";
import { decodeConfig, decodeConfigResult } from "./src/config.ts";
import { DownloadDb } from "./src/database.ts";
import { HttpClient } from "./src/http-client.ts";
import { lastfmToDownloadIds } from "./src/lastfm.ts";
import { ripMedia, resolveMedia } from "./src/media.ts";
import { cleanFilepath } from "./src/filepath-utils.ts";
import {
  extractDeezerDynamicInfo,
  extractQobuzInterpreterId,
  isAppleMusicUrl,
  isLastfmUrl,
  isSpotifyUrl,
  isYoutubeUrl,
  parseUrl,
  type ParsedUrl,
} from "./src/parse-url.ts";
import { runWithServices } from "./src/runtime.ts";
import {
  Codec,
  defaultConfig,
  defaultSearchLimit,
  MediaType,
  Source,
  StreamripConfig,
} from "./src/types.ts";
import type { SearchResultItem } from "./src/types.ts";

const DownloadInput = Schema.Struct({
  url: Schema.optional(Schema.String),
  urls: Schema.optional(Schema.Array(Schema.String)),
  quality: Schema.optional(Schema.Int),
  codec: Schema.optional(Codec),
  source: Schema.optional(Source),
  fallbackSource: Schema.optional(Source),
});

const FileInput = Schema.Struct({
  path: Schema.optional(Schema.String),
  urls: Schema.optional(Schema.Array(Schema.String)),
});

const FileEntry = Schema.Struct({
  source: Source,
  mediaType: MediaType,
  id: Schema.String,
});

const SearchInput = Schema.Struct({
  source: Source,
  mediaType: MediaType,
  query: Schema.String,
  limit: Schema.optional(Schema.Int),
});

const ResolveInput = Schema.Struct({ url: Schema.String });

const LastfmInput = Schema.Struct({
  url: Schema.String,
  source: Schema.optional(Source),
  fallbackSource: Schema.optional(Source),
});

const DatabaseInput = Schema.Struct({
  op: Schema.Literals(["list", "clear-downloads", "clear-failed", "remove-failed"]),
  id: Schema.optional(Schema.String),
});

const CredentialsInput = Schema.Struct({
  qobuz: Schema.optional(
    Schema.Struct({
      emailOrUserId: Schema.String,
      passwordOrToken: Schema.String,
      appId: Schema.optional(Schema.String),
      secrets: Schema.optional(Schema.Array(Schema.String)),
      useAuthToken: Schema.optional(Schema.Boolean),
      quality: Schema.optional(Schema.Int),
      downloadBooklets: Schema.optional(Schema.Boolean),
    }),
  ),
  tidal: Schema.optional(
    Schema.Struct({
      userId: Schema.String,
      countryCode: Schema.String,
      accessToken: Schema.String,
      refreshToken: Schema.String,
      tokenExpiry: Schema.String,
      quality: Schema.optional(Schema.Int),
      downloadVideos: Schema.optional(Schema.Boolean),
    }),
  ),
  deezer: Schema.optional(
    Schema.Struct({
      arl: Schema.String,
      useDeezloader: Schema.optional(Schema.Boolean),
      quality: Schema.optional(Schema.Int),
    }),
  ),
  soundcloud: Schema.optional(
    Schema.Struct({
      clientId: Schema.String,
      appVersion: Schema.String,
      quality: Schema.optional(Schema.Int),
    }),
  ),
});

const ConfigInput = Schema.Struct({
  credentials: Schema.optional(CredentialsInput),
  quality: Schema.optional(Schema.Int),
  downloadsFolder: Schema.optional(Schema.String),
  patch: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});

const LoginInput = Schema.Struct({
  source: Source,
  credentials: Schema.optional(CredentialsInput),
});

type LastfmResolution = {
  readonly name: string;
  readonly tracks: ReadonlyArray<{ readonly id: string; readonly source: Source }>;
  readonly missing: number;
};

type DownloadOutcome = {
  readonly url: string;
  readonly status: string;
  readonly files: ReadonlyArray<string>;
  readonly error: string | null;
  readonly source?: Source;
  readonly mediaType?: MediaType;
  readonly id?: string;
};

const parse = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  input: unknown,
): S["Type"] | null => Option.getOrNull(Schema.decodeUnknownOption(schema)(input));

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const searchResultWithSource = (
  source: Source,
  items: ReadonlyArray<SearchResultItem>,
): ReadonlyArray<SearchResultItem> => items.map((item) => ({ ...item, source }));

const withCamelCaseMediaType = (value: unknown): unknown =>
  isRecord(value) && value["mediaType"] === undefined
    ? { ...value, mediaType: value["media_type"] }
    : value;

export const parseFileEntries = (
  content: string,
): ReadonlyArray<(typeof FileEntry)["Type"]> | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  const normalized = Array.isArray(parsed) ? parsed.map(withCamelCaseMediaType) : parsed;
  const entries = parse(Schema.Array(FileEntry), normalized);
  return entries === null || entries.length === 0 ? null : entries;
};

const urlLines = (content: string): ReadonlyArray<string> =>
  content
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("#"))
    .flatMap((line) => line.split(/\s+/))
    .filter((token) => token.length > 0);

const defaultDownloadsFolder = (): string => join(process.cwd(), "data", "downloads");

const defaultDbPath = (): string =>
  join(process.cwd(), "data", "plugins", "streamrip", "downloads.db");

class ConfigLoadError extends Schema.TaggedError<ConfigLoadError>()("streamrip/ConfigLoadError", {
  message: Schema.String,
}) {}

const readConfig = async (context: PluginContext): Promise<StreamripConfig> => {
  const raw = await context.storage.read();
  const stored = isRecord(raw) ? raw["config"] : undefined;
  if (stored === undefined) return defaultConfig(defaultDownloadsFolder());
  const decoded = decodeConfigResult(stored, defaultDownloadsFolder());
  if (!decoded.ok) {
    throw new ConfigLoadError({ message: `Invalid stored config: ${decoded.message}` });
  }
  return decoded.config;
};

const withConfigErrors =
  (handler: PluginActionHandler): PluginActionHandler =>
  async (input, context) => {
    try {
      return await handler(input, context);
    } catch (error) {
      if (error instanceof ConfigLoadError) return { error: error.message };
      throw error;
    }
  };

const runtimeFor = (config: StreamripConfig) => ({
  config,
  dbPath: config.database.path === "" ? defaultDbPath() : config.database.path,
});

const failure = (url: string, error: unknown): DownloadOutcome => ({
  url,
  status: "failed",
  files: [],
  error: messageOf(error),
});

const withCodec = (config: StreamripConfig, codec: Codec | undefined): StreamripConfig =>
  codec === undefined
    ? config
    : { ...config, conversion: { ...config.conversion, enabled: true, codec } };

const resolveParsedUrl = async (parsed: ParsedUrl, config: StreamripConfig): Promise<ParsedUrl> => {
  if (!parsed.needsResolve) return parsed;
  const http = HttpClient.Live({
    requestsPerMinute: config.requestsPerMinute,
    verifySsl: config.verifySsl,
  });
  const client = makeClient(parsed.source, config);
  const resolved = await Effect.runPromise(
    Effect.provide(client.resolveUrl(parsed.rawUrl), http),
  ).catch(() => null);
  if (resolved !== null) {
    const kinds: Record<string, MediaType> = {
      track: "track",
      album: "album",
      playlist: "playlist",
      artist: "artist",
      label: "label",
    };
    return {
      source: parsed.source,
      mediaType: kinds[resolved.kind] ?? "track",
      itemId: resolved.id,
      rawUrl: parsed.rawUrl,
    };
  }

  const html = await Effect.runPromise(
    Effect.provide(
      Effect.flatMap(HttpClient, (httpClient) => httpClient.getText(parsed.rawUrl)),
      http,
    ),
  ).catch(() => "");
  if (parsed.source === "deezer") {
    const info = extractDeezerDynamicInfo(html);
    if (info !== null) {
      return {
        source: "deezer",
        mediaType: info.mediaType,
        itemId: info.itemId,
        rawUrl: parsed.rawUrl,
      };
    }
  }
  if (parsed.source === "qobuz") {
    const id = extractQobuzInterpreterId(html);
    if (id !== null) {
      return { source: "qobuz", mediaType: "artist", itemId: id, rawUrl: parsed.rawUrl };
    }
  }
  return parsed;
};

const downloadTrackList = async (input: {
  readonly url: string;
  readonly config: StreamripConfig;
  readonly tracks: ReadonlyArray<{ readonly id: string; readonly source: Source }>;
  readonly name: string;
}): Promise<DownloadOutcome> => {
  const folder = join(input.config.downloadsFolder, cleanFilepath(input.name));
  const results = await runWithServices(
    Effect.gen(function* () {
      const db = yield* DownloadDb;
      return yield* Effect.forEach(
        input.tracks,
        (track, index) =>
          ripMedia({
            source: track.source,
            mediaType: "track",
            itemId: track.id,
            rawUrl: input.url,
            config: input.config,
            db,
            playlistName: input.name,
            playlistPosition: index + 1,
            folderOverride: folder,
          }).pipe(Effect.catch((error) => Effect.succeed(failure(input.url, error)))),
        { concurrency: input.config.concurrency ? input.config.maxConnections : 1 },
      );
    }),
    runtimeFor(input.config),
  );

  const failed = results.filter((result) => result.status === "failed").length;
  return {
    url: input.url,
    source: input.tracks[0]?.source ?? "qobuz",
    mediaType: "playlist",
    id: input.name,
    status: failed > 0 ? "failed" : "done",
    files: results.flatMap((result) => result.files),
    error: failed > 0 ? `${failed}/${results.length} tracks failed` : null,
  };
};

const downloadUrl = async (input: {
  readonly url: string;
  readonly config: StreamripConfig;
  readonly context: PluginContext;
  readonly quality?: number;
  readonly source?: Source;
  readonly fallbackSource?: Source;
}): Promise<DownloadOutcome> => {
  const url = input.url;
  if (isLastfmUrl(url)) {
    input.context.log(`Resolving last.fm playlist: ${url}`);
    const resolution = await runWithServices<LastfmResolution, unknown>(
      lastfmToDownloadIds(url, input.config, input.source, input.fallbackSource),
      runtimeFor(input.config),
    )
      .then((value) => ({ ok: true as const, value }))
      .catch((error: unknown) => ({ ok: false as const, error }));
    if (!resolution.ok) return failure(url, resolution.error);
    const resolved = resolution.value;
    if (resolved.tracks.length === 0) {
      return {
        ...failure(url, "No last.fm tracks resolved"),
        source: input.source ?? "qobuz",
        mediaType: "playlist",
        id: resolved.name,
      };
    }
    return downloadTrackList({
      url,
      config: input.config,
      tracks: resolved.tracks,
      name: resolved.name,
    });
  }
  if (isYoutubeUrl(url)) {
    return failure(url, "YouTube URLs are not supported by streamrip");
  }
  if (isSpotifyUrl(url) || isAppleMusicUrl(url)) {
    return failure(
      url,
      "Spotify and Apple Music URLs are not supported; use a last.fm playlist URL",
    );
  }

  const parsed = parseUrl(url);
  if (parsed === null) return failure(url, `Unable to parse URL: ${url}`);
  const resolved = await resolveParsedUrl(parsed, input.config);
  input.context.log(`Downloading ${resolved.mediaType} ${resolved.itemId} from ${resolved.source}`);

  return runWithServices(
    Effect.gen(function* () {
      const db = yield* DownloadDb;
      return yield* ripMedia({
        source: resolved.source,
        mediaType: resolved.mediaType,
        itemId: resolved.itemId,
        rawUrl: resolved.rawUrl,
        config: input.config,
        db,
        ...(input.quality !== undefined ? { quality: input.quality } : {}),
      });
    }),
    runtimeFor(input.config),
  ).catch((error: unknown) => ({
    ...failure(url, error),
    source: resolved.source,
    mediaType: resolved.mediaType,
    id: resolved.itemId,
  }));
};

const downloadAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(DownloadInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { url?, urls?, quality?, codec?, source?, fallbackSource? }" };
  }
  const urls = [...(parsed.urls ?? []), ...(parsed.url !== undefined ? [parsed.url] : [])];
  if (urls.length === 0) return { error: "Missing url in input" };

  const config = withCodec(await readConfig(context), parsed.codec);
  const results: DownloadOutcome[] = [];
  for (const url of urls) {
    results.push(
      await downloadUrl({
        url,
        config,
        context,
        ...(parsed.quality !== undefined ? { quality: parsed.quality } : {}),
        ...(parsed.source !== undefined ? { source: parsed.source } : {}),
        ...(parsed.fallbackSource !== undefined ? { fallbackSource: parsed.fallbackSource } : {}),
      }),
    );
  }
  context.log(
    `Download finished: ${results.filter((r) => r.status === "done").length}/${results.length} done`,
  );
  return urls.length === 1 ? (results[0] ?? null) : { results };
};

const fileAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(FileInput, input);
  if (parsed === null) return { error: "Invalid input: { path?, urls? }" };
  let urls = [...(parsed.urls ?? [])];
  if (parsed.path !== undefined) {
    const content = await readFile(parsed.path, "utf8").catch(() => null);
    if (content === null) return { error: `Unable to read ${parsed.path}` };
    const entries = parseFileEntries(content);
    if (entries !== null) {
      context.log(`Detected json file. Loading ${entries.length} items from ${parsed.path}`);
      const results: Array<unknown> = [];
      for (const entry of entries) {
        results.push(
          await idAction(
            { source: entry.source, mediaType: entry.mediaType, id: entry.id },
            context,
          ),
        );
      }
      return results.length === 1 ? results[0] : { results };
    }
    urls = [...urls, ...urlLines(content)];
  }
  if (urls.length === 0) return { error: "No URLs to download" };
  const unique = [...new Set(urls)];
  if (unique.length < urls.length) {
    context.log(`Found ${urls.length - unique.length} repeated URLs`);
  }
  return downloadAction({ urls: unique }, context);
};

const IdInput = Schema.Struct({
  source: Source,
  mediaType: MediaType,
  id: Schema.String,
  quality: Schema.optional(Schema.Int),
  codec: Schema.optional(Codec),
});

const idAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(IdInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { source, mediaType, id, quality?, codec? }" };
  }
  const config = withCodec(await readConfig(context), parsed.codec);
  return runWithServices(
    Effect.gen(function* () {
      const db = yield* DownloadDb;
      return yield* ripMedia({
        source: parsed.source,
        mediaType: parsed.mediaType,
        itemId: parsed.id,
        rawUrl: "",
        config,
        db,
        ...(parsed.quality !== undefined ? { quality: parsed.quality } : {}),
      });
    }),
    runtimeFor(config),
  ).catch((error: unknown) => ({
    ...failure(parsed.id, error),
    source: parsed.source,
    mediaType: parsed.mediaType,
    id: parsed.id,
  }));
};

const searchAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(SearchInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { source, mediaType, query, limit? }" };
  }
  const config = await readConfig(context);
  const client = makeClient(parsed.source, config);
  const searched = await Effect.runPromise(
    Effect.provide(
      client.search(parsed.mediaType, parsed.query, parsed.limit ?? defaultSearchLimit),
      HttpClient.Live({
        requestsPerMinute: config.requestsPerMinute,
        verifySsl: config.verifySsl,
      }),
    ),
  ).then(
    (items) => ({ ok: true as const, items }),
    (error: unknown) => ({ ok: false as const, error: messageOf(error) }),
  );
  if (!searched.ok) return { error: searched.error, results: [] };
  return searchResultWithSource(parsed.source, searched.items);
};

const resolveAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(ResolveInput, input);
  if (parsed === null) return { error: "Invalid input: { url }" };
  const config = await readConfig(context);
  const parsedUrl = parseUrl(parsed.url);
  if (parsedUrl === null) return { error: `Unable to parse URL: ${parsed.url}` };
  const resolved = await resolveParsedUrl(parsedUrl, config);
  const metadata = await runWithServices(
    resolveMedia({
      source: resolved.source,
      mediaType: resolved.mediaType,
      itemId: resolved.itemId,
      config,
    }),
    runtimeFor(config),
  ).catch((error: unknown) => ({ error: messageOf(error) }));
  return {
    source: resolved.source,
    mediaType: resolved.mediaType,
    id: resolved.itemId,
    metadata,
  };
};

const downloadedAction = async (_input: unknown, context: PluginContext) => {
  const config = await readConfig(context);
  return runWithServices(
    Effect.gen(function* () {
      const db = yield* DownloadDb;
      return yield* db.listDownloaded;
    }),
    runtimeFor(config),
  ).catch(() => []);
};

const failedAction = async (_input: unknown, context: PluginContext) => {
  const config = await readConfig(context);
  return runWithServices(
    Effect.gen(function* () {
      const db = yield* DownloadDb;
      return yield* db.listFailed;
    }),
    runtimeFor(config),
  ).catch(() => []);
};

const repairAction = async (_input: unknown, context: PluginContext) => {
  const config = await readConfig(context);
  const failed = await runWithServices(
    Effect.gen(function* () {
      const db = yield* DownloadDb;
      return yield* db.listFailed;
    }),
    runtimeFor(config),
  ).catch(() => []);
  if (failed.length === 0) return { repaired: 0, remaining: 0, results: [] };

  const results: DownloadOutcome[] = [];
  for (const item of failed) {
    const source = Option.getOrNull(Schema.decodeUnknownOption(Source)(item.source));
    const mediaType = Option.getOrNull(Schema.decodeUnknownOption(MediaType)(item.mediaType));
    if (source === null || mediaType === null) continue;
    const outcome = await runWithServices(
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        return yield* ripMedia({
          source,
          mediaType,
          itemId: item.id,
          rawUrl: "",
          config,
          db,
        });
      }),
      runtimeFor(config),
    ).catch((error: unknown) => ({ ...failure(item.id, error), id: item.id }));
    results.push(outcome);
    if (outcome.status === "done") {
      await runWithServices(
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          return yield* db.removeFailed(item.id);
        }),
        runtimeFor(config),
      ).catch(() => undefined);
    }
  }
  const repaired = results.filter((result) => result.status === "done").length;
  return { repaired, remaining: results.length - repaired, results };
};

const databaseAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(DatabaseInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { op: list|clear-downloads|clear-failed|remove-failed, id? }" };
  }
  const config = await readConfig(context);
  const run = <A>(effect: Effect.Effect<A, unknown, DownloadDb>) =>
    runWithServices(effect, runtimeFor(config)).catch((error: unknown) => ({
      error: messageOf(error),
    }));

  switch (parsed.op) {
    case "list": {
      const downloads = await run(
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          return yield* db.listDownloaded;
        }),
      );
      const failed = await run(
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          return yield* db.listFailed;
        }),
      );
      return { downloads, failed };
    }
    case "clear-downloads":
      return run(
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          return yield* db.clearDownloaded;
        }),
      );
    case "clear-failed":
      return run(
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          return yield* db.clearFailed;
        }),
      );
    case "remove-failed":
      if (parsed.id === undefined) return { error: "remove-failed requires an id" };
      return run(
        Effect.gen(function* () {
          const db = yield* DownloadDb;
          return yield* db.removeFailed(parsed.id ?? "");
        }),
      );
  }
};

const sourcesAction = async (_input: unknown, context: PluginContext) => {
  const config = await readConfig(context);
  const status = await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const registry = yield* ClientRegistry;
        return yield* registry.loginStatus;
      }),
      Layer.merge(
        ClientRegistry.Live(config),
        HttpClient.Live({
          requestsPerMinute: config.requestsPerMinute,
          verifySsl: config.verifySsl,
        }),
      ),
    ),
  ).catch(() => []);
  return {
    sources: status,
    config: {
      downloadsFolder: config.downloadsFolder,
      defaultQuality: config.defaultQuality,
      conversion: config.conversion,
      artwork: config.artwork,
      maxConnections: config.maxConnections,
      database: config.database,
      lastfm: config.lastfm,
      qobuz:
        config.qobuz === undefined
          ? null
          : {
              appId: config.qobuz.appId,
              emailOrUserId: config.qobuz.emailOrUserId,
              secretsCount: config.qobuz.secrets.length,
              quality: config.qobuz.quality ?? config.defaultQuality,
            },
      tidal:
        config.tidal === undefined
          ? null
          : {
              userId: config.tidal.userId,
              countryCode: config.tidal.countryCode,
              quality: config.tidal.quality ?? config.defaultQuality,
            },
      deezer:
        config.deezer === undefined
          ? null
          : {
              arlSet: config.deezer.arl.length > 0,
              quality: config.deezer.quality ?? config.defaultQuality,
            },
      soundcloud:
        config.soundcloud === undefined
          ? null
          : {
              clientIdSet: config.soundcloud.clientId.length > 0,
              appVersion: config.soundcloud.appVersion,
              quality: config.soundcloud.quality ?? config.defaultQuality,
            },
    },
  };
};

type CredentialsPatch = typeof CredentialsInput.Type;

const withCredentials = (
  current: StreamripConfig,
  base: Record<string, unknown>,
  credentials: CredentialsPatch,
): Record<string, unknown> => {
  const merged = { ...base };
  if (credentials.qobuz !== undefined) {
    merged["qobuz"] = { ...current.qobuz, ...credentials.qobuz };
  }
  if (credentials.tidal !== undefined) {
    merged["tidal"] = { ...current.tidal, ...credentials.tidal };
  }
  if (credentials.deezer !== undefined) {
    merged["deezer"] = { ...current.deezer, ...credentials.deezer };
  }
  if (credentials.soundcloud !== undefined) {
    merged["soundcloud"] = { ...current.soundcloud, ...credentials.soundcloud };
  }
  return merged;
};

const loginAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(LoginInput, input);
  if (parsed === null) return { error: "Invalid input: { source, credentials? }" };
  const current = await readConfig(context);
  const candidate = decodeConfig(
    withCredentials(current, { ...current }, parsed.credentials ?? {}),
    current.downloadsFolder,
  );
  const loggedIn = await Effect.runPromise(
    Effect.provide(
      makeClient(parsed.source, candidate).isLoggedIn,
      HttpClient.Live({
        requestsPerMinute: candidate.requestsPerMinute,
        verifySsl: candidate.verifySsl,
      }),
    ),
  );
  if (!loggedIn) {
    return {
      source: parsed.source,
      loggedIn: false,
      error: `${parsed.source} refused the credentials`,
    };
  }
  if (parsed.credentials !== undefined) {
    await context.storage.write({ config: candidate });
    context.log(`Stored ${parsed.source} credentials`);
  }
  return { source: parsed.source, loggedIn: true };
};

const configAction = async (input: unknown, context: PluginContext) => {
  const current = await readConfig(context);
  if (input === null || input === undefined) return { config: current };
  const parsed = parse(ConfigInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { credentials?, quality?, downloadsFolder?, patch? }" };
  }

  const merged = withCredentials(
    current,
    { ...current, ...(parsed.patch ?? {}) },
    parsed.credentials ?? {},
  );
  if (parsed.quality !== undefined) merged["defaultQuality"] = parsed.quality;
  if (parsed.downloadsFolder !== undefined) merged["downloadsFolder"] = parsed.downloadsFolder;

  const decoded = decodeConfig(merged, parsed.downloadsFolder ?? current.downloadsFolder);
  await context.storage.write({ config: decoded });
  context.log("Streamrip config updated");
  return { config: decoded };
};

const plugin = {
  actions: {
    download: withConfigErrors(downloadAction),
    file: withConfigErrors(fileAction),
    id: withConfigErrors(idAction),
    search: withConfigErrors(searchAction),
    resolve: withConfigErrors(resolveAction),
    lastfm: withConfigErrors(async (input: unknown, context: PluginContext) => {
      const parsed = parse(LastfmInput, input);
      if (parsed === null || !isLastfmUrl(parsed.url)) {
        return { error: "Input must be { url: <last.fm playlist URL>, source? }" };
      }
      const config = await readConfig(context);
      const resolved = await runWithServices(
        lastfmToDownloadIds(parsed.url, config, parsed.source, parsed.fallbackSource),
        runtimeFor(config),
      ).catch((error: unknown) => ({ error: messageOf(error), url: parsed.url }));
      if ("error" in resolved) return resolved;
      return resolved;
    }),
    downloaded: withConfigErrors(downloadedAction),
    failed: withConfigErrors(failedAction),
    repair: withConfigErrors(repairAction),
    database: withConfigErrors(databaseAction),
    sources: withConfigErrors(sourcesAction),
    config: withConfigErrors(configAction),
    login: withConfigErrors(loginAction),
  },
} satisfies PluginModule;

export default plugin;
