import { execFile } from "node:child_process";
import { copyFile, link, mkdir, readdir, rename, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { VIDEO_FORMATS } from "@sonar/contract/domain";
import { Effect, FileSystem, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { ServerConfig } from "../auth/server-config.ts";
import { uuidv7 } from "../ids.ts";
import * as videos from "../repositories/videos.ts";
import { hashFile } from "./hash.ts";
import { effectiveLibraryPaths } from "./library-paths.ts";
import { isInside, managedVideoPath, uniquePath } from "./paths.ts";

export class VideoScanError extends Schema.TaggedError<
  VideoScanError,
  {
    readonly message: string;
    readonly path: string;
  }
>()("VideoScanError", {
  message: Schema.String,
  path: Schema.String,
}) {}

export interface VideoScanSummary {
  readonly scanned: number;
  readonly added: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly duplicates: number;
  readonly missing: number;
  readonly restored: number;
}

interface DiscoveredVideo {
  readonly file: string;
  readonly format: string;
}

interface VideoCandidate {
  readonly file: string;
  readonly size: number;
  readonly mtime: number;
  readonly previous: videos.ExistingVideo | undefined;
  readonly format: string;
}

interface VideoProbe {
  readonly title: string;
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
}

const formatSet = new Set<string>(VIDEO_FORMATS);
const WALK_CONCURRENCY = 16;
const STAT_CONCURRENCY = 64;
const PROBE_CONCURRENCY = 4;
const LINK_CONCURRENCY = 16;

const FfprobeVideo = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.optionalKey(
      Schema.Struct({
        duration: Schema.optionalKey(Schema.Union([Schema.Number, Schema.FiniteFromString])),
        tags: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
      }),
    ),
    streams: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          codec_type: Schema.optionalKey(Schema.String),
          width: Schema.optionalKey(Schema.Number),
          height: Schema.optionalKey(Schema.Number),
        }),
      ),
    ),
  }),
);
const decodeFfprobe = Schema.decodeUnknownOption(FfprobeVideo);

const formatOf = (path: string): string | null => {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = path.slice(dot + 1).toLowerCase();
  return formatSet.has(extension) ? extension : null;
};

const titleFromFilename = (path: string): string => {
  const stem = basename(path).replace(/\.[^.]+$/u, "");
  const cleaned = stem
    .replace(/\s*\[[^\]]*\]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : stem;
};

const runFfprobe = (ffprobePath: string, path: string): Promise<string> =>
  new Promise((resolvePromise, reject) => {
    execFile(
      ffprobePath,
      ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", path],
      { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => {
        if (error) reject(error);
        else resolvePromise(stdout);
      },
    );
  });

const probeVideo = (input: {
  readonly path: string;
  readonly ffprobePath: string;
}): Effect.Effect<VideoProbe, VideoScanError> =>
  Effect.tryPromise({
    try: () => runFfprobe(input.ffprobePath, input.path),
    catch: (cause) =>
      new VideoScanError({
        path: input.path,
        message: cause instanceof Error ? cause.message : "ffprobe failed",
      }),
  }).pipe(
    Effect.flatMap((raw) => {
      const decoded = decodeFfprobe(raw);
      if (Option.isNone(decoded)) {
        return Effect.fail(
          new VideoScanError({ path: input.path, message: "ffprobe returned invalid JSON" }),
        );
      }
      const metadata = decoded.value;
      const videoStream = metadata.streams?.find((stream) => stream.codec_type === "video");
      const durationSeconds = metadata.format?.duration ?? 0;
      const titleEntry =
        metadata.format?.tags === undefined
          ? undefined
          : Object.entries(metadata.format.tags).find(([key]) => key.toLowerCase() === "title");
      const title = titleEntry?.[1]?.trim();
      return Effect.succeed({
        title: title === undefined || title.length === 0 ? titleFromFilename(input.path) : title,
        durationMs: Number.isFinite(durationSeconds)
          ? Math.max(0, Math.round(durationSeconds * 1000))
          : 0,
        width: videoStream?.width ?? 0,
        height: videoStream?.height ?? 0,
      });
    }),
  );

const walkVideoFiles = (root: string): Effect.Effect<ReadonlyArray<DiscoveredVideo>> =>
  Effect.promise(async () => {
    const files: Array<DiscoveredVideo> = [];
    const queue: Array<string> = [root];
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
          if (entry.isDirectory()) queue.push(join(current, entry.name));
          else if (entry.isFile()) {
            const format = formatOf(entry.name);
            if (format !== null) files.push({ file: join(current, entry.name), format });
          }
        }
      }
    };
    await Promise.all(Array.from({ length: WALK_CONCURRENCY }, worker));
    return files;
  });

const linkOrCopyDirect = async (source: string, target: string): Promise<void> => {
  try {
    await link(source, target);
  } catch {
    await copyFile(source, target);
  }
};

