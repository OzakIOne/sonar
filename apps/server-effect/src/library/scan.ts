import { TRACK_FORMATS, type TrackFormat } from "@sonar/contract/domain";
import { Effect, FileSystem, Option, Result, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { dirname, join, resolve } from "node:path";
import { ServerConfig } from "../auth/server-config.ts";
import { uuidv7 } from "../ids.ts";
import * as library from "../repositories/library.ts";
import { probeAudio } from "./metadata.ts";
import { hashFile } from "./hash.ts";
import { isInside, managedTrackPath } from "./paths.ts";
import { storeCover } from "../media/service.ts";

export class ScanError extends Schema.TaggedError<ScanError>()("ScanError", {
  message: Schema.String,
  path: Schema.String,
}) {}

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
}

interface PlanCandidate {
  readonly file: string;
  readonly size: number;
  readonly mtime: number;
  readonly previous: library.ExistingTrack | undefined;
  readonly format: TrackFormat;
}

const TrackFormatSchema = Schema.Literals(TRACK_FORMATS);
const decodeTrackFormat = Schema.decodeUnknownOption(TrackFormatSchema);

const formatOf = (path: string): TrackFormat | null => {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = path.slice(dot + 1).toLowerCase();
  return Option.getOrNull(decodeTrackFormat(extension));
};

const walkAudioFiles = (
  root: string,
): Effect.Effect<ReadonlyArray<string>, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* Effect.result(fs.exists(root));
    if (!Result.isSuccess(exists) || !exists.success) return [];
    const listed = yield* Effect.result(fs.readDirectoryEntries(root));
    if (!Result.isSuccess(listed)) return [];
    const files: string[] = [];
    for (const entry of listed.success) {
      const path = join(root, entry.name);
      if (entry.type === "Directory") {
        files.push(...(yield* walkAudioFiles(path)));
      } else if (entry.type === "File" && formatOf(entry.name) !== null) {
        files.push(path);
      }
    }
    return files;
  });

const linkOrCopy = (
  source: string,
  target: string,
): Effect.Effect<void, ScanError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const linked = yield* Effect.result(fs.link(source, target));
    if (Result.isSuccess(linked)) return;
    yield* fs
      .copyFile(source, target)
      .pipe(
        Effect.mapError(
          (error) => new ScanError({ message: `copy failed: ${String(error)}`, path: source }),
        ),
      );
  });

const chooseAvailablePath = (
  candidate: string,
  attempt: number,
): Effect.Effect<string, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const taken = yield* Effect.result(fs.exists(candidate));
    if (!Result.isSuccess(taken) || !taken.success) return candidate;
    if (attempt > 50) return candidate;
    const extension = candidate.slice(candidate.lastIndexOf("."));
    const base = candidate.slice(0, candidate.length - extension.length);
    return yield* chooseAvailablePath(`${base} (${attempt})${extension}`, attempt + 1);
  });

