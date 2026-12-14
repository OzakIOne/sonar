import { Effect, Predicate, Ref, Schema, TxSemaphore } from "effect";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { makeClient, type SourceClient } from "./clients.ts";
import { effectiveQuality } from "./config.ts";
import { asJsonObject } from "./json.ts";
import type { DownloadDbError, DownloadDbShape, DownloadKey } from "./database.ts";
import { downloadArtwork, removeArtworkTempDir } from "./artwork.ts";
import { convertFile } from "./converter.ts";
import { tagFile } from "./tagger.ts";
import { HttpClient } from "./http-client.ts";
import {
  cleanFilepath,
  cleanFilename,
  formatFolderPath,
  formatTrackPath,
  truncatePath,
} from "./filepath-utils.ts";
import type {
  AlbumMetadata,
  DownloadResult,
  MediaType,
  PlaylistMetadata,
  Source,
  StreamripConfig,
  TrackMetadata,
} from "./types.ts";

export class MediaError extends Schema.TaggedError<MediaError, { readonly brand: unique symbol }>()(
  "MediaError",
  {
    message: Schema.String,
  },
) {}

type Db = DownloadDbShape;
type Ctx = HttpClient;
type RipEffect<A> = Effect.Effect<A, MediaError | DownloadDbError, Ctx>;

const trackKey = (source: Source, id: string): DownloadKey => ({
  source,
  mediaType: "track",
  id,
});

const failedDownloadResult = <E>(input: {
  readonly url: string;
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly id: string;
  readonly error: E;
}): DownloadResult => ({
  url: input.url,
  source: input.source,
  mediaType: input.mediaType,
  id: input.id,
  status: "failed",
  files: [],
  error: input.error instanceof MediaError ? input.error.message : String(input.error),
});

interface RipState {
  readonly tempDirs: Array<string>;
  readonly downloadPermits: TxSemaphore.TxSemaphore;
}

const EXTRA_RE = /(anniversary|deluxe|live|collector|demo|expanded|remix)/i;
const REMASTER_RE = /(re)?master(ed)?/i;
const ESSENCE_RE = /^([^\u0028\u0029\u005B\u005D]+)/;
const RESOLVE_CHUNK_SIZE = 10;

const readArtistName = (response: Schema.Json): string | null => {
  const name = asJsonObject(response)?.["name"];
  return Predicate.isString(name) ? name : null;
};

const extensionOf = (path: string): string => extname(path).slice(1);

const partialPath = (path: string): string => {
  const extension = extname(path);
  return `${path.slice(0, path.length - extension.length)}.part${extension}`;
};

const messageOf = <E>(error: E): string => (error instanceof Error ? error.message : String(error));

const PARTIAL_FILE_RE = /\.part\.[^/]+$/;
const NO_STALE_FILES: ReadonlyArray<string> = [];

const ensureFolder = (path: string): Effect.Effect<void, MediaError> =>
  Effect.tryPromise({
    try: () => mkdir(path, { recursive: true }),
    catch: (error) => new MediaError({ message: `Failed to create ${path}: ${messageOf(error)}` }),
  }).pipe(Effect.asVoid);

const discardStagedFile = (path: string): Effect.Effect<void> =>
  Effect.tryPromise({
    try: () => rm(path, { force: true }),
    catch: (error) => new MediaError({ message: `Failed to remove ${path}: ${messageOf(error)}` }),
  }).pipe(
    Effect.asVoid,
    Effect.catch((error) => Effect.logWarning("media.staged_file_removal_failed", error.message)),
  );

const listStalePartials = (folder: string): Effect.Effect<ReadonlyArray<string>, MediaError> =>
  Effect.gen(function* () {
    const entries = yield* Effect.tryPromise({
      try: () => readdir(folder, { withFileTypes: true }),
      catch: (error) =>
        new MediaError({ message: `Failed to list ${folder}: ${messageOf(error)}` }),
    });
    const stale: Array<string> = [];
    for (const entry of entries) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        stale.push(
          ...(yield* listStalePartials(path).pipe(
            Effect.catch(() => Effect.succeed(NO_STALE_FILES)),
          )),
        );
        continue;
      }
      if (PARTIAL_FILE_RE.test(entry.name)) stale.push(path);
    }
    return stale;
  });