export const scanVideos = (options: { readonly full?: boolean } = {}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig;
    const sql = yield* SqlClient.SqlClient;
    const paths = yield* effectiveLibraryPaths();
    yield* fs.makeDirectory(paths.inboxDir, { recursive: true });
    yield* fs.makeDirectory(paths.libraryDir, { recursive: true });

    const files = yield* walkVideoFiles(paths.inboxDir);
    const existing = yield* videos.listVideosBySource;
    const bySource = new Map(existing.map((item) => [item.source_path, item]));
    const seen = new Set(files.map((entry) => entry.file));

    const planned = yield* Effect.forEach(
      files,
      ({ file, format }) =>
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
              candidate: { file, size, mtime, previous, format },
            };
          },
          catch: (cause) =>
            new VideoScanError({
              path: file,
              message: cause instanceof Error ? cause.message : "stat failed",
            }),
        }),
      { concurrency: STAT_CONCURRENCY },
    );

    let unchanged = 0;
    const candidates: Array<VideoCandidate> = [];
    for (const outcome of planned) {
      if (outcome.kind === "unchanged") unchanged += 1;
      else candidates.push(outcome.candidate);
    }

    const prepared = yield* Effect.forEach(
      candidates,
      (candidate) =>
        Effect.all(
          [
            hashFile(candidate.file).pipe(
              Effect.mapError(
                (error) => new VideoScanError({ path: candidate.file, message: error.message }),
              ),
            ),
            probeVideo({ path: candidate.file, ffprobePath: config.ffprobePath }),
          ],
          { concurrency: 2 },
        ).pipe(Effect.map(([contentHash, probe]) => ({ ...candidate, contentHash, probe }))),
      { concurrency: PROBE_CONCURRENCY },
    );

    const hashIndex = new Map<string, string>();
    for (const item of existing) {
      if (item.content_hash !== null) hashIndex.set(item.content_hash, item.id);
    }
    const reservedTargets = new Set(existing.map((item) => item.path));
    const writes: Array<{
      readonly video: videos.VideoWrite;
      readonly previous: videos.ExistingVideo | undefined;
    }> = [];
    let added = 0;
    let updated = 0;
    let duplicates = 0;

    for (const item of prepared) {
      const knownId = hashIndex.get(item.contentHash);
      if (knownId !== undefined && knownId !== item.previous?.id) {
        duplicates += 1;
        continue;
      }
      const id = item.previous?.id ?? uuidv7();
      const target =
        item.previous === undefined
          ? uniquePath(
              managedVideoPath({
                libraryDir: paths.libraryDir,
                title: item.probe.title,
                sourcePath: item.file,
              }),
              (candidate) => reservedTargets.has(candidate),
            )
          : item.previous.path;
      reservedTargets.add(target);
      hashIndex.set(item.contentHash, id);
      const write: videos.VideoWrite = {
        id,
        title: item.probe.title,
        durationMs: item.probe.durationMs,
        width: item.probe.width,
        height: item.probe.height,
        path: target,
        sourcePath: item.file,
        sourceMtime: item.mtime,
        sourceSize: item.size,
        contentHash: item.contentHash,
        format: item.format,
        sizeBytes: item.size,
      };
      writes.push({ video: write, previous: item.previous });
      if (item.previous === undefined) added += 1;
      else updated += 1;
    }

    const resolvedLibraryDir = resolve(paths.libraryDir);
    for (const entry of writes) {
      if (!isInside(resolvedLibraryDir, resolve(entry.video.path))) {
        return yield* Effect.fail(
          new VideoScanError({
            message: "Target path escapes the managed library",
            path: entry.video.path,
          }),
        );
      }
    }

    const createdDirectories = new Set<string>();
    for (const entry of writes) {
      const directory = dirname(entry.video.path);
      if (!createdDirectories.has(directory)) {
        createdDirectories.add(directory);
        yield* Effect.tryPromise({
          try: () => mkdir(directory, { recursive: true }),
          catch: (cause) =>
            new VideoScanError({
              path: directory,
              message: cause instanceof Error ? cause.message : "mkdir failed",
            }),
        });
      }
    }

    yield* Effect.forEach(
      writes,
      (entry) =>
        Effect.tryPromise({
          try: async () => {
            const { video, previous } = entry;
            if (previous !== undefined) {
              const temporary = `${video.path}.tmp-${uuidv7()}`;
              await linkOrCopyDirect(video.sourcePath, temporary);
              await rename(temporary, video.path);
            } else {
              await linkOrCopyDirect(video.sourcePath, video.path);
            }
          },
          catch: (cause) =>
            new VideoScanError({
              path: entry.video.sourcePath,
              message: cause instanceof Error ? cause.message : "copy failed",
            }),
        }),
      { concurrency: LINK_CONCURRENCY, discard: true },
    );

    if (writes.length > 0) {
      yield* sql.withTransaction(
        Effect.forEach(
          writes,
          ({ video, previous }) =>
            previous === undefined ? videos.insertVideo(video) : videos.updateVideo(video),
          { discard: true },
        ),
      );
    }

    const stale = existing.filter((video) => video.missing === 0 && !seen.has(video.source_path));
    const restored = existing.filter((video) => video.missing === 1 && seen.has(video.source_path));
    if (stale.length > 0 || restored.length > 0) {
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* videos.setVideoMissing(
            stale.map((video) => video.id),
            true,
          );
          yield* videos.setVideoMissing(
            restored.map((video) => video.id),
            false,
          );
        }),
      );
    }

    return {
      scanned: files.length,
      added,
      updated,
      unchanged,
      duplicates,
      missing: stale.length,
      restored: restored.length,
    } satisfies VideoScanSummary;
  });