export const scanLibrary = (options: { readonly full?: boolean; readonly jobId?: string } = {}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig;
    const jobId = options.jobId ?? (yield* library.startJob("scan"));

    const run = Effect.gen(function* () {
      const startedAt = performance.now();
      yield* fs.makeDirectory(config.inboxDir, { recursive: true });
      yield* fs.makeDirectory(config.libraryDir, { recursive: true });

      const walkStartedAt = performance.now();
      const files = yield* walkAudioFiles(config.inboxDir);
      const walkMillis = Math.round(performance.now() - walkStartedAt);
      const planStartedAt = performance.now();
      const existing = yield* library.listTracksBySource;
      const hashIndex = new Map<string, string>();
      for (const row of existing) {
        if (row.content_hash !== null) hashIndex.set(row.content_hash, row.id);
      }
      const artistCache = new Map<string, string>();
      const albumCache = new Map<string, string>();
      const createdDirectories = new Set<string>();
      const bySource = new Map(existing.map((track) => [track.source_path, track]));
      const seen = new Set<string>(files);
      let added = 0;
      let updated = 0;
      let duplicates = 0;

      const coverAttempted = new Set<string>();
      const candidates: Array<PlanCandidate> = [];

      const planned = yield* Effect.forEach(
        files,
        (file) =>
          Effect.gen(function* () {
            const info = yield* fs.stat(file);
            const size = Number(info.size);
            const mtime = Option.getOrNull(info.mtime)?.getTime() ?? 0;
            const previous = bySource.get(file);
            if (
              options.full !== true &&
              previous !== undefined &&
              previous.source_mtime === mtime &&
              previous.source_size === size
            ) {
              return { kind: "unchanged" as const };
            }
            const format = formatOf(file);
            if (format === null) return { kind: "ignored" as const };
            return {
              kind: "candidate" as const,
              candidate: { file, size, mtime, previous, format },
            };
          }),
        { concurrency: 16 },
      );
      let unchanged = 0;
      for (const outcome of planned) {
        if (outcome.kind === "unchanged") {
          unchanged += 1;
          continue;
        }
        if (outcome.kind === "candidate") candidates.push(outcome.candidate);
      }

      const planMillis = Math.round(performance.now() - planStartedAt);
      const probeStartedAt = performance.now();
      const prepared = yield* Effect.forEach(
        candidates,
        (candidate) =>
          Effect.gen(function* () {
            const probe = yield* probeAudio(candidate.file);
            const contentHash = yield* hashFile(candidate.file).pipe(
              Effect.mapError(
                (error) => new ScanError({ message: error.message, path: candidate.file }),
              ),
            );
            return { ...candidate, probe, contentHash };
          }),
        { concurrency: 16 },
      );
      const probeMillis = Math.round(performance.now() - probeStartedAt);

      const artistIdOf = (name: string) =>
        Effect.gen(function* () {
          const cached = artistCache.get(name);
          if (cached !== undefined) return cached;
          const id = yield* library.findOrCreateArtist(name);
          artistCache.set(name, id);
          return id;
        });

      const albumIdOf = (
        probe: {
          readonly album: string;
          readonly year: number | null;
          readonly releaseDate: string | null;
        },
        artistId: string,
      ) =>
        Effect.gen(function* () {
          const key = `${probe.album}\u0000${artistId}`;
          const cached = albumCache.get(key);
          if (cached !== undefined) return cached;
          const album = yield* library.findOrCreateAlbum({
            title: probe.album,
            year: probe.year,
            releaseDate: probe.releaseDate,
            artistId,
          });
          albumCache.set(key, album);
          return album;
        });

      const sql = yield* SqlClient.SqlClient;
      const persistStartedAt = performance.now();
      const persist = Effect.gen(function* () {
        // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- one transaction, ordered writes
        for (const item of prepared) {
          const { file, size, mtime, previous, format, probe, contentHash } = item;

          const knownId = hashIndex.get(contentHash);
          if (knownId !== undefined && knownId !== previous?.id) {
            duplicates += 1;
            continue;
          }

          const primaryArtistId = yield* artistIdOf(probe.albumArtist);
          const artistIds: string[] = [primaryArtistId];
          // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- artist insertion order defines ids
          for (const name of probe.artists) {
            artistIds.push(yield* artistIdOf(name));
          }
          const albumId = yield* albumIdOf(probe, primaryArtistId);

          if (probe.picture !== null && !coverAttempted.has(albumId)) {
            const stored = yield* Effect.result(
              storeCover({
                albumId,
                mime: probe.picture.mime,
                data: probe.picture.data,
                cacheDir: config.cacheDir,
              }),
            );
            if (Result.isSuccess(stored)) coverAttempted.add(albumId);
          }

          const target =
            previous === undefined
              ? yield* chooseAvailablePath(
                  managedTrackPath({
                    libraryDir: config.libraryDir,
                    albumArtist: probe.albumArtist,
                    year: probe.year,
                    album: probe.album,
                    trackNo: probe.trackNo,
                    title: probe.title,
                    sourcePath: file,
                  }),
                  1,
                )
              : previous.path;

          if (!isInside(resolve(config.libraryDir), resolve(target))) {
            return yield* Effect.fail(
              new ScanError({ message: "Target path escapes the managed library", path: target }),
            );
          }

          const directory = dirname(target);
          if (!createdDirectories.has(directory)) {
            yield* fs.makeDirectory(directory, { recursive: true });
            createdDirectories.add(directory);
          }
          if (previous !== undefined) {
            const temporary = `${target}.tmp-${uuidv7()}`;
            yield* linkOrCopy(file, temporary);
            yield* fs.rename(temporary, target);
          } else if (!(yield* fs.exists(target))) {
            yield* linkOrCopy(file, target);
          }

          const track: library.TrackWrite = {
            id: previous?.id ?? uuidv7(),
            title: probe.title,
            albumId,
            trackNo: probe.trackNo,
            discNo: probe.discNo,
            durationMs: probe.durationMs,
            path: target,
            sourcePath: file,
            sourceMtime: mtime,
            sourceSize: size,
            contentHash,
            format,
            bitRate: probe.bitRate,
            sampleRate: probe.sampleRate,
            channels: probe.channels,
            sizeBytes: size,
            isrc: probe.isrc,
            mbid: probe.mbid,
            releaseDate: probe.releaseDate,
          };

          if (previous === undefined) {
            yield* library.insertTrack(track);
            yield* library.insertTrackArtists(track.id, [...new Set(artistIds)]);
            added += 1;
          } else {
            yield* library.updateTrack(track);
            updated += 1;
          }
          hashIndex.set(contentHash, track.id);
        }
      });

      yield* sql.withTransaction(persist);
      const persistMillis = Math.round(performance.now() - persistStartedAt);

      const missingStartedAt = performance.now();
      const stale = existing.filter((track) => track.missing === 0 && !seen.has(track.source_path));
      const restored = existing.filter(
        (track) => track.missing === 1 && seen.has(track.source_path),
      );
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

      const missingMillis = Math.round(performance.now() - missingStartedAt);
      const loudnessPending = yield* library.countTracksWithoutLoudness;
      return {
        jobId,
        timings: {
          walkMillis,
          planMillis,
          probeMillis,
          persistMillis,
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
      } satisfies ScanSummary;
    });

    const result = yield* Effect.result(run);
    if (Result.isSuccess(result)) {
      yield* library.finishJob(jobId, "succeeded", result.success, null);
      return result.success;
    }
    yield* library.finishJob(jobId, "failed", { message: String(result.failure) }, "scan_failed");
    return yield* Effect.fail(result.failure);
  });
