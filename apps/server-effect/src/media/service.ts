import {
  AUDIO_MIME_BY_FORMAT,
  type TrackFormat,
  type VideoFormat,
  VIDEO_MIME_BY_FORMAT,
} from "@sonar/contract/domain";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { Effect, FileSystem, Option, Result, Schema } from "effect";
import { extname, join } from "node:path";
import { httpError } from "../http/problem.ts";
import { uuidv7 } from "../ids.ts";
import * as media from "../repositories/media.ts";

export type TranscodeFormat = "aac" | "opus";

const EXTENSIONS: Record<TranscodeFormat, string> = { aac: "m4a", opus: "opus" };
const MIME: Record<TranscodeFormat, string> = { aac: "audio/mp4", opus: "audio/ogg" };

const isTrackFormat = (format: string): format is TrackFormat =>
  Object.hasOwn(AUDIO_MIME_BY_FORMAT, format);

const isVideoFormat = (format: string): format is VideoFormat =>
  Object.hasOwn(VIDEO_MIME_BY_FORMAT, format);

export const originalContentType = (format: string): string =>
  isTrackFormat(format) ? AUDIO_MIME_BY_FORMAT[format] : "application/octet-stream";

export const originalVideoContentType = (format: string): string =>
  isVideoFormat(format) ? VIDEO_MIME_BY_FORMAT[format] : "application/octet-stream";

const runFfmpeg = (ffmpegPath: string, args: ReadonlyArray<string>): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(ffmpegPath, [...args], { timeout: 120000, maxBuffer: 4 * 1024 * 1024 }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });

export const transcodeEtag = (input: {
  readonly contentHash: string;
  readonly format: TranscodeFormat;
  readonly bitrate: number;
}): string =>
  `"${createHash("sha256").update(`${input.contentHash}-${input.format}-${input.bitrate}`).digest("hex").slice(0, 32)}"`;

