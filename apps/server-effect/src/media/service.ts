import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect, FileSystem, Option, Result } from "effect";
import { join } from "node:path";
import { httpError } from "../http/problem.ts";
import { uuidv7 } from "../ids.ts";
import * as media from "../repositories/media.ts";

export type TranscodeFormat = "aac" | "opus";

const EXTENSIONS: Record<TranscodeFormat, string> = { aac: "m4a", opus: "opus" };
const MIME: Record<TranscodeFormat, string> = { aac: "audio/mp4", opus: "audio/ogg" };

const ORIGINAL_MIME: Record<string, string> = {
  flac: "audio/flac",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  opus: "audio/ogg",
  ogg: "audio/ogg",
  wav: "audio/wav",
};

export const originalContentType = (format: string): string =>
  ORIGINAL_MIME[format] ?? "application/octet-stream";

const runFfmpeg = (args: ReadonlyArray<string>): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(
      process.env["SONAR_FFMPEG"] ?? "ffmpeg",
      [...args],
      { timeout: 120000, maxBuffer: 4 * 1024 * 1024 },
      (error) => {
        if (error) reject(error);
        else resolve();
      },
    );
  });

const sha256File = (path: string): string =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

export const transcodeEtag = (
  contentHash: string,
  format: TranscodeFormat,
  bitrate: number,
): string =>
  `"${createHash("sha256").update(`${contentHash}-${format}-${bitrate}`).digest("hex").slice(0, 32)}"`;

const temporaryOf = (target: string): string => {
  const dot = target.lastIndexOf(".");
  const stamp = uuidv7();
  return dot === -1
    ? `${target}.tmp-${stamp}`
    : `${target.slice(0, dot)}.tmp-${stamp}${target.slice(dot)}`;
};

const evict = (directory: string, maxBytes: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const listed = yield* Effect.result(fs.readDirectory(directory));
    if (Result.isSuccess(listed)) {
      const entries = yield* Effect.forEach(listed.success, (name) =>
        Effect.gen(function* () {
          const path = join(directory, name);
          const info = yield* fs.stat(path);
          return {
            path,
            size: Number(info.size),
            mtime: Option.getOrNull(info.mtime)?.getTime() ?? 0,
          };
        }),
      );
      let total = entries.reduce((sum, entry) => sum + entry.size, 0);
      const ordered = [...entries].sort((left, right) => left.mtime - right.mtime);
      for (const entry of ordered) {
        if (total <= maxBytes) break;
        yield* Effect.result(fs.remove(entry.path));
        total -= entry.size;
      }
    }
  });

export const ensureTranscode = (input: {
  readonly trackId: string;
  readonly sourcePath: string;
  readonly contentHash: string;
  readonly format: TranscodeFormat;
  readonly bitrate: number;
  readonly cacheDir: string;
  readonly maxBytes: number;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = join(input.cacheDir, "transcode");
    yield* fs.makeDirectory(directory, { recursive: true });
    const target = join(
      directory,
      `${input.trackId}-${input.format}-${input.bitrate}.${EXTENSIONS[input.format]}`,
    );
    const exists = yield* fs.exists(target);
    if (exists) {
      const info = yield* fs.stat(target);
      yield* Effect.result(fs.utimes(target, new Date(), new Date()));
      return {
        path: target,
        size: Number(info.size),
        contentType: MIME[input.format],
        etag: transcodeEtag(input.contentHash, input.format, input.bitrate),
      };
    }

    const temporary = temporaryOf(target);
    const codec =
      input.format === "aac" ? ["-c:a", "aac", "-movflags", "+faststart"] : ["-c:a", "libopus"];
    yield* Effect.tryPromise({
      try: () =>
        runFfmpeg([
          "-v",
          "error",
          "-y",
          "-i",
          input.sourcePath,
          "-vn",
          ...codec,
          "-b:a",
          `${input.bitrate}k`,
          temporary,
        ]),
      catch: () => httpError(500, "transcode_failed", "ffmpeg could not transcode the track"),
    });
    yield* fs.rename(temporary, target);
    yield* evict(directory, input.maxBytes);
    const info = yield* fs.stat(target);
    return {
      path: target,
      size: Number(info.size),
      contentType: MIME[input.format],
      etag: transcodeEtag(input.contentHash, input.format, input.bitrate),
    };
  });

export const ensureAlbumCover = (input: {
  readonly albumId: string;
  readonly trackPath: string;
  readonly cacheDir: string;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const existing = yield* media.getAlbumCoverId(input.albumId);
    if (Option.isSome(existing) && existing.value.cover_id !== null) {
      const blob = yield* media.findBlob(existing.value.cover_id);
      if (Option.isSome(blob)) {
        const present = yield* fs.exists(blob.value.path);
        if (present) return Option.some(blob.value);
      }
    }

    const directory = join(input.cacheDir, "covers");
    yield* fs.makeDirectory(directory, { recursive: true });
    const target = join(directory, `${input.albumId}.jpg`);
    const temporary = temporaryOf(target);
    const extracted = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          runFfmpeg([
            "-v",
            "error",
            "-y",
            "-i",
            input.trackPath,
            "-an",
            "-c:v",
            "mjpeg",
            "-q:v",
            "2",
            temporary,
          ]),
        catch: () => httpError(404, "cover_not_found", "No embedded cover art"),
      }),
    );
    if (Result.isFailure(extracted)) return Option.none();
    yield* fs.rename(temporary, target);

    const info = yield* fs.stat(target);
    const blob: media.BlobRow = {
      id: uuidv7(),
      mime: "image/jpeg",
      size_bytes: Number(info.size),
      path: target,
      sha256: sha256File(target),
    };
    yield* media.insertBlob(blob);
    yield* media.setAlbumCover(input.albumId, blob.id);
    return Option.some(blob);
  });

export const coverDimensions = (path: string): Promise<{ width: number; height: number }> =>
  new Promise((resolve, reject) => {
    execFile(
      process.env["SONAR_FFPROBE"] ?? "ffprobe",
      ["-v", "quiet", "-print_format", "json", "-show_streams", path],
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as {
            streams?: ReadonlyArray<{ width?: number; height?: number }>;
          };
          resolve({
            width: parsed.streams?.[0]?.width ?? 1,
            height: parsed.streams?.[0]?.height ?? 1,
          });
        } catch {
          resolve({ width: 1, height: 1 });
        }
      },
    );
  });
