import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, join, sep } from "node:path";
import { Effect, Option, Schema } from "effect";
import type {
  PluginActionHandler,
  PluginContext,
  PluginModule,
} from "../../packages/contract/src/plugin.ts";
import { ClientRegistry, makeClient } from "./src/clients.ts";
import { decodeConfigResult } from "./src/config.ts";
import { DownloadDb, type DownloadKey } from "./src/database.ts";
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
import {
  runWithHttp,
  runWithRuntime,
  type HttpRuntime,
  type StreamripRuntime,
} from "./src/runtime.ts";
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
  source: Schema.optional(Source),
  mediaType: Schema.optional(MediaType),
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

const IdInput = Schema.Struct({
  source: Source,
  mediaType: MediaType,
  id: Schema.String,
  quality: Schema.optional(Schema.Int),
  codec: Schema.optional(Codec),
});

type DownloadOutcome = {
  readonly url: string;
  readonly status: string;
  readonly files: ReadonlyArray<string>;
  readonly error: string | null;
  readonly source?: Source;
  readonly mediaType?: MediaType;
  readonly id?: string;
};

type Attempt<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: unknown };

type ParsedUrlResolution =
  | { readonly ok: true; readonly parsed: ParsedUrl }
  | { readonly ok: false; readonly error: string };

const parse = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  input: unknown,
): S["Type"] | null => Option.getOrNull(Schema.decodeUnknownOption(schema)(input));

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const attempt = async <A>(promise: Promise<A>): Promise<Attempt<A>> => {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    return { ok: false, error };
  }
};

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
    .flatMap((line) => line.split(/[\s,]+/))
    .filter((token) => token.length > 0);

const pluginDataFolder = join(import.meta.dirname, "..", "..", "data", "plugins", "streamrip");

const defaultDownloadsFolder = (): string => join(pluginDataFolder, "downloads");

const defaultDbPath = (): string => join(pluginDataFolder, "downloads.db");

const maxListFileBytes = 5 * 1024 * 1024;

const listFileExtensions: ReadonlyArray<string> = [".txt", ".csv", ".json", ".m3u"];

const isInsideFolder = (folder: string, target: string): boolean =>
  target === folder || target.startsWith(`${folder}${sep}`);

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

const redactConfig = (config: StreamripConfig) => ({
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
});

const readListFile = async (input: {
  readonly path: string;
  readonly downloadsFolder: string;
}): Promise<{ readonly content: string } | { readonly error: string }> => {
  const extension = extname(input.path).toLowerCase();
  if (!listFileExtensions.some((allowed) => allowed === extension)) {
    return { error: `Unsupported file ${input.path}: expected ${listFileExtensions.join(", ")}` };
  }
  const folder = await attempt(realpath(input.downloadsFolder));
  if (!folder.ok) {
    return {
      error: `Unable to read ${input.path}: the downloads folder ${input.downloadsFolder} is not accessible (${messageOf(folder.error)})`,
    };
  }
  const requested = isAbsolute(input.path) ? input.path : join(folder.value, input.path);
  const entry = await attempt(lstat(requested));
  if (!entry.ok) return { error: `Unable to read ${input.path}: ${messageOf(entry.error)}` };
  const target = await attempt(realpath(requested));
  if (!target.ok) {
    return {
      error: `Unable to read ${input.path}: ${
        entry.value.isSymbolicLink()
          ? `the symbolic link does not resolve (${messageOf(target.error)})`
          : messageOf(target.error)
      }`,
    };
  }
  if (!isInsideFolder(folder.value, target.value)) {
    return {
      error: entry.value.isSymbolicLink()
        ? `Unable to read ${input.path}: the symbolic link leaves the downloads folder`
        : `Unable to read ${input.path}: it is outside the downloads folder`,
    };
  }
  const info = await attempt(stat(target.value));
  if (!info.ok) return { error: `Unable to read ${input.path}: ${messageOf(info.error)}` };
  if (!info.value.isFile()) {
    return { error: `Unable to read ${input.path}: it is not a regular file` };
  }
  if (info.value.size > maxListFileBytes) {
    return { error: `Unable to read ${input.path}: larger than ${maxListFileBytes} bytes` };
  }
  const content = await attempt(readFile(target.value, "utf8"));
  if (!content.ok) return { error: `Unable to read ${input.path}: ${messageOf(content.error)}` };
  return { content: content.value };
};

