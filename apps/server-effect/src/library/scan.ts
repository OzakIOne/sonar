import { access, copyFile, link, mkdir, readdir, rename, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { TRACK_FORMATS, type TrackFormat } from "@sonar/contract/domain";
import { Effect, FileSystem, Result, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { ServerConfig } from "../auth/server-config.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import { storeCover } from "../media/service.ts";
import * as library from "../repositories/library.ts";
import { recomputeFederationAvailability } from "../repositories/federation-peers.ts";
import { probeAudioWithHash, type TrackProbe } from "./metadata.ts";
import { effectiveLibraryPaths } from "./library-paths.ts";
import { isInside, managedTrackPath } from "./paths.ts";
import { scanVideos, type VideoScanSummary } from "./video-scan.ts";

export class ScanError extends Schema.TaggedError<ScanError, { readonly brand: unique symbol }>()(
  "ScanError",
  {
    message: Schema.String,
    path: Schema.String,
  },
) {}

export interface ScanSummary {
  readonly jobId: string;
  readonly timings: {
    readonly walkMillis: number;
    readonly planMillis: number;
    readonly probeMillis: number;
    readonly persistMillis: number;
    readonly missingMillis: number;
    readonly totalMillis: number;
  };
  readonly scanned: number;
  readonly added: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly duplicates: number;
  readonly missing: number;
  readonly restored: number;
  readonly loudnessPending: number;
  readonly videos: VideoScanSummary;
}

interface DiscoveredFile {
  readonly file: string;
  readonly format: TrackFormat;
  readonly inPlace: boolean;
}

interface PlanCandidate {
  readonly file: string;
  readonly size: number;
  readonly mtime: number;
  readonly previous: library.ExistingTrack | undefined;
  readonly format: TrackFormat;
  readonly inPlace: boolean;
}

interface PreparedItem extends PlanCandidate {
  readonly probe: TrackProbe;
  readonly contentHash: string;
}

interface PlannedWrite {
  readonly item: PreparedItem;
  readonly trackId: string;
  readonly target: string;
  readonly primaryArtistId: string;
  readonly artistIds: ReadonlyArray<string>;
  readonly albumId: string;
}

const BATCH_SIZE = 256;
const WALK_CONCURRENCY = 16;
const STAT_CONCURRENCY = 64;
const PROBE_CONCURRENCY = 32;
const LINK_CONCURRENCY = 16;

const formatMap = new Map<string, TrackFormat>(TRACK_FORMATS.map((format) => [format, format]));

const formatOf = (path: string): TrackFormat | null => {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = path.slice(dot + 1).toLowerCase();
  return formatMap.get(extension) ?? null;
};

const walkAudioFiles = (input: {
  readonly root: string;
  readonly inPlace: boolean;
}): Effect.Effect<ReadonlyArray<DiscoveredFile>> =>
  Effect.promise(async () => {
    const files: Array<DiscoveredFile> = [];
    const queue: Array<string> = [input.root];
    let index = 0;

    const worker = async (): Promise<void> => {
      for (;;) {
        const current = queue[index];
        if (current === undefined) return;
        index += 1;
        let entries;
        try {
          entries = await readdir(current, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (entry.isDirectory()) {
            queue.push(join(current, entry.name));
          } else if (entry.isFile()) {
            const format = formatOf(entry.name);
            if (format !== null) {
              files.push({ file: join(current, entry.name), format, inPlace: input.inPlace });
            }
          }
        }
      }
    };

    const workers = Array.from({ length: WALK_CONCURRENCY }, worker);
    await Promise.all(workers);
    return files;
  });

const pathExists = async (path: string): Promise<boolean> => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

const chooseAvailablePath = async (
  candidate: string,
  reservedTargets: Set<string>,
): Promise<string> => {
  let current = candidate;
  for (let attempt = 1; attempt <= 51; attempt += 1) {
    if (!reservedTargets.has(current) && !(await pathExists(current))) {
      reservedTargets.add(current);
      return current;
    }
    if (attempt > 50) {
      reservedTargets.add(current);
      return current;
    }
    const dot = candidate.lastIndexOf(".");
    const extension = dot >= 0 ? candidate.slice(dot) : "";
    const base = dot >= 0 ? candidate.slice(0, dot) : candidate;
    current = `${base} (${attempt})${extension}`;
  }
  reservedTargets.add(current);
  return current;
};

const linkOrCopyDirect = async (source: string, target: string): Promise<void> => {
  try {
    await link(source, target);
  } catch {
    await copyFile(source, target);
  }
};

const chunkArray = <A>(items: ReadonlyArray<A>, size: number): ReadonlyArray<ReadonlyArray<A>> => {
  const chunks: Array<ReadonlyArray<A>> = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

export const scanLibrary = (options: { readonly full?: boolean; readonly jobId?: string } = {}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig;
    const sql = yield* SqlClient.SqlClient;
    const jobId = options.jobId ?? (yield* library.startJob("scan"));

    const run = Effect.gen(function* () {
      const startedAt = performance.now();
      const paths = yield* effectiveLibraryPaths();
      yield* fs.makeDirectory(paths.inboxDir, { recursive: true });
      yield* fs.makeDirectory(paths.libraryDir, { recursive: true });
      const resolvedLibraryDir = resolve(paths.libraryDir);

      const walkStartedAt = performance.now();
      const roots = [
        { root: paths.inboxDir, inPlace: false },
        ...paths.folders.map((folder) => ({ root: folder, inPlace: true })),
      ];
      const files = (yield* Effect.forEach(roots, walkAudioFiles, {
        concurrency: "unbounded",
      })).flat();
      const walkMillis = Math.round(performance.now() - walkStartedAt);

      const planStartedAt = performance.now();
      const existing = yield* library.listTracksBySource;
      const bySource = new Map(existing.map((track) => [track.source_path, track]));
      const seen = new Set<string>(files.map((entry) => entry.file));

      const planned = yield* Effect.forEach(
        files,
        ({ file, format, inPlace }) =>
          Effect.tryPromise({
            try: async () => {
              const info = await stat(file);
              const size = info.size;
              const mtime = info.mtimeMs;
              const previous = bySource.get(file);
              if (
                options.full !== true &&
                previous !== undefined &&
                previous.source_mtime === mtime &&
                previous.source_size === size
              ) {
                return { kind: "unchanged" as const };
              }
              return {
                kind: "candidate" as const,
                candidate: { file, size, mtime, previous, format, inPlace },
              };
            },
            catch: (cause) =>
              new ScanError({
                message: cause instanceof Error ? cause.message : "stat failed",
                path: file,
              }),
          }),
        { concurrency: STAT_CONCURRENCY },
      );

      let unchanged = 0;
      const candidates: Array<PlanCandidate> = [];
      for (const outcome of planned) {
        if (outcome.kind === "unchanged") unchanged += 1;
        else candidates.push(outcome.candidate);
      }
      const planMillis = Math.round(performance.now() - planStartedAt);

      let added = 0;
      let updated = 0;
      let duplicates = 0;
      let probeMillisTotal = 0;
      let persistMillisTotal = 0;

      if (candidates.length > 0) {
        const hashIndex = new Map<string, string>();
        for (const row of existing) {
          if (row.content_hash !== null) hashIndex.set(row.content_hash, row.id);
        }

        const preloaded = yield* library.listExistingArtistsAndAlbums;
        const artistCache = new Map<string, string>();
        for (const artist of preloaded.artists) {
          artistCache.set(artist.name.toLowerCase(), artist.id);
        }
        const albumCache = new Map<string, string>();
        for (const album of preloaded.albums) {
          albumCache.set(`${album.title.toLowerCase()}\u0000${album.artist_id}`, album.id);
        }

        const createdDirectories = new Set<string>();
        const reservedTargets = new Set<string>(existing.map((track) => track.path));
        const coverAttempted = new Set<string>();
        const dirCoverSeen = new Set<string>();

        const batches = chunkArray(candidates, BATCH_SIZE);

        // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- bounded streaming batches
        for (const batch of batches) {
          const probeStartedAt = performance.now();
          const prepared = yield* Effect.forEach(
            batch,
            (candidate) => {
              const dir = dirname(candidate.file);
              return probeAudioWithHash(candidate.file, {
                size: candidate.size,
                skipCovers: dirCoverSeen.has(dir),
              }).pipe(
                Effect.map(({ probe, contentHash }) => {
                  if (probe.picture !== null) dirCoverSeen.add(dir);
                  return { ...candidate, probe, contentHash } satisfies PreparedItem;
                }),
                Effect.mapError(
                  (error) => new ScanError({ message: error.message, path: candidate.file }),
                ),
              );
            },
            { concurrency: PROBE_CONCURRENCY },
          );
          probeMillisTotal += performance.now() - probeStartedAt;

          const persistStartedAt = performance.now();
          const batchTimestamp = nowIso();
          const newArtists: Array<{ readonly id: string; readonly name: string }> = [];
          const newAlbums: Array<{
            readonly id: string;
            readonly title: string;
            readonly year: number | null;
            readonly releaseDate: string | null;
            readonly artistId: string;
          }> = [];
          const accepted: Array<Omit<PlannedWrite, "target">> = [];

          const resolveArtistId = (name: string): string => {
            const key = name.toLowerCase();
            const cached = artistCache.get(key);
            if (cached !== undefined) return cached;
            const id = uuidv7();
            artistCache.set(key, id);
            newArtists.push({ id, name });
            return id;
          };

          const resolveAlbumId = (
            probe: {
              readonly album: string;
              readonly year: number | null;
              readonly releaseDate: string | null;
            },
            artistId: string,
          ): string => {
            const key = `${probe.album.toLowerCase()}\u0000${artistId}`;
            const cached = albumCache.get(key);
            if (cached !== undefined) return cached;
            const id = uuidv7();
            albumCache.set(key, id);
            newAlbums.push({
              id,
              title: probe.album,
              year: probe.year,
              releaseDate: probe.releaseDate,
              artistId,
            });
            return id;
          };

          for (const item of prepared) {
            const knownId = hashIndex.get(item.contentHash);
            if (knownId !== undefined && knownId !== item.previous?.id) {
              duplicates += 1;
              continue;
            }
            const trackId = item.previous?.id ?? uuidv7();
            const primaryArtistId = resolveArtistId(item.probe.albumArtist);
            const artistIdSet = new Set<string>([primaryArtistId]);
            for (const name of item.probe.artists) {
              artistIdSet.add(resolveArtistId(name));
            }
            const albumId = resolveAlbumId(item.probe, primaryArtistId);
            hashIndex.set(item.contentHash, trackId);
            accepted.push({
              item,
              trackId,
              primaryArtistId,
              artistIds: [...artistIdSet],
              albumId,
            });
          }

          const plannedWrites: Array<PlannedWrite> = yield* Effect.forEach(
            accepted,
            (entry) =>
              Effect.tryPromise({
                try: async () => {
                  if (entry.item.inPlace) return { ...entry, target: entry.item.file };
                  const target =
                    entry.item.previous === undefined
                      ? await chooseAvailablePath(
                          managedTrackPath({
                            libraryDir: paths.libraryDir,
                            albumArtist: entry.item.probe.albumArtist,
                            year: entry.item.probe.year,
                            album: entry.item.probe.album,
                            trackNo: entry.item.probe.trackNo,
                            title: entry.item.probe.title,
                            sourcePath: entry.item.file,
                          }),
                          reservedTargets,
                        )
                      : entry.item.previous.path;
                  return { ...entry, target } satisfies PlannedWrite;
                },
                catch: (cause) =>
                  new ScanError({
                    message: cause instanceof Error ? cause.message : "target path failed",
                    path: entry.item.file,
                  }),
              }),
            { concurrency: 1 },
          );

          const managedWrites = plannedWrites.filter((entry) => !entry.item.inPlace);
          for (const entry of managedWrites) {
            if (!isInside(resolvedLibraryDir, resolve(entry.target))) {
              return yield* Effect.fail(
                new ScanError({
                  message: "Target path escapes the managed library",
                  path: entry.target,
                }),
              );
            }
          }

          const dirsToCreate = new Set<string>();
          for (const entry of managedWrites) {
            const directory = dirname(entry.target);
            if (!createdDirectories.has(directory)) {
              dirsToCreate.add(directory);
            }
          }
          if (dirsToCreate.size > 0) {
            yield* Effect.forEach(
              [...dirsToCreate],
              (directory) =>
                Effect.tryPromise({
                  try: async () => {
                    await mkdir(directory, { recursive: true });
                    createdDirectories.add(directory);
                  },
                  catch: (cause) =>
                    new ScanError({
                      message: cause instanceof Error ? cause.message : "mkdir failed",
                      path: directory,
                    }),
                }),
              { concurrency: LINK_CONCURRENCY, discard: true },
            );
          }

          yield* Effect.forEach(
            managedWrites,
            (entry) =>
              Effect.tryPromise({
                try: async () => {
                  if (entry.item.previous !== undefined) {
                    const temporary = `${entry.target}.tmp-${uuidv7()}`;
                    await linkOrCopyDirect(entry.item.file, temporary);
                    await rename(temporary, entry.target);
                  } else {
                    await linkOrCopyDirect(entry.item.file, entry.target);
                  }
                },
                catch: (cause) =>
                  new ScanError({
                    message: cause instanceof Error ? cause.message : "copy failed",
                    path: entry.item.file,
                  }),
              }),
            { concurrency: LINK_CONCURRENCY, discard: true },
          );

          const newTracks: Array<library.TrackWrite> = [];
          const newTrackArtists: Array<library.TrackArtistWrite> = [];
          const updatedTracks: Array<library.TrackWrite> = [];
          const pendingCovers: Array<{
            readonly albumId: string;
            readonly mime: string;
            readonly data: Uint8Array;
          }> = [];

          const mbidHolders = yield* library.mbidHolders([
            ...new Set(plannedWrites.flatMap((entry) => entry.item.probe.mbid ?? [])),
          ]);
          const claimMbid = (input: { readonly mbid: string | null; readonly trackId: string }) => {
            if (input.mbid === null) return null;
            const holder = mbidHolders.get(input.mbid);
            if (holder !== undefined && holder !== input.trackId) return null;
            mbidHolders.set(input.mbid, input.trackId);
            return input.mbid;
          };

          for (const entry of plannedWrites) {
            const { item, trackId, target, albumId, artistIds } = entry;
            if (item.probe.picture !== null && !coverAttempted.has(albumId)) {
              coverAttempted.add(albumId);
              pendingCovers.push({
                albumId,
                mime: item.probe.picture.mime,
                data: item.probe.picture.data,
              });
            }
            const track: library.TrackWrite = {
              id: trackId,
              title: item.probe.title,
              albumId,
              trackNo: item.probe.trackNo,
              discNo: item.probe.discNo,
              durationMs: item.probe.durationMs,
              path: target,
              sourcePath: item.file,
              sourceMtime: item.mtime,
              sourceSize: item.size,
              contentHash: item.contentHash,
              format: item.format,
              bitRate: item.probe.bitRate,
              sampleRate: item.probe.sampleRate,
              channels: item.probe.channels,
              sizeBytes: item.size,
              isrc: item.probe.isrc,
              mbid: claimMbid({ mbid: item.probe.mbid, trackId }),
              releaseDate: item.probe.releaseDate,
            };
            if (item.previous === undefined) {
              newTracks.push(track);
              for (const [position, artistId] of artistIds.entries()) {
                newTrackArtists.push({ trackId: track.id, artistId, position });
              }
              added += 1;
            } else {
              updatedTracks.push(track);
              updated += 1;
            }
          }

          yield* sql.withTransaction(
            Effect.gen(function* () {
              if (newArtists.length > 0) {
                yield* Effect.forEach(
                  newArtists,
                  (artist) => library.insertArtist({ ...artist, timestamp: batchTimestamp }),
                  { discard: true },
                );
              }
              if (newAlbums.length > 0) {
                yield* Effect.forEach(
                  newAlbums,
                  (album) => library.insertAlbum({ ...album, timestamp: batchTimestamp }),
                  { discard: true },
                );
              }
              if (newTracks.length > 0) {
                yield* library.insertTracksBatch(newTracks, batchTimestamp);
                yield* library.insertTrackArtistsBatch(newTrackArtists);
              }
              if (updatedTracks.length > 0) {
                yield* Effect.forEach(updatedTracks, library.updateTrack, { discard: true });
              }
            }),
          );

          if (pendingCovers.length > 0) {
            yield* Effect.forEach(
              pendingCovers,
              (cover) =>
                Effect.result(
                  storeCover({
                    albumId: cover.albumId,
                    mime: cover.mime,
                    data: cover.data,
                    cacheDir: config.cacheDir,
                  }),
                ),
              { concurrency: 4, discard: true },
            );
          }

          persistMillisTotal += performance.now() - persistStartedAt;
        }
      }

      const missingStartedAt = performance.now();
      const stale = existing.filter((track) => track.missing === 0 && !seen.has(track.source_path));
      const restored = existing.filter(
        (track) => track.missing === 1 && seen.has(track.source_path),
      );
      if (stale.length > 0 || restored.length > 0) {
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* library.setMissing(
              stale.map((track) => track.id),
              true,
            );
            yield* library.setMissing(
              restored.map((track) => track.id),
              false,
            );
          }),
        );
      }

      yield* recomputeFederationAvailability();
      const missingMillis = Math.round(performance.now() - missingStartedAt);
      const loudnessPending = yield* library.countTracksWithoutLoudness;
      const videoSummary = yield* scanVideos(options);
      return {
        jobId,
        timings: {
          walkMillis,
          planMillis,
          probeMillis: Math.round(probeMillisTotal),
          persistMillis: Math.round(persistMillisTotal),
          missingMillis,
          totalMillis: Math.round(performance.now() - startedAt),
        },
        scanned: files.length,
        added,
        updated,
        unchanged,
        duplicates,
        missing: stale.length,
        restored: restored.length,
        loudnessPending,
        videos: videoSummary,
      } satisfies ScanSummary;
    });

    const result = yield* Effect.result(run);
    if (Result.isSuccess(result)) {
      yield* library.finishJob({
        id: jobId,
        state: "succeeded",
        result: result.success,
        errorCode: null,
      });
      return result.success;
    }
    yield* library.finishJob({
      id: jobId,
      state: "failed",
      result: { message: String(result.failure) },
      errorCode: "scan_failed",
    });
    return yield* Effect.fail(result.failure);
  });