export const sweepStalePartials = (folder: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const stale = yield* listStalePartials(folder).pipe(
      Effect.catch((error) =>
        Effect.logWarning("media.partial_sweep_failed", error.message).pipe(
          Effect.as(NO_STALE_FILES),
        ),
      ),
    );
    if (stale.length === 0) return;
    yield* Effect.forEach(stale, discardStagedFile, { concurrency: 1 });
    yield* Effect.logInfo(
      "media.partial_sweep",
      `removed ${stale.length} leftover .part files from ${folder}`,
    );
  });

const failedResult = <E>(input: {
  readonly url: string;
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly id: string;
  readonly error: E;
}): DownloadResult => ({
  url: input.url,
  source: input.source,
  mediaType: input.mediaType,
  id: input.id,
  status: "failed",
  files: [],
  error: input.error instanceof MediaError ? input.error.message : String(input.error),
});

const aggregateStatus = (failedCount: number): DownloadResult["status"] =>
  failedCount > 0 ? "failed" : "done";

const receivedBytes = (path: string): Effect.Effect<number, MediaError> =>
  Effect.tryPromise({
    try: () => stat(path).then((stats) => stats.size),
    catch: (error) => new MediaError({ message: `Failed to read ${path}: ${messageOf(error)}` }),
  });

const discardStagedFiles = (paths: ReadonlyArray<string>): Effect.Effect<void> =>
  Effect.forEach(paths, discardStagedFile, { concurrency: 1 }).pipe(Effect.asVoid);

const downloadToFinalPath = (input: {
  readonly url: string;
  readonly path: string;
}): Effect.Effect<void, MediaError, Ctx> => {
  const stagedPath = partialPath(input.path);
  return Effect.gen(function* () {
    const client = yield* HttpClient;
    yield* client.downloadToFile({ url: input.url, path: stagedPath }).pipe(
      Effect.mapError(
        (error) =>
          new MediaError({ message: `Download failed for ${input.url}: ${error.message}` }),
      ),
      Effect.asVoid,
    );
    yield* Effect.tryPromise({
      try: () => rename(stagedPath, input.path),
      catch: (error) =>
        new MediaError({
          message: `Failed to move ${stagedPath} to ${input.path}: ${messageOf(error)}`,
        }),
    });
  }).pipe(Effect.ensuring(discardStagedFile(stagedPath)));
};

const buildFolderPath = (input: {
  readonly config: StreamripConfig;
  readonly source: Source;
  readonly album: AlbumMetadata;
}): string => {
  const config = input.config;
  const source = input.source;
  const album = input.album;
  let parent = config.downloadsFolder;
  if (config.sourceSubdirectories) {
    parent = join(parent, source.charAt(0).toUpperCase() + source.slice(1));
  }
  const formatted = formatFolderPath(config.filepaths.folderFormat, {
    albumartist: album.albumartist,
    title: album.album,
    year: album.year,
    bitDepth: album.info.bitDepth,
    samplingRate: album.info.samplingRate,
    container: album.info.container,
    id: album.info.id,
    albumcomposer: album.albumcomposer,
  });
  return join(parent, cleanFilepath(formatted, config.filepaths.restrictCharacters));
};

const buildTrackPath = (input: {
  readonly folder: string;
  readonly config: StreamripConfig;
  readonly track: TrackMetadata;
  readonly extension: string;
}): string => {
  const config = input.config;
  const track = input.track;
  const formatted = formatTrackPath(config.filepaths.trackFormat, {
    id: track.info.id,
    tracknumber: track.tracknumber,
    artist: track.artist,
    albumartist: track.album.albumartist,
    composer: track.composer,
    title: track.title,
    albumcomposer: track.album.albumcomposer,
    explicit: track.info.explicit,
  });
  let name = cleanFilename(formatted, config.filepaths.restrictCharacters);
  name = truncatePath(name, config.filepaths.truncateTo);
  return join(input.folder, `${name}.${input.extension}`);
};

