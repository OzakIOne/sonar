import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, join, sep } from "node:path";
import { Effect, Option, Result, Schema } from "effect";
import type {
  PluginActionHandler,
  PluginContext,
  PluginJson,
  PluginModule,
} from "../../packages/contract/src/plugin.ts";
import { ClientRegistry, makeClient } from "./src/clients.ts";
import { decodeConfigResult, defaultDbPath, defaultDownloadsFolder } from "./src/config.ts";
import { DownloadDb } from "./src/database.ts";
import { cleanFilepath } from "./src/filepath-utils.ts";
import { HttpClient } from "./src/http-client.ts";
import { lastfmToDownloadIds } from "./src/lastfm.ts";
import { ripMedia, resolveMedia } from "./src/media.ts";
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
import { toPluginJson } from "./src/plugin-json.ts";
import { withRuntime } from "./src/runtime.ts";
import {
  Codec,
  defaultConfig,
  defaultSearchLimit,
  MediaType,
  Source,
  type StreamripConfig,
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

type ParsedUrlResolution =
  | { readonly ok: true; readonly parsed: ParsedUrl }
  | { readonly ok: false; readonly error: string };

type Services = DownloadDb | HttpClient | ClientRegistry;

type Program<A> = Effect.Effect<A, never, Services>;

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

type Attempt<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: unknown };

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

const maxListFileBytes = 5 * 1024 * 1024;

const listFileExtensions: ReadonlyArray<string> = [".txt", ".csv", ".json", ".m3u"];

const isInsideFolder = (folder: string, target: string): boolean =>
  target === folder || target.startsWith(`${folder}${sep}`);

const mediaIdPattern = /^[A-Za-z0-9_-]+$/;

const isProviderMediaId = (id: string): boolean => mediaIdPattern.test(id);

class ConfigLoadError extends Schema.TaggedError<
  ConfigLoadError,
  { readonly brand: unique symbol }
>()("streamrip/ConfigLoadError", {
  message: Schema.String,
}) {}

class StorageError extends Schema.TaggedError<StorageError, { readonly brand: unique symbol }>()(
  "streamrip/StorageError",
  {
    operation: Schema.String,
    message: Schema.String,
  },
) {}

const readConfig = Effect.fn("streamrip.readConfig")(function* (context: PluginContext) {
  const raw = yield* Effect.tryPromise({
    try: () => context.storage.read(),
    catch: (error) => new StorageError({ operation: "readConfig", message: messageOf(error) }),
  });
  const stored = isRecord(raw) ? raw["config"] : undefined;
  if (stored === undefined) return defaultConfig(defaultDownloadsFolder());
  const decoded = decodeConfigResult(stored, defaultDownloadsFolder());
  if (!decoded.ok) {
    return yield* Effect.fail(
      new ConfigLoadError({ message: `Invalid stored config: ${decoded.message}` }),
    );
  }
  return decoded.config;
});

const writeConfig = Effect.fn("streamrip.writeConfig")(function* (input: {
  readonly context: PluginContext;
  readonly value: unknown;
}) {
  const value = yield* toPluginJson(input.value);
  yield* Effect.tryPromise({
    try: () => input.context.storage.write(value),
    catch: (error) => new StorageError({ operation: "writeConfig", message: messageOf(error) }),
  });
});

const runAction = <Value, Failure>(program: Effect.Effect<Value, Failure>): Promise<PluginJson> =>
  Effect.runPromise(
    program.pipe(
      Effect.flatMap(toPluginJson),
      Effect.catch((error) => Effect.succeed({ error: messageOf(error) })),
    ),
  );

const withConfig = <Value, Failure>(input: {
  readonly context: PluginContext;
  readonly build: (config: StreamripConfig) => Effect.Effect<Value, Failure>;
}): Promise<PluginJson> =>
  runAction(
    Effect.gen(function* () {
      const config = yield* readConfig(input.context);
      return yield* input.build(config);
    }),
  );