const temporaryOf = (target: string): string => {
  const extension = extname(target);
  const stem = extension.length === 0 ? target : target.slice(0, -extension.length);
  return `${stem}.tmp-${uuidv7()}${extension}`;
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

const ensuredDirectories = new Set<string>();
const lastUtimesAt = new Map<string, number>();
const UTIMES_THROTTLE_MS = 60_000;
const inFlightFfmpeg = new Map<string, Promise<void>>();

const runFfmpegSingleflight = (key: string, run: () => Promise<void>): Promise<void> => {
  const existing = inFlightFfmpeg.get(key);
  if (existing !== undefined) return existing;
  const promise = run().finally(() => {
    inFlightFfmpeg.delete(key);
  });
  inFlightFfmpeg.set(key, promise);
  return promise;
};

export const ensureTranscode = Effect.fn("Media.ensureTranscode")(function* (input: {
  readonly trackId: string;
  readonly sourcePath: string;
  readonly contentHash: string;
  readonly format: TranscodeFormat;
  readonly bitrate: number;
  readonly cacheDir: string;
  readonly maxBytes: number;
  readonly ffmpegPath: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const directory = join(input.cacheDir, "transcode");
  if (!ensuredDirectories.has(directory)) {
    yield* fs.makeDirectory(directory, { recursive: true });
    ensuredDirectories.add(directory);
  }
  const target = join(
    directory,
    `${input.trackId}-${input.format}-${input.bitrate}.${EXTENSIONS[input.format]}`,
  );
  const exists = yield* fs.exists(target);
  if (exists) {
    const info = yield* fs.stat(target);
    const now = Date.now();
    const prev = lastUtimesAt.get(target) ?? 0;
    if (now - prev >= UTIMES_THROTTLE_MS) {
      lastUtimesAt.set(target, now);
      yield* Effect.result(fs.utimes(target, new Date(now), new Date(now)));
    }
    return {
      path: target,
      size: Number(info.size),
      contentType: MIME[input.format],
      etag: transcodeEtag({
        contentHash: input.contentHash,
        format: input.format,
        bitrate: input.bitrate,
      }),
    };
  }

  const temporary = temporaryOf(target);
  const codec =
    input.format === "aac" ? ["-c:a", "aac", "-movflags", "+faststart"] : ["-c:a", "libopus"];
  const transcoded = yield* Effect.result(
    Effect.tryPromise({
      try: () =>
        runFfmpegSingleflight(`transcode:${target}`, () =>
          runFfmpeg(input.ffmpegPath, [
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
        ),
      catch: () =>
        httpError({
          status: 500,
          code: "transcode_failed",
          detail: "ffmpeg could not transcode the track",
        }),
    }),
  );
  if (Result.isFailure(transcoded)) {
    yield* Effect.ignore(fs.remove(temporary));
    return yield* Effect.fail(transcoded.failure);
  }
  if (yield* fs.exists(temporary)) {
    yield* fs.rename(temporary, target);
    yield* evict(directory, input.maxBytes);
  }
  const info = yield* fs.stat(target);
  return {
    path: target,
    size: Number(info.size),
    contentType: MIME[input.format],
    etag: transcodeEtag({
      contentHash: input.contentHash,
      format: input.format,
      bitrate: input.bitrate,
    }),
  };
});

export const storeCover = Effect.fn("Media.storeCover")(function* (input: {
  readonly albumId: string;
  readonly mime: string;
  readonly data: Uint8Array;
  readonly cacheDir: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const directory = join(input.cacheDir, "covers");
  yield* fs.makeDirectory(directory, { recursive: true });
  const extension = input.mime === "image/png" ? "png" : "jpg";
  const target = join(directory, `${input.albumId}.${extension}`);
  const existed = yield* fs.exists(target);
  if (!existed) {
    yield* fs.writeFile(target, input.data);
  }
  const blob: media.BlobRow = {
    id: uuidv7(),
    mime: input.mime,
    size_bytes: input.data.byteLength,
    path: target,
    sha256: createHash("sha256").update(input.data).digest("hex"),
  };
  yield* media.insertBlob(blob);
  const stored = yield* media.findBlobBySha(blob.sha256);
  const finalBlob = Option.isSome(stored) ? stored.value : blob;
  yield* media.setAlbumCover(input.albumId, finalBlob.id);
  return Option.some(finalBlob);
});

const FfprobeOutput = Schema.fromJsonString(
  Schema.Struct({
    streams: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          width: Schema.optionalKey(Schema.Number),
          height: Schema.optionalKey(Schema.Number),
        }),
      ),
    ),
  }),
);
const decodeFfprobe = Schema.decodeUnknownOption(FfprobeOutput);

export const coverDimensions = (
  path: string,
  ffprobePath = "ffprobe",
): Promise<{ width: number; height: number }> =>
  new Promise((resolve, reject) => {
    execFile(
      ffprobePath,
      ["-v", "quiet", "-print_format", "json", "-show_streams", path],
      { timeout: 30000 },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        const parsed = decodeFfprobe(stdout);
        const first = Option.isSome(parsed) ? parsed.value.streams?.[0] : undefined;
        resolve({
          width: first?.width ?? 1,
          height: first?.height ?? 1,
        });
      },
    );
  });

const coverScaleFilter = (size: number): string => {
  const fit = `min(${size}/iw,${size}/ih)`;
  return `scale=w='max(2,trunc(iw*${fit}/2)*2)':h='max(2,trunc(ih*${fit}/2)*2)',format=yuvj420p`;
};

export const ensureResizedCover = Effect.fn("Media.ensureResizedCover")(function* (input: {
  readonly sourcePath: string;
  readonly sha256: string;
  readonly size: number;
  readonly cacheDir: string;
  readonly ffmpegPath: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const directory = join(input.cacheDir, "covers-resized");
  yield* fs.makeDirectory(directory, { recursive: true });
  const target = join(directory, `${input.sha256}-${input.size}.jpg`);
  if (!(yield* fs.exists(target))) {
    const temporary = temporaryOf(target);
    const resized = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          runFfmpeg(input.ffmpegPath, [
            "-v",
            "error",
            "-y",
            "-i",
            input.sourcePath,
            "-vf",
            coverScaleFilter(input.size),
            "-frames:v",
            "1",
            "-c:v",
            "mjpeg",
            "-pix_fmt",
            "yuvj420p",
            "-f",
            "image2",
            temporary,
          ]),
        catch: () =>
          httpError({
            status: 500,
            code: "transcode_failed",
            detail: "ffmpeg could not resize the cover",
          }),
      }),
    );
    if (Result.isFailure(resized)) {
      yield* Effect.ignore(fs.remove(temporary));
      return yield* Effect.fail(resized.failure);
    }
    yield* fs.rename(temporary, target);
  }
  const info = yield* fs.stat(target);
  return {
    path: target,
    size: Number(info.size),
    contentType: "image/jpeg",
    etag: `"${input.sha256}-${input.size}"`,
  };
});