const downloadSingleTrack = (input: {
  readonly client: SourceClient;
  readonly config: StreamripConfig;
  readonly db: Db;
  readonly state: RipState;
  readonly trackId: string;
  readonly quality: number;
  readonly rawUrl?: string;
  readonly albumOverride?: AlbumMetadata;
  readonly playlistName?: string;
  readonly playlistPosition?: number;
  readonly folderOverride?: string;
  readonly artworkOverride?: { readonly embedPath: string | null };
  readonly forPlaylist?: boolean;
  readonly fromAlbum?: boolean;
}): RipEffect<DownloadResult> =>
  Effect.gen(function* () {
    const { client, config, db, trackId, quality } = input;
    const rawUrl = input.rawUrl ?? "";

    const alreadyDownloaded = yield* db.isDownloaded(trackKey(client.source, trackId));
    if (alreadyDownloaded) {
      const skipped: DownloadResult = {
        url: rawUrl,
        source: client.source,
        mediaType: "track",
        id: trackId,
        status: "skipped",
        files: [],
        error: null,
      };
      return skipped;
    }

    let trackMeta = yield* client
      .getTrackMetadata(trackId, input.albumOverride)
      .pipe(
        Effect.mapError(
          (e) => new MediaError({ message: `Failed to get track metadata: ${e.message}` }),
        ),
      );

    if (input.playlistName !== undefined && config.metadata.setPlaylistToAlbum) {
      trackMeta = { ...trackMeta, album: { ...trackMeta.album, album: input.playlistName } };
    }
    if (input.playlistPosition !== undefined && config.metadata.renumberPlaylistTracks) {
      trackMeta = { ...trackMeta, tracknumber: input.playlistPosition };
    }

    const folder =
      input.folderOverride ??
      (config.filepaths.addSinglesToFolder
        ? buildFolderPath({ config, source: client.source, album: trackMeta.album })
        : config.downloadsFolder);

    yield* ensureFolder(folder);

    const artwork =
      input.artworkOverride === undefined
        ? yield* downloadArtwork({
            folder,
            covers: trackMeta.album.covers,
            config: config.artwork,
            forPlaylist: input.forPlaylist === true,
          })
        : { embedPath: input.artworkOverride.embedPath, tempDir: null };
    if (artwork.tempDir !== null) input.state.tempDirs.push(artwork.tempDir);

    const downloadable = yield* client
      .getDownloadable(trackId, quality)
      .pipe(
        Effect.mapError(
          (e) => new MediaError({ message: `Failed to get downloadable: ${e.message}` }),
        ),
      );

    const discFolder =
      input.fromAlbum === true && config.discSubdirectories && trackMeta.album.disctotal > 1
        ? join(folder, `Disc ${trackMeta.discnumber}`)
        : folder;
    yield* ensureFolder(discFolder);

    const downloadPath = partialPath(
      buildTrackPath({
        folder: discFolder,
        config,
        track: trackMeta,
        extension: downloadable.extension,
      }),
    );
    const stagedPaths = yield* Ref.make<ReadonlyArray<string>>([downloadPath]);

    const finalPath = yield* Effect.gen(function* () {
      yield* TxSemaphore.withPermit(
        input.state.downloadPermits,
        downloadable.download(downloadPath).pipe(
          Effect.mapError(
            (e) => new MediaError({ message: `Download failed for ${downloadPath}: ${e.message}` }),
          ),
          Effect.retry({ times: 1 }),
        ),
      );

      const announced = yield* downloadable.size.pipe(
        Effect.catch((error) =>
          Effect.logWarning(
            "media.size_unavailable",
            `could not read the announced size of ${trackId}: ${messageOf(error)}`,
          ).pipe(Effect.as(0)),
        ),
      );
      const received = yield* receivedBytes(downloadPath);
      const sizeMismatch =
        announced > 0 && received !== announced
          ? new MediaError({
              message: `Truncated download for ${trackId}: received ${received} bytes, expected ${announced} bytes`,
            })
          : null;
      if (sizeMismatch !== null) {
        yield* Effect.logWarning("media.size_mismatch", sizeMismatch.message);
      }

      const stagedPath = config.conversion.enabled
        ? yield* convertFile({
            filename: downloadPath,
            codec: config.conversion.codec,
            samplingRate: config.conversion.samplingRate,
            bitDepth: config.conversion.bitDepth,
            removeSource: false,
          }).pipe(
            Effect.mapError(
              (e) =>
                new MediaError({ message: `Conversion failed for ${downloadPath}: ${e.message}` }),
            ),
            Effect.tap((converted) => Ref.update(stagedPaths, (paths) => [...paths, converted])),
          )
        : downloadPath;

      const destination = buildTrackPath({
        folder: discFolder,
        config,
        track: trackMeta,
        extension: extensionOf(stagedPath),
      });

      yield* tagFile({
        path: stagedPath,
        meta: trackMeta,
        coverPath: artwork.embedPath,
        exclude: config.metadata.exclude,
      }).pipe(
        Effect.mapError(
          (e) => new MediaError({ message: `Tagging failed for ${stagedPath}: ${e.message}` }),
        ),
      );

      if (sizeMismatch !== null) return yield* Effect.fail(sizeMismatch);

      yield* Effect.tryPromise({
        try: () => rename(stagedPath, destination),
        catch: (error) =>
          new MediaError({
            message: `Failed to move ${stagedPath} to ${destination}: ${messageOf(error)}`,
          }),
      });

      return destination;
    }).pipe(
      Effect.ensuring(Effect.flatMap(Ref.get(stagedPaths), (paths) => discardStagedFiles(paths))),
    );

    yield* db.markDownloaded(trackKey(client.source, trackId));

    const done: DownloadResult = {
      url: rawUrl,
      source: client.source,
      mediaType: "track",
      id: trackId,
      status: "done",
      files: [finalPath],
      error: null,
    };
    return done;
  });