const resolveParsedUrl = async (input: {
  readonly parsed: ParsedUrl;
  readonly runtime: HttpRuntime;
}): Promise<ParsedUrlResolution> => {
  if (!input.parsed.needsResolve) return { ok: true, parsed: input.parsed };
  const client = makeClient(input.parsed.source, input.runtime.config);
  const resolved = await attempt(input.runtime.run(client.resolveUrl(input.parsed.rawUrl)));
  if (resolved.ok) {
    const mediaType = Option.getOrNull(Schema.decodeUnknownOption(MediaType)(resolved.value.kind));
    if (mediaType !== null) {
      return {
        ok: true,
        parsed: {
          source: input.parsed.source,
          mediaType,
          itemId: resolved.value.id,
          rawUrl: input.parsed.rawUrl,
          needsResolve: false,
        },
      };
    }
  }

  const page = await attempt(
    input.runtime.run(Effect.flatMap(HttpClient, (http) => http.getText(input.parsed.rawUrl))),
  );
  const html = page.ok ? page.value : "";
  if (input.parsed.source === "deezer") {
    const info = extractDeezerDynamicInfo(html);
    if (info !== null) {
      return {
        ok: true,
        parsed: {
          source: "deezer",
          mediaType: info.mediaType,
          itemId: info.itemId,
          rawUrl: input.parsed.rawUrl,
          needsResolve: false,
        },
      };
    }
  }
  if (input.parsed.source === "qobuz") {
    const id = extractQobuzInterpreterId(html);
    if (id !== null) {
      return {
        ok: true,
        parsed: {
          source: "qobuz",
          mediaType: "artist",
          itemId: id,
          rawUrl: input.parsed.rawUrl,
          needsResolve: false,
        },
      };
    }
  }

  const reasons = [
    resolved.ok ? null : `resolve: ${messageOf(resolved.error)}`,
    page.ok ? null : `page: ${messageOf(page.error)}`,
  ].filter((reason): reason is string => reason !== null);
  return {
    ok: false,
    error: `Unable to resolve ${input.parsed.rawUrl}${
      reasons.length === 0 ? "" : ` (${reasons.join(", ")})`
    }`,
  };
};

const downloadTrackList = async (input: {
  readonly runtime: StreamripRuntime;
  readonly url: string;
  readonly tracks: ReadonlyArray<{ readonly id: string; readonly source: Source }>;
  readonly name: string;
}): Promise<DownloadOutcome> => {
  const config = input.runtime.config;
  const folder = join(config.downloadsFolder, cleanFilepath(input.name));
  const results = await input.runtime.run(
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
            config,
            db,
            playlistName: input.name,
            playlistPosition: index + 1,
            folderOverride: folder,
          }).pipe(Effect.catch((error) => Effect.succeed(failure(input.url, error)))),
        { concurrency: config.concurrency ? config.maxConnections : 1 },
      );
    }),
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
  readonly runtime: StreamripRuntime;
  readonly context: PluginContext;
  readonly url: string;
  readonly quality?: number;
  readonly source?: Source;
  readonly fallbackSource?: Source;
}): Promise<DownloadOutcome> => {
  const url = input.url;
  const config = input.runtime.config;
  if (isLastfmUrl(url)) {
    input.context.log(`Resolving last.fm playlist: ${url}`);
    const resolution = await attempt(
      input.runtime.run(lastfmToDownloadIds(url, config, input.source, input.fallbackSource)),
    );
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
      runtime: input.runtime,
      url,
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
  const resolution = await resolveParsedUrl({ parsed, runtime: input.runtime });
  if (!resolution.ok) return failure(url, resolution.error);
  const resolved = resolution.parsed;
  input.context.log(`Downloading ${resolved.mediaType} ${resolved.itemId} from ${resolved.source}`);

  try {
    return await input.runtime.run(
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        return yield* ripMedia({
          source: resolved.source,
          mediaType: resolved.mediaType,
          itemId: resolved.itemId,
          rawUrl: resolved.rawUrl,
          config,
          db,
          ...(input.quality === undefined ? {} : { quality: input.quality }),
        });
      }),
    );
  } catch (error) {
    return {
      ...failure(url, error),
      source: resolved.source,
      mediaType: resolved.mediaType,
      id: resolved.itemId,
    };
  }
};

