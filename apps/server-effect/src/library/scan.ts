import { Effect, FileSystem, Option, Result, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { dirname, join } from "node:path";
import { ServerConfig } from "../auth/server-config.ts";
import { uuidv7 } from "../ids.ts";
import * as library from "../repositories/library.ts";
import { probeAudio } from "./ffprobe.ts";
import { hashFile } from "./hash.ts";
import { managedTrackPath } from "./paths.ts";
import { ensureAlbumCover } from "../media/service.ts";

export class ScanError extends Schema.TaggedError<ScanError>()("ScanError", {
  message: Schema.String,
  path: Schema.String,
}) {}

export interface ScanSummary {
  readonly jobId: string;
  readonly scanned: number;
  readonly added: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly duplicates: number;
  readonly missing: number;
  readonly restored: number;
}

const AUDIO_FILE = /\.(flac|m4a|mp3|opus|ogg|wav)$/i;

type TrackFormat = "flac" | "m4a" | "mp3" | "opus" | "ogg" | "wav";

const formatOf = (path: string): TrackFormat | null => {
  const match = AUDIO_FILE.exec(path);
  if (match === null) return null;
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "flac" || extension === "m4a" || extension === "mp3" || extension === "wav") {
    return extension;
  }
  if (extension === "ogg" || extension === "opus") return extension;
  return null;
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
      } else if (entry.type === "File" && AUDIO_FILE.test(entry.name)) {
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
      yield* fs.makeDirectory(config.inboxDir, { recursive: true });
      yield* fs.makeDirectory(config.libraryDir, { recursive: true });

      const files = yield* walkAudioFiles(config.inboxDir);
      const existing = yield* library.listTracksBySource;
      const bySource = new Map(existing.map((track) => [track.source_path, track]));
      const seen = new Set<string>();
      let added = 0;
      let updated = 0;
      let unchanged = 0;
      let duplicates = 0;

      const coverAttempted = new Set<string>();
      const candidates: Array<{
        readonly file: string;
        readonly size: number;
        readonly mtime: number;
        readonly previous: library.ExistingTrack | undefined;
      }> = [];

      for (const file of files) {
        const info = yield* fs.stat(file);
        const size = Number(info.size);
        const mtime = Option.getOrNull(info.mtime)?.getTime() ?? 0;
        const previous = bySource.get(file);
        seen.add(file);

        if (
          options.full !== true &&
          previous !== undefined &&
          previous.source_mtime === mtime &&
          previous.source_size === size
        ) {
          unchanged += 1;
          continue;
        }

        if (formatOf(file) === null) continue;
        candidates.push({ file, size, mtime, previous });
      }

      const prepared = yield* Effect.forEach(
        candidates,
        (candidate) =>
          Effect.gen(function* () {
            const format = formatOf(candidate.file);
            if (format === null) return null;
            const probe = yield* probeAudio(candidate.file);
            const contentHash = yield* hashFile(candidate.file).pipe(
              Effect.mapError(
                (error) => new ScanError({ message: error.message, path: candidate.file }),
              ),
            );
            return { ...candidate, format, probe, contentHash };
          }),
        { concurrency: 16 },
      );

      const sql = yield* SqlClient.SqlClient;
      const persist = Effect.gen(function* () {
        for (const item of prepared) {
          if (item === null) continue;
          const { file, size, mtime, previous, format, probe, contentHash } = item;

          const duplicate = yield* library.findTrackByHash(contentHash);
          if (Option.isSome(duplicate) && duplicate.value.id !== previous?.id) {
            duplicates += 1;
            continue;
          }

          const artistIds: string[] = [yield* library.findOrCreateArtist(probe.albumArtist)];
          for (const name of probe.artists) {
            artistIds.push(yield* library.findOrCreateArtist(name));
          }
          const albumId = yield* library.findOrCreateAlbum({
            title: probe.album,
            year: probe.year,
            releaseDate: probe.releaseDate,
            artistId: artistIds[0] ?? "",
          });

          if (!coverAttempted.has(albumId)) {
            coverAttempted.add(albumId);
            yield* Effect.result(
              ensureAlbumCover({ albumId, trackPath: file, cacheDir: config.cacheDir }),
            );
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

          yield* fs.makeDirectory(dirname(target), { recursive: true });
          const alreadyLinked = yield* fs.exists(target);
          if (!alreadyLinked) {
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
        }
      });

      yield* sql.withTransaction(persist);

      const stale = existing.filter((track) => track.missing === 0 && !seen.has(track.source_path));
      const restored = existing.filter(
        (track) => track.missing === 1 && seen.has(track.source_path),
      );
      yield* library.setMissing(
        stale.map((track) => track.id),
        true,
      );
      yield* library.setMissing(
        restored.map((track) => track.id),
        false,
      );

      return {
        jobId,
        scanned: files.length,
        added,
        updated,
        unchanged,
        duplicates,
        missing: stale.length,
        restored: restored.length,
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