const downloadAlbum = (input: {
  readonly client: SourceClient;
  readonly config: StreamripConfig;
  readonly db: Db;
  readonly state: RipState;
  readonly albumId: string;
  readonly quality: number;
  readonly rawUrl?: string;
}): RipEffect<DownloadResult> =>
  Effect.gen(function* () {
    const { client, config, db, state, albumId, quality } = input;
    const rawUrl = input.rawUrl ?? "";

    const albumMeta = yield* client
      .getAlbumMetadata(albumId)
      .pipe(
        Effect.mapError(
          (e) => new MediaError({ message: `Failed to get album metadata: ${e.message}` }),
        ),
      );

    const folder = buildFolderPath({ config, source: client.source, album: albumMeta });
    yield* ensureFolder(folder);

    const artwork = yield* downloadArtwork({
      folder,
      covers: albumMeta.covers,
      config: config.artwork,
    });
    if (artwork.tempDir !== null) input.state.tempDirs.push(artwork.tempDir);

    const downloadBooklets = config.qobuz?.downloadBooklets === true && client.source === "qobuz";
    if (downloadBooklets && albumMeta.booklets.length > 0) {
      for (const booklet of albumMeta.booklets) {
        const bookletPath = join(
          folder,
          booklet.name.endsWith(".pdf") ? booklet.name : `${booklet.name}.pdf`,
        );
        yield* downloadToFinalPath({ url: booklet.url, path: bookletPath });
      }
    }

    const trackIds = yield* client
      .getAlbumTrackIds(albumId)
      .pipe(
        Effect.mapError(
          (e) => new MediaError({ message: `Failed to get track IDs: ${e.message}` }),
        ),
      );

    const downloadTrack = (trackId: string): RipEffect<DownloadResult> =>
      downloadSingleTrack({
        client,
        config,
        db,
        state,
        trackId,
        quality,
        rawUrl,
        albumOverride: albumMeta,
        artworkOverride: { embedPath: artwork.embedPath },
        folderOverride: folder,
        fromAlbum: true,
      }).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* db.markFailed(trackKey(client.source, trackId));
            return failedResult({
              url: rawUrl,
              source: client.source,
              mediaType: "track",
              id: trackId,
              error,
            });
          }),
        ),
      );

    const results = config.concurrency
      ? yield* Effect.forEach(trackIds, downloadTrack, { concurrency: config.maxConnections })
      : yield* Effect.forEach(trackIds, downloadTrack, { concurrency: 1 });

    const failedCount = results.filter((r) => r.status === "failed").length;
    return {
      url: rawUrl,
      source: client.source,
      mediaType: "album",
      id: albumId,
      status: aggregateStatus(failedCount),
      files: results.flatMap((r) => r.files),
      error: failedCount > 0 ? `${failedCount}/${results.length} tracks failed` : null,
    };
  });