const downloadById = async (input: {
  readonly runtime: StreamripRuntime;
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly id: string;
  readonly quality?: number;
}): Promise<DownloadOutcome> => {
  const config = input.runtime.config;
  try {
    return await input.runtime.run(
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        return yield* ripMedia({
          source: input.source,
          mediaType: input.mediaType,
          itemId: input.id,
          rawUrl: "",
          config,
          db,
          ...(input.quality === undefined ? {} : { quality: input.quality }),
        });
      }),
    );
  } catch (error) {
    return {
      ...failure(input.id, error),
      source: input.source,
      mediaType: input.mediaType,
      id: input.id,
    };
  }
};

const downloadAll = async (input: {
  readonly runtime: StreamripRuntime;
  readonly context: PluginContext;
  readonly urls: ReadonlyArray<string>;
  readonly quality?: number;
  readonly source?: Source;
  readonly fallbackSource?: Source;
}): Promise<DownloadOutcome | { readonly results: ReadonlyArray<DownloadOutcome> } | null> => {
  const results: DownloadOutcome[] = [];
  for (const url of input.urls) {
    results.push(
      await downloadUrl({
        runtime: input.runtime,
        context: input.context,
        url,
        ...(input.quality === undefined ? {} : { quality: input.quality }),
        ...(input.source === undefined ? {} : { source: input.source }),
        ...(input.fallbackSource === undefined ? {} : { fallbackSource: input.fallbackSource }),
      }),
    );
  }
  input.context.log(
    `Download finished: ${results.filter((result) => result.status === "done").length}/${
      results.length
    } done`,
  );
  return input.urls.length === 1 ? (results[0] ?? null) : { results };
};

const downloadAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(DownloadInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { url?, urls?, quality?, codec?, source?, fallbackSource? }" };
  }
  const urls = [...(parsed.urls ?? []), ...(parsed.url === undefined ? [] : [parsed.url])];
  if (urls.length === 0) return { error: "Missing url in input" };

  const config = withCodec(await readConfig(context), parsed.codec);
  return runWithRuntime({
    ...runtimeFor(config),
    body: (runtime) =>
      downloadAll({
        runtime,
        context,
        urls,
        ...(parsed.quality === undefined ? {} : { quality: parsed.quality }),
        ...(parsed.source === undefined ? {} : { source: parsed.source }),
        ...(parsed.fallbackSource === undefined ? {} : { fallbackSource: parsed.fallbackSource }),
      }),
  });
};

const fileAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(FileInput, input);
  if (parsed === null) return { error: "Invalid input: { path?, urls? }" };
  const config = await readConfig(context);
  let urls = [...(parsed.urls ?? [])];
  if (parsed.path !== undefined) {
    const file = await readListFile({ path: parsed.path, downloadsFolder: config.downloadsFolder });
    if ("error" in file) return { error: file.error };
    const entries = parseFileEntries(file.content);
    if (entries !== null) {
      context.log(`Detected json file. Loading ${entries.length} items from ${parsed.path}`);
      return runWithRuntime({
        ...runtimeFor(config),
        body: async (runtime) => {
          const results: Array<DownloadOutcome> = [];
          for (const entry of entries) {
            results.push(
              await downloadById({
                runtime,
                source: entry.source,
                mediaType: entry.mediaType,
                id: entry.id,
              }),
            );
          }
          return results.length === 1 ? (results[0] ?? null) : { results };
        },
      });
    }
    urls = [...urls, ...urlLines(file.content)];
  }
  if (urls.length === 0) return { error: "No URLs to download" };
  const unique = [...new Set(urls)];
  if (unique.length < urls.length) {
    context.log(`Found ${urls.length - unique.length} repeated URLs`);
  }
  return runWithRuntime({
    ...runtimeFor(config),
    body: (runtime) => downloadAll({ runtime, context, urls: unique }),
  });
};

const idAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(IdInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { source, mediaType, id, quality?, codec? }" };
  }
  const config = withCodec(await readConfig(context), parsed.codec);
  return runWithRuntime({
    ...runtimeFor(config),
    body: (runtime) =>
      downloadById({
        runtime,
        source: parsed.source,
        mediaType: parsed.mediaType,
        id: parsed.id,
        ...(parsed.quality === undefined ? {} : { quality: parsed.quality }),
      }),
  });
};

const searchAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(SearchInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { source, mediaType, query, limit? }" };
  }
  const config = await readConfig(context);
  return runWithHttp({
    config,
    body: async (runtime) => {
      const client = makeClient(parsed.source, config);
      const searched = await attempt(
        runtime.run(
          client.search(parsed.mediaType, parsed.query, parsed.limit ?? defaultSearchLimit),
        ),
      );
      if (!searched.ok) return { error: messageOf(searched.error), results: [] };
      return searchResultWithSource(parsed.source, searched.value);
    },
  });
};

const resolveAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(ResolveInput, input);
  if (parsed === null) return { error: "Invalid input: { url }" };
  const config = await readConfig(context);
  return runWithRuntime({
    ...runtimeFor(config),
    body: async (runtime) => {
      const parsedUrl = parseUrl(parsed.url);
      if (parsedUrl === null) return { error: `Unable to parse URL: ${parsed.url}` };
      const resolved = await resolveParsedUrl({ parsed: parsedUrl, runtime });
      if (!resolved.ok) return { error: resolved.error };
      const metadata = await attempt(
        runtime.run(
          resolveMedia({
            source: resolved.parsed.source,
            mediaType: resolved.parsed.mediaType,
            itemId: resolved.parsed.itemId,
            config,
          }),
        ),
      );
      return {
        source: resolved.parsed.source,
        mediaType: resolved.parsed.mediaType,
        id: resolved.parsed.itemId,
        metadata: metadata.ok ? metadata.value : { error: messageOf(metadata.error) },
      };
    },
  });
};

const listDownloadedIds = Effect.gen(function* () {
  const db = yield* DownloadDb;
  return yield* db.listDownloaded;
});

const listFailedDownloads = Effect.gen(function* () {
  const db = yield* DownloadDb;
  return yield* db.listFailed;
});

const clearDownloadedEntries = Effect.gen(function* () {
  const db = yield* DownloadDb;
  return yield* db.clearDownloaded;
});

const clearFailedEntries = Effect.gen(function* () {
  const db = yield* DownloadDb;
  return yield* db.clearFailed;
});

const removeFailedEntry = (key: DownloadKey) =>
  Effect.gen(function* () {
    const db = yield* DownloadDb;
    return yield* db.removeFailed(key);
  });

const downloadedAction = async (_input: unknown, context: PluginContext) => {
  const config = await readConfig(context);
  return runWithRuntime({
    ...runtimeFor(config),
    body: async (runtime) => {
      const listed = await attempt(runtime.run(listDownloadedIds));
      return listed.ok ? listed.value : { error: messageOf(listed.error) };
    },
  });
};

const failedAction = async (_input: unknown, context: PluginContext) => {
  const config = await readConfig(context);
  return runWithRuntime({
    ...runtimeFor(config),
    body: async (runtime) => {
      const listed = await attempt(runtime.run(listFailedDownloads));
      return listed.ok ? listed.value : { error: messageOf(listed.error) };
    },
  });
};

const repairAction = async (_input: unknown, context: PluginContext) => {
  const config = await readConfig(context);
  return runWithRuntime({
    ...runtimeFor(config),
    body: async (runtime) => {
      const listed = await attempt(runtime.run(listFailedDownloads));
      if (!listed.ok) return { error: messageOf(listed.error) };
      if (listed.value.length === 0) return { repaired: 0, remaining: 0, results: [] };

      const results: DownloadOutcome[] = [];
      const removalErrors: string[] = [];
      let repaired = 0;
      for (const item of listed.value) {
        const source = Option.getOrNull(Schema.decodeUnknownOption(Source)(item.source));
        const mediaType = Option.getOrNull(Schema.decodeUnknownOption(MediaType)(item.mediaType));
        if (source === null || mediaType === null) {
          results.push({
            ...failure(
              item.id,
              `Unsupported source or media type: ${item.source}/${item.mediaType}`,
            ),
            id: item.id,
          });
          continue;
        }
        const outcome = await downloadById({ runtime, source, mediaType, id: item.id });
        results.push(outcome);
        if (outcome.status !== "done" && outcome.status !== "skipped") continue;
        const removed = await attempt(runtime.run(removeFailedEntry(item)));
        if (removed.ok) repaired += 1;
        else removalErrors.push(`${item.id}: ${messageOf(removed.error)}`);
      }
      const remaining = await attempt(runtime.run(listFailedDownloads));
      if (!remaining.ok) return { repaired, results, error: messageOf(remaining.error) };
      return {
        repaired,
        remaining: remaining.value.length,
        results,
        ...(removalErrors.length === 0
          ? {}
          : { error: `Unable to clear repaired entries: ${removalErrors.join(", ")}` }),
      };
    },
  });
};