const dbPathFor = (config: StreamripConfig): string =>
  config.database.path === "" ? defaultDbPath() : config.database.path;

const withServices = <Value, Failure>(input: {
  readonly context: PluginContext;
  readonly build: (config: StreamripConfig) => Effect.Effect<Value, Failure, Services>;
}): Promise<PluginJson> =>
  runAction(
    Effect.gen(function* () {
      const config = yield* readConfig(input.context);
      return yield* withRuntime({
        config,
        dbPath: dbPathFor(config),
        program: input.build(config),
      });
    }),
  );

const resolvedUrl = (parsed: ParsedUrl): ParsedUrlResolution => ({ ok: true, parsed });

const unresolvedUrl = (error: string): ParsedUrlResolution => ({ ok: false, error });

const failure = (url: string, error: unknown): DownloadOutcome => ({
  url,
  status: "failed",
  files: [],
  error: messageOf(error),
});

const replayFailure = (input: {
  readonly id: string;
  readonly reason: string;
  readonly source?: Source;
  readonly mediaType?: MediaType;
}): DownloadOutcome => ({
  ...failure(input.id, input.reason),
  source: input.source,
  mediaType: input.mediaType,
  id: input.id,
});

const withCodec = (config: StreamripConfig, codec: Codec | undefined): StreamripConfig =>
  codec === undefined
    ? config
    : { ...config, conversion: { ...config.conversion, enabled: true, codec } };

const mask = "***";

const redactQobuz = (credentials: NonNullable<StreamripConfig["qobuz"]>) => ({
  ...credentials,
  passwordOrToken: mask,
  secrets: credentials.secrets.map(() => mask),
});

const redactTidal = (credentials: NonNullable<StreamripConfig["tidal"]>) => ({
  ...credentials,
  accessToken: mask,
  refreshToken: mask,
});

const redactDeezer = (credentials: NonNullable<StreamripConfig["deezer"]>) => ({
  ...credentials,
  arl: mask,
});

const redactSoundcloud = (credentials: NonNullable<StreamripConfig["soundcloud"]>) => ({
  ...credentials,
  clientId: mask,
});