const downloadPlaylist = (input: {
  readonly client: SourceClient;
  readonly config: StreamripConfig;
  readonly db: Db;
  readonly state: RipState;
  readonly playlistId: string;
  readonly quality: number;
  readonly rawUrl?: string;
}): RipEffect<DownloadResult> =>
  Effect.gen(function* () {
    const { client, config, db, state, playlistId, quality } = input;
    const rawUrl = input.rawUrl ?? "";

    const playlistMeta = yield* client
      .getPlaylistMetadata(playlistId)
      .pipe(
        Effect.mapError(
          (e) => new MediaError({ message: `Failed to get playlist metadata: ${e.message}` }),
        ),
      );

    const folder = join(config.downloadsFolder, cleanFilepath(playlistMeta.name));
    yield* ensureFolder(folder);

    const downloadTrack = (trackId: string, position: number): RipEffect<DownloadResult> =>
      downloadSingleTrack({
        client,
        config,
        db,
        state,
        trackId,
        quality,
        rawUrl,
        playlistName: playlistMeta.name,
        playlistPosition: position,
        folderOverride: folder,
        forPlaylist: true,
      }).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* db.markFailed(trackKey(client.source, trackId));
            return failedResult({
              url: rawUrl,
              source: client.source,
              mediaType: "track",
              id: trackId,
              error,
            });
          }),
        ),
      );

    const trackEntries = playlistMeta.trackIds.map((id, i) => ({ id, position: i + 1 }));
    const results = config.concurrency
      ? yield* Effect.forEach(trackEntries, (entry) => downloadTrack(entry.id, entry.position), {
          concurrency: config.maxConnections,
        })
      : yield* Effect.forEach(trackEntries, (entry) => downloadTrack(entry.id, entry.position), {
          concurrency: 1,
        });

    const failedCount = results.filter((r) => r.status === "failed").length;
    return {
      url: rawUrl,
      source: client.source,
      mediaType: "playlist",
      id: playlistId,
      status: aggregateStatus(failedCount),
      files: results.flatMap((r) => r.files),
      error: failedCount > 0 ? `${failedCount}/${results.length} tracks failed` : null,
    };
  });

const filterAlbums = (input: {
  readonly albums: ReadonlyArray<{
    id: string;
    title: string;
    albumartist: string;
    explicit: boolean;
    samplingRate: number | null;
    bitDepth: number | null;
    trackCount: number;
  }>;
  readonly filters: {
    extras: boolean;
    repeats: boolean;
    nonAlbums: boolean;
    features: boolean;
    nonStudioAlbums: boolean;
    nonRemaster: boolean;
  };
  readonly artistName: string;
}): ReadonlyArray<{
  id: string;
  title: string;
  albumartist: string;
  explicit: boolean;
  samplingRate: number | null;
  bitDepth: number | null;
  trackCount: number;
}> => {
  const filters = input.filters;
  const artistName = input.artistName;
  let result = [...input.albums];

  if (filters.repeats) {
    const groups = new Map<string, typeof result>();
    for (const album of result) {
      const essence =
        ESSENCE_RE.exec(album.title)?.[1]?.trim().toLowerCase() ?? album.title.toLowerCase();
      const existing = groups.get(essence) ?? [];
      existing.push(album);
      groups.set(essence, existing);
    }
    result = [...groups.values()]
      .map((group) => {
        const sorted = [...group].sort((a, b) => {
          if ((b.bitDepth ?? 0) !== (a.bitDepth ?? 0)) return (b.bitDepth ?? 0) - (a.bitDepth ?? 0);
          if ((b.samplingRate ?? 0) !== (a.samplingRate ?? 0))
            return (b.samplingRate ?? 0) - (a.samplingRate ?? 0);
          if (a.explicit !== b.explicit) return a.explicit ? -1 : 1;
          return 0;
        });
        return sorted[0];
      })
      .filter((a): a is NonNullable<typeof a> => a !== undefined);
  }
  if (filters.extras) {
    result = result.filter((a) => !EXTRA_RE.test(a.title));
  }
  if (filters.features) {
    result = result.filter((a) => a.albumartist === artistName);
  }
  if (filters.nonStudioAlbums) {
    result = result.filter((a) => a.albumartist !== "Various Artists" && !EXTRA_RE.test(a.title));
  }
  if (filters.nonRemaster) {
    result = result.filter((a) => !REMASTER_RE.test(a.title));
  }
  if (filters.nonAlbums) {
    result = result.filter((a) => a.trackCount > 1);
  }
  return result;
};