const databaseAction = async (input: unknown, context: PluginContext) => {
  const parsed = parse(DatabaseInput, input);
  if (parsed === null) {
    return {
      error:
        "Invalid input: { op: list|clear-downloads|clear-failed|remove-failed, source?, mediaType?, id? }",
    };
  }
  const config = await readConfig(context);
  return runWithRuntime({
    ...runtimeFor(config),
    body: async (runtime) => {
      switch (parsed.op) {
        case "list": {
          const downloads = await attempt(runtime.run(listDownloadedIds));
          if (!downloads.ok) return { error: messageOf(downloads.error) };
          const failed = await attempt(runtime.run(listFailedDownloads));
          if (!failed.ok) return { error: messageOf(failed.error) };
          return { downloads: downloads.value, failed: failed.value };
        }
        case "clear-downloads": {
          const cleared = await attempt(runtime.run(clearDownloadedEntries));
          return cleared.ok ? undefined : { error: messageOf(cleared.error) };
        }
        case "clear-failed": {
          const cleared = await attempt(runtime.run(clearFailedEntries));
          return cleared.ok ? undefined : { error: messageOf(cleared.error) };
        }
        case "remove-failed": {
          if (
            parsed.source === undefined ||
            parsed.mediaType === undefined ||
            parsed.id === undefined
          ) {
            return { error: "remove-failed requires source, mediaType and id" };
          }
          const removed = await attempt(
            runtime.run(
              removeFailedEntry({
                source: parsed.source,
                mediaType: parsed.mediaType,
                id: parsed.id,
              }),
            ),
          );
          return removed.ok ? undefined : { error: messageOf(removed.error) };
        }
      }
    },
  });
};

const sourcesAction = async (_input: unknown, context: PluginContext) => {
  const config = await readConfig(context);
  return runWithHttp({
    config,
    body: async (runtime) => {
      const status = await attempt(runtime.run(loginStatus));
      if (!status.ok) return { error: messageOf(status.error) };
      return { sources: status.value, config: redactConfig(runtime.config) };
    },
  });
};

const loginStatus = Effect.gen(function* () {
  const registry = yield* ClientRegistry;
  return yield* registry.loginStatus;
});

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
  const candidate = decodeConfigResult(
    withCredentials(current, { ...current }, parsed.credentials ?? {}),
    current.downloadsFolder,
  );
  if (!candidate.ok) return { error: `Invalid config: ${candidate.message}` };
  return runWithHttp({
    config: candidate.config,
    body: async (runtime) => {
      const loggedIn = await attempt(
        runtime.run(makeClient(parsed.source, candidate.config).isLoggedIn),
      );
      if (!loggedIn.ok) return { error: messageOf(loggedIn.error) };
      if (!loggedIn.value) {
        return {
          source: parsed.source,
          loggedIn: false,
          error: `${parsed.source} refused the credentials`,
        };
      }
      if (parsed.credentials !== undefined) {
        await context.storage.write({ config: candidate.config });
        context.log(`Stored ${parsed.source} credentials`);
      }
      return { source: parsed.source, loggedIn: true };
    },
  });
};

const configAction = async (input: unknown, context: PluginContext) => {
  const current = await readConfig(context);
  if (input === null || input === undefined) return { config: redactConfig(current) };
  const parsed = parse(ConfigInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { credentials?, quality?, downloadsFolder?, patch? }" };
  }

  const merged = withCredentials(
    current,
    { ...current, ...parsed.patch },
    parsed.credentials ?? {},
  );
  if (parsed.quality !== undefined) merged["defaultQuality"] = parsed.quality;
  if (parsed.downloadsFolder !== undefined) merged["downloadsFolder"] = parsed.downloadsFolder;

  const decoded = decodeConfigResult(merged, parsed.downloadsFolder ?? current.downloadsFolder);
  if (!decoded.ok) return { error: `Invalid config: ${decoded.message}` };
  await context.storage.write({ config: decoded.config });
  context.log("Streamrip config updated");
  return { config: redactConfig(decoded.config) };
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
      const resolved = await attempt(
        runWithRuntime({
          ...runtimeFor(config),
          body: (runtime) =>
            runtime.run(
              lastfmToDownloadIds(parsed.url, config, parsed.source, parsed.fallbackSource),
            ),
        }),
      );
      if (!resolved.ok) return { error: messageOf(resolved.error), url: parsed.url };
      return resolved.value;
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