const redactConfig = (config: StreamripConfig) => ({
  ...config,
  qobuz: config.qobuz === undefined ? null : redactQobuz(config.qobuz),
  tidal: config.tidal === undefined ? null : redactTidal(config.tidal),
  deezer: config.deezer === undefined ? null : redactDeezer(config.deezer),
  soundcloud: config.soundcloud === undefined ? null : redactSoundcloud(config.soundcloud),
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

const readListFileEffect = (input: { readonly path: string; readonly downloadsFolder: string }) =>
  Effect.tryPromise({
    try: () => readListFile(input),
    catch: (error) => new StorageError({ operation: "readListFile", message: messageOf(error) }),
  });

const resolveParsedUrl = (input: {
  readonly parsed: ParsedUrl;
  readonly config: StreamripConfig;
}): Program<ParsedUrlResolution> =>
  Effect.gen(function* () {
    if (!input.parsed.needsResolve) return resolvedUrl(input.parsed);
    const client = makeClient(input.parsed.source, input.config);
    const resolved = yield* Effect.result(client.resolveUrl(input.parsed.rawUrl));
    if (Result.isSuccess(resolved)) {
      const mediaType = Option.getOrNull(
        Schema.decodeUnknownOption(MediaType)(resolved.success.kind),
      );
      if (mediaType !== null) {
        return resolvedUrl({
          source: input.parsed.source,
          mediaType,
          itemId: resolved.success.id,
          rawUrl: input.parsed.rawUrl,
          needsResolve: false,
        });
      }
    }

    const page = yield* Effect.result(
      Effect.flatMap(HttpClient, (http) => http.getText(input.parsed.rawUrl)),
    );
    const html = Result.isSuccess(page) ? page.success : "";
    if (input.parsed.source === "deezer") {
      const info = extractDeezerDynamicInfo(html);
      if (info !== null) {
        return resolvedUrl({
          source: "deezer",
          mediaType: info.mediaType,
          itemId: info.itemId,
          rawUrl: input.parsed.rawUrl,
          needsResolve: false,
        });
      }
    }
    if (input.parsed.source === "qobuz") {
      const id = extractQobuzInterpreterId(html);
      if (id !== null) {
        return resolvedUrl({
          source: "qobuz",
          mediaType: "artist",
          itemId: id,
          rawUrl: input.parsed.rawUrl,
          needsResolve: false,
        });
      }
    }

    const reasons = [
      Result.isSuccess(resolved) ? null : `resolve: ${messageOf(resolved.failure)}`,
      Result.isSuccess(page) ? null : `page: ${messageOf(page.failure)}`,
    ].filter((reason): reason is string => reason !== null);
    return unresolvedUrl(
      `Unable to resolve ${input.parsed.rawUrl}${
        reasons.length === 0 ? "" : ` (${reasons.join(", ")})`
      }`,
    );
  });

const downloadTrackList = (input: {
  readonly config: StreamripConfig;
  readonly url: string;
  readonly tracks: ReadonlyArray<{ readonly id: string; readonly source: Source }>;
  readonly name: string;
}): Program<DownloadOutcome> =>
  Effect.gen(function* () {
    const config = input.config;
    const folder = join(config.downloadsFolder, cleanFilepath(input.name));
    const db = yield* DownloadDb;
    const results = yield* Effect.forEach(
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

    const failed = results.filter((result) => result.status === "failed").length;
    const outcome: DownloadOutcome = {
      url: input.url,
      source: input.tracks[0]?.source ?? "qobuz",
      mediaType: "playlist",
      id: input.name,
      status: failed > 0 ? "failed" : "done",
      files: results.flatMap((result) => result.files),
      error: failed > 0 ? `${failed}/${results.length} tracks failed` : null,
    };
    return outcome;
  });

const downloadById = (input: {
  readonly config: StreamripConfig;
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly id: string;
  readonly quality?: number;
}): Program<DownloadOutcome> =>
  Effect.gen(function* () {
    const db = yield* DownloadDb;
    const downloaded = yield* Effect.result(
      ripMedia({
        source: input.source,
        mediaType: input.mediaType,
        itemId: input.id,
        rawUrl: "",
        config: input.config,
        db,
        quality: input.quality,
      }),
    );
    if (Result.isSuccess(downloaded)) return downloaded.success;
    const outcome: DownloadOutcome = {
      ...failure(input.id, downloaded.failure),
      source: input.source,
      mediaType: input.mediaType,
      id: input.id,
    };
    return outcome;
  });

const downloadUrl = (input: {
  readonly config: StreamripConfig;
  readonly context: PluginContext;
  readonly url: string;
  readonly quality?: number;
  readonly source?: Source;
  readonly fallbackSource?: Source;
}): Program<DownloadOutcome> =>
  Effect.gen(function* () {
    const url = input.url;
    const config = input.config;
    if (isLastfmUrl(url)) {
      input.context.log(`Resolving last.fm playlist: ${url}`);
      const resolution = yield* Effect.result(
        lastfmToDownloadIds({
          playlistUrl: url,
          config,
          searchSource: input.source,
          fallbackSource: input.fallbackSource,
        }),
      );
      if (Result.isFailure(resolution)) return failure(url, resolution.failure);
      const resolved = resolution.success;
      if (resolved.tracks.length === 0) {
        const outcome: DownloadOutcome = {
          ...failure(url, "No last.fm tracks resolved"),
          source: input.source ?? "qobuz",
          mediaType: "playlist",
          id: resolved.name,
        };
        return outcome;
      }
      return yield* downloadTrackList({
        config,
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
    const resolution = yield* resolveParsedUrl({ parsed, config });
    if (!resolution.ok) return failure(url, resolution.error);
    const resolved = resolution.parsed;
    input.context.log(
      `Downloading ${resolved.mediaType} ${resolved.itemId} from ${resolved.source}`,
    );
    return yield* downloadById({
      config,
      source: resolved.source,
      mediaType: resolved.mediaType,
      id: resolved.itemId,
      quality: input.quality,
    });
  });

const downloadAll = (input: {
  readonly config: StreamripConfig;
  readonly context: PluginContext;
  readonly urls: ReadonlyArray<string>;
  readonly quality?: number;
  readonly source?: Source;
  readonly fallbackSource?: Source;
}): Program<DownloadOutcome | { readonly results: ReadonlyArray<DownloadOutcome> } | null> =>
  Effect.gen(function* () {
    const results: Array<DownloadOutcome> = [];
    for (const url of input.urls) {
      const outcome = yield* downloadUrl({
        config: input.config,
        context: input.context,
        url,
        quality: input.quality,
        source: input.source,
        fallbackSource: input.fallbackSource,
      });
      results.push(outcome);
    }
    input.context.log(
      `Download finished: ${
        results.filter((result) => result.status === "done").length
      }/${results.length} done`,
    );
    return input.urls.length === 1 ? (results[0] ?? null) : { results };
  });

const downloadAction: PluginActionHandler = (input, context) => {
  const parsed = parse(DownloadInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { url?, urls?, quality?, codec?, source?, fallbackSource? }" };
  }
  const urls = [...(parsed.urls ?? []), ...(parsed.url === undefined ? [] : [parsed.url])];
  if (urls.length === 0) return { error: "Missing url in input" };
  return withServices({
    context,
    build: (config) =>
      downloadAll({
        config: withCodec(config, parsed.codec),
        context,
        urls,
        quality: parsed.quality,
        source: parsed.source,
        fallbackSource: parsed.fallbackSource,
      }),
  });
};

const fileAction: PluginActionHandler = (input, context) => {
  const parsed = parse(FileInput, input);
  if (parsed === null) return { error: "Invalid input: { path?, urls? }" };
  return withServices({
    context,
    build: (config) =>
      Effect.gen(function* () {
        let urls = [...(parsed.urls ?? [])];
        if (parsed.path !== undefined) {
          const file = yield* readListFileEffect({
            path: parsed.path,
            downloadsFolder: config.downloadsFolder,
          });
          if ("error" in file) return { error: file.error };
          const entries = parseFileEntries(file.content);
          if (entries !== null) {
            context.log(`Detected json file. Loading ${entries.length} items from ${parsed.path}`);
            const results: Array<DownloadOutcome> = [];
            for (const entry of entries) {
              const outcome = yield* downloadById({
                config,
                source: entry.source,
                mediaType: entry.mediaType,
                id: entry.id,
              });
              results.push(outcome);
            }
            return results.length === 1 ? (results[0] ?? null) : { results };
          }
          urls = [...urls, ...urlLines(file.content)];
        }
        if (urls.length === 0) return { error: "No URLs to download" };
        const unique = [...new Set(urls)];
        if (unique.length < urls.length) {
          context.log(`Found ${urls.length - unique.length} repeated URLs`);
        }
        return yield* downloadAll({ config, context, urls: unique });
      }),
  });
};

const idAction: PluginActionHandler = (input, context) => {
  const parsed = parse(IdInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { source, mediaType, id, quality?, codec? }" };
  }
  return withServices({
    context,
    build: (config) =>
      downloadById({
        config: withCodec(config, parsed.codec),
        source: parsed.source,
        mediaType: parsed.mediaType,
        id: parsed.id,
        quality: parsed.quality,
      }),
  });
};

const searchAction: PluginActionHandler = (input, context) => {
  const parsed = parse(SearchInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { source, mediaType, query, limit? }" };
  }
  return withServices({
    context,
    build: (config) =>
      Effect.gen(function* () {
        const client = makeClient(parsed.source, config);
        const searched = yield* Effect.result(
          client.search({
            mediaType: parsed.mediaType,
            query: parsed.query,
            limit: parsed.limit ?? defaultSearchLimit,
          }),
        );
        if (Result.isFailure(searched)) {
          return { error: messageOf(searched.failure), results: [] };
        }
        return searchResultWithSource(parsed.source, searched.success);
      }),
  });
};

const resolveAction: PluginActionHandler = (input, context) => {
  const parsed = parse(ResolveInput, input);
  if (parsed === null) return { error: "Invalid input: { url }" };
  return withServices({
    context,
    build: (config) =>
      Effect.gen(function* () {
        const parsedUrl = parseUrl(parsed.url);
        if (parsedUrl === null) return { error: `Unable to parse URL: ${parsed.url}` };
        const resolved = yield* resolveParsedUrl({ parsed: parsedUrl, config });
        if (!resolved.ok) return { error: resolved.error };
        const metadata = yield* Effect.result(
          resolveMedia({
            source: resolved.parsed.source,
            mediaType: resolved.parsed.mediaType,
            itemId: resolved.parsed.itemId,
            config,
          }),
        );
        return {
          source: resolved.parsed.source,
          mediaType: resolved.parsed.mediaType,
          id: resolved.parsed.itemId,
          metadata: Result.isSuccess(metadata)
            ? metadata.success
            : { error: messageOf(metadata.failure) },
        };
      }),
  });
};

const lastfmAction: PluginActionHandler = (input, context) => {
  const parsed = parse(LastfmInput, input);
  if (parsed === null || !isLastfmUrl(parsed.url)) {
    return { error: "Input must be { url: <last.fm playlist URL>, source? }" };
  }
  return withServices({
    context,
    build: (config) =>
      Effect.gen(function* () {
        const resolved = yield* Effect.result(
          lastfmToDownloadIds({
            playlistUrl: parsed.url,
            config,
            searchSource: parsed.source,
            fallbackSource: parsed.fallbackSource,
          }),
        );
        if (Result.isFailure(resolved)) {
          return { error: messageOf(resolved.failure), url: parsed.url };
        }
        return resolved.success;
      }),
  });
};

const downloadedAction: PluginActionHandler = (_input, context) =>
  withServices({
    context,
    build: () =>
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        return yield* db.listDownloaded;
      }),
  });

const failedAction: PluginActionHandler = (_input, context) =>
  withServices({
    context,
    build: () =>
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        return yield* db.listFailed;
      }),
  });

const repairAction: PluginActionHandler = (_input, context) =>
  withServices({
    context,
    build: (config) =>
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        const listed = yield* db.listFailed;
        const results: Array<DownloadOutcome> = [];
        let repaired = 0;
        for (const item of listed) {
          const source = Option.getOrNull(Schema.decodeUnknownOption(Source)(item.source));
          const mediaType = Option.getOrNull(Schema.decodeUnknownOption(MediaType)(item.mediaType));
          if (source === null || mediaType === null) {
            results.push(
              replayFailure({
                id: item.id,
                reason: `Unsupported source or media type: ${item.source}/${item.mediaType}`,
              }),
            );
            continue;
          }
          if (!isProviderMediaId(item.id)) {
            results.push(
              replayFailure({
                id: item.id,
                source,
                mediaType,
                reason: `Refusing to replay "${item.id}": it is not a provider media id`,
              }),
            );
            continue;
          }
          const outcome = yield* downloadById({ config, source, mediaType, id: item.id });
          results.push(outcome);
          if (outcome.status !== "done" && outcome.status !== "skipped") continue;
          repaired += yield* db.removeFailed(item);
        }
        const remaining = yield* db.listFailed;
        return { repaired, remaining: remaining.length, results };
      }),
  });