const downloadDiscography = (input: {
  readonly client: SourceClient;
  readonly config: StreamripConfig;
  readonly db: Db;
  readonly state: RipState;
  readonly itemId: string;
  readonly mediaType: "artist" | "label";
  readonly quality: number;
  readonly rawUrl?: string;
}): RipEffect<DownloadResult> =>
  Effect.gen(function* () {
    const { client, config, db, state, itemId, mediaType, quality } = input;
    const rawUrl = input.rawUrl ?? "";

    const albumIds =
      mediaType === "artist"
        ? yield* client
            .getArtistAlbumIds(itemId)
            .pipe(
              Effect.mapError(
                (e) => new MediaError({ message: `Failed to get artist albums: ${e.message}` }),
              ),
            )
        : yield* client
            .getLabelAlbumIds(itemId)
            .pipe(
              Effect.mapError(
                (e) => new MediaError({ message: `Failed to get label albums: ${e.message}` }),
              ),
            );

    let filteredIds = albumIds;
    const anyFilterActive = Object.values(config.filters).some(Boolean);
    if (mediaType === "artist" && anyFilterActive) {
      const albumDetails = yield* Effect.forEach(
        albumIds,
        (albumId) =>
          client.getAlbumMetadata(albumId).pipe(
            Effect.map((meta) => ({
              id: albumId,
              title: meta.album,
              albumartist: meta.albumartist,
              explicit: meta.info.explicit,
              samplingRate: meta.info.samplingRate,
              bitDepth: meta.info.bitDepth,
              trackCount: meta.tracktotal,
            })),
            Effect.mapError(
              (e) =>
                new MediaError({
                  message: `Failed to get metadata for album ${albumId}: ${e.message}`,
                }),
            ),
          ),
        { concurrency: RESOLVE_CHUNK_SIZE },
      );
      const artistName = yield* client.getMetadata(itemId, "artist").pipe(
        Effect.mapError(
          (e) => new MediaError({ message: `Failed to get artist metadata: ${e.message}` }),
        ),
        Effect.flatMap((response) => {
          const name = readArtistName(response);
          return name === null
            ? Effect.fail(new MediaError({ message: "Artist metadata has no name" }))
            : Effect.succeed(name);
        }),
      );
      const filtered = filterAlbums({ albums: albumDetails, filters: config.filters, artistName });
      filteredIds = filtered.map((a) => a.id);
    }

    const downloadOne = (albumId: string) =>
      downloadAlbum({
        client,
        config,
        db,
        state,
        albumId,
        quality,
        rawUrl,
      }).pipe(
        Effect.catch((error) =>
          Effect.succeed(
            failedDownloadResult({
              url: rawUrl,
              source: client.source,
              mediaType: "album",
              id: albumId,
              error,
            }),
          ),
        ),
      );

    const results = config.concurrency
      ? yield* Effect.forEach(filteredIds, downloadOne, {
          concurrency: Math.min(config.maxConnections, 5),
        })
      : yield* Effect.forEach(filteredIds, downloadOne, { concurrency: 1 });

    const failedCount = results.filter((r) => r.status === "failed").length;
    return {
      url: rawUrl,
      source: client.source,
      mediaType,
      id: itemId,
      status: failedCount > 0 ? "failed" : "done",
      files: results.flatMap((r) => r.files),
      error: failedCount > 0 ? `${failedCount}/${results.length} albums failed` : null,
    };
  });

export const ripMedia = (input: {
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly itemId: string;
  readonly rawUrl: string;
  readonly config: StreamripConfig;
  readonly db: Db;
  readonly quality?: number;
  readonly playlistName?: string;
  readonly playlistPosition?: number;
  readonly folderOverride?: string;
}): RipEffect<DownloadResult> =>
  Effect.gen(function* () {
    const client = makeClient(input.source, input.config);
    const quality = effectiveQuality({
      config: input.config,
      source: input.source,
      override: input.quality,
    });
    yield* sweepStalePartials(input.config.downloadsFolder);
    const state: RipState = {
      tempDirs: [],
      downloadPermits: yield* TxSemaphore.make(Math.max(1, input.config.maxConnections)),
    };

    return yield* Effect.gen(function* () {
      switch (input.mediaType) {
        case "track":
          return yield* downloadSingleTrack({
            client,
            config: input.config,
            db: input.db,
            state,
            trackId: input.itemId,
            quality,
            rawUrl: input.rawUrl,
            ...(input.playlistName === undefined ? {} : { playlistName: input.playlistName }),
            ...(input.playlistPosition === undefined
              ? {}
              : { playlistPosition: input.playlistPosition }),
            ...(input.folderOverride === undefined ? {} : { folderOverride: input.folderOverride }),
            ...(input.playlistName === undefined ? {} : { forPlaylist: true }),
          }).pipe(
            Effect.catch((error) =>
              Effect.gen(function* () {
                yield* input.db.markFailed(trackKey(input.source, input.itemId));
                return failedDownloadResult({
                  url: input.rawUrl,
                  source: input.source,
                  mediaType: "track",
                  id: input.itemId,
                  error,
                });
              }),
            ),
          );
        case "album":
          return yield* downloadAlbum({
            client,
            config: input.config,
            db: input.db,
            state,
            albumId: input.itemId,
            quality,
            rawUrl: input.rawUrl,
          });
        case "playlist":
          return yield* downloadPlaylist({
            client,
            config: input.config,
            db: input.db,
            state,
            playlistId: input.itemId,
            quality,
            rawUrl: input.rawUrl,
          });
        case "artist":
        case "label":
          return yield* downloadDiscography({
            client,
            config: input.config,
            db: input.db,
            state,
            itemId: input.itemId,
            mediaType: input.mediaType,
            quality,
            rawUrl: input.rawUrl,
          });
      }
    }).pipe(
      Effect.ensuring(
        Effect.suspend(() =>
          state.tempDirs.length === 0
            ? Effect.void
            : Effect.forEach(state.tempDirs, removeArtworkTempDir).pipe(Effect.asVoid),
        ),
      ),
    );
  });

export const resolveMedia = (input: {
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly itemId: string;
  readonly config: StreamripConfig;
}): Effect.Effect<
  TrackMetadata | AlbumMetadata | PlaylistMetadata | ReadonlyArray<string>,
  Error,
  Ctx
> => {
  const client = makeClient(input.source, input.config);
  switch (input.mediaType) {
    case "track":
      return client.getTrackMetadata(input.itemId).pipe(Effect.mapError((e) => e));
    case "album":
      return client.getAlbumMetadata(input.itemId).pipe(Effect.mapError((e) => e));
    case "playlist":
      return client.getPlaylistMetadata(input.itemId).pipe(Effect.mapError((e) => e));
    case "artist":
      return client.getArtistAlbumIds(input.itemId).pipe(Effect.mapError((e) => e));
    case "label":
      return client.getLabelAlbumIds(input.itemId).pipe(Effect.mapError((e) => e));
  }
};