const databaseAction: PluginActionHandler = (input, context) => {
  const parsed = parse(DatabaseInput, input);
  if (parsed === null) {
    return {
      error:
        "Invalid input: { op: list|clear-downloads|clear-failed|remove-failed, source?, mediaType?, id? }",
    };
  }
  return withServices({
    context,
    build: () =>
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        switch (parsed.op) {
          case "list": {
            const downloads = yield* db.listDownloaded;
            const failed = yield* db.listFailed;
            const quarantined = yield* db.listQuarantined;
            return { downloads, failed, quarantined };
          }
          case "clear-downloads": {
            yield* db.clearDownloaded;
            return { cleared: true };
          }
          case "clear-failed": {
            yield* db.clearFailed;
            return { cleared: true };
          }
          case "remove-failed": {
            if (
              parsed.source === undefined ||
              parsed.mediaType === undefined ||
              parsed.id === undefined
            ) {
              return { error: "remove-failed requires source, mediaType and id" };
            }
            const removed = yield* db.removeFailed({
              source: parsed.source,
              mediaType: parsed.mediaType,
              id: parsed.id,
            });
            return { removed };
          }
        }
      }),
  });
};

const sourcesAction: PluginActionHandler = (_input, context) =>
  withServices({
    context,
    build: (config) =>
      Effect.gen(function* () {
        const registry = yield* ClientRegistry;
        const status = yield* registry.loginStatus;
        return { sources: status, config: redactConfig(config) };
      }),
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

const loginAction: PluginActionHandler = (input, context) => {
  const parsed = parse(LoginInput, input);
  if (parsed === null) return { error: "Invalid input: { source, credentials? }" };
  return withServices({
    context,
    build: (current) =>
      Effect.gen(function* () {
        const candidate = decodeConfigResult(
          withCredentials(current, { ...current }, parsed.credentials ?? {}),
          current.downloadsFolder,
        );
        if (!candidate.ok) return { error: `Invalid config: ${candidate.message}` };
        const loggedIn = yield* Effect.result(
          makeClient(parsed.source, candidate.config).isLoggedIn,
        );
        if (Result.isFailure(loggedIn)) return { error: messageOf(loggedIn.failure) };
        if (!loggedIn.success) {
          return {
            source: parsed.source,
            loggedIn: false,
            error: `${parsed.source} refused the credentials`,
          };
        }
        if (parsed.credentials !== undefined) {
          yield* writeConfig({ context, value: { config: candidate.config } });
          context.log(`Stored ${parsed.source} credentials`);
        }
        return { source: parsed.source, loggedIn: true };
      }),
  });
};

const configAction: PluginActionHandler = (input, context) => {
  if (input === null || input === undefined) {
    return withConfig({
      context,
      build: (current) => Effect.succeed({ config: redactConfig(current) }),
    });
  }
  const parsed = parse(ConfigInput, input);
  if (parsed === null) {
    return { error: "Invalid input: { credentials?, quality?, downloadsFolder?, patch? }" };
  }
  return withConfig({
    context,
    build: (current) =>
      Effect.gen(function* () {
        const merged = withCredentials(
          current,
          { ...current, ...parsed.patch },
          parsed.credentials ?? {},
        );
        if (parsed.quality !== undefined) merged["defaultQuality"] = parsed.quality;
        if (parsed.downloadsFolder !== undefined)
          merged["downloadsFolder"] = parsed.downloadsFolder;

        const decoded = decodeConfigResult(
          merged,
          parsed.downloadsFolder ?? current.downloadsFolder,
        );
        if (!decoded.ok) return { error: `Invalid config: ${decoded.message}` };
        yield* writeConfig({ context, value: { config: decoded.config } });
        context.log("Streamrip config updated");
        return { config: redactConfig(decoded.config) };
      }),
  });
};

const plugin = {
  actions: {
    download: downloadAction,
    file: fileAction,
    id: idAction,
    search: searchAction,
    resolve: resolveAction,
    lastfm: lastfmAction,
    downloaded: downloadedAction,
    failed: failedAction,
    repair: repairAction,
    database: databaseAction,
    sources: sourcesAction,
    config: configAction,
    login: loginAction,
  },
} satisfies PluginModule;

export default plugin;
