import {
  AUDIO_MIME_BY_FORMAT,
  type TrackFormat,
  type VideoFormat,
  VIDEO_MIME_BY_FORMAT,
} from "@sonar/contract/domain";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { Effect, FileSystem, Option, Result, Schema } from "effect";
import { rename } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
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

const transcodeEtag = (input: {
  readonly contentHash: string;
  readonly format: TranscodeFormat;
  readonly bitrate: number;
  readonly start: number;
}): string => {
  const whole = `${input.contentHash}-${input.format}-${input.bitrate}`;
  const variant = input.start === 0 ? whole : `${whole}-${input.start}s`;
  return `"${createHash("sha256").update(variant).digest("hex").slice(0, 32)}"`;
};

const temporaryOf = (target: string): string => {
  const extension = extname(target);
  const stem = extension.length === 0 ? target : target.slice(0, -extension.length);
  return `${stem}.tmp-${uuidv7()}${extension}`;
};

const evict = Effect.fn("Media.evict")(function* (input: {
  readonly directory: string;
  readonly maxBytes: number;
  readonly keep: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const names = yield* fs
    .readDirectory(input.directory)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const inspected = yield* Effect.forEach(names, (name) => {
    const path = join(input.directory, name);
    return fs.stat(path).pipe(
      Effect.map((info) => ({
        path,
        size: Number(info.size),
        mtime: Option.getOrNull(info.mtime)?.getTime() ?? 0,
      })),
      Effect.option,
    );
  });
  const entries = inspected.flatMap((entry) => (Option.isSome(entry) ? [entry.value] : []));
  let total = entries.reduce((sum, entry) => sum + entry.size, 0);
  const candidates = entries
    .filter((entry) => entry.path !== input.keep)
    .sort((left, right) => left.mtime - right.mtime);
  for (const entry of candidates) {
    if (total <= input.maxBytes) break;
    // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- la boucle s'arrête dès que le cache tient sous sa limite
    yield* Effect.result(fs.remove(entry.path));
    total -= entry.size;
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

const produceCachedFile = Effect.fn("Media.produceCachedFile")(function* (input: {
  readonly target: string;
  readonly maxBytes: number;
  readonly ffmpegPath: string;
  readonly args: ReadonlyArray<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const directory = dirname(input.target);
  if (!ensuredDirectories.has(directory)) {
    yield* fs.makeDirectory(directory, { recursive: true });
    ensuredDirectories.add(directory);
  }
  if (yield* fs.exists(input.target)) {
    const now = Date.now();
    const previous = lastUtimesAt.get(input.target) ?? 0;
    if (now - previous >= UTIMES_THROTTLE_MS) {
      lastUtimesAt.set(input.target, now);
      yield* Effect.result(fs.utimes(input.target, new Date(now), new Date(now)));
    }
    return Number((yield* fs.stat(input.target)).size);
  }
  const temporary = temporaryOf(input.target);
  yield* Effect.tryPromise({
    try: () =>
      runFfmpegSingleflight(`transcode:${input.target}`, async () => {
        await runFfmpeg(input.ffmpegPath, ["-v", "error", "-y", ...input.args, temporary]);
        await rename(temporary, input.target);
      }),
    catch: () =>
      httpError({
        status: 500,
        code: "transcode_failed",
        detail: "ffmpeg could not transcode the track",
      }),
  }).pipe(Effect.tapError(() => Effect.ignore(fs.remove(temporary))));
  const info = yield* fs.stat(input.target);
  yield* evict({ directory, maxBytes: input.maxBytes, keep: input.target });
  return Number(info.size);
});

const startSecond = (input: { readonly offsetSeconds: number; readonly durationMs: number }) =>
  Math.min(input.offsetSeconds, Math.max(0, Math.ceil(input.durationMs / 1000) - 1));

export const ensureTranscode = Effect.fn("Media.ensureTranscode")(function* (input: {
  readonly trackId: string;
  readonly sourcePath: string;
  readonly contentHash: string;
  readonly durationMs: number;
  readonly format: TranscodeFormat;
  readonly bitrate: number;
  readonly offsetSeconds: number;
  readonly cacheDir: string;
  readonly maxBytes: number;
  readonly ffmpegPath: string;
}) {
  const stem = join(
    input.cacheDir,
    "transcode",
    `${input.trackId}-${input.format}-${input.bitrate}`,
  );
  const extension = EXTENSIONS[input.format];
  const container = input.format === "aac" ? ["-movflags", "+faststart"] : [];
  const encoder = input.format === "aac" ? "aac" : "libopus";
  const start = startSecond(input);
  const whole = `${stem}.${extension}`;
  const wholeSize = yield* produceCachedFile({
    target: whole,
    maxBytes: input.maxBytes,
    ffmpegPath: input.ffmpegPath,
    args: [
      "-i",
      input.sourcePath,
      "-vn",
      "-c:a",
      encoder,
      ...container,
      "-b:a",
      `${input.bitrate}k`,
    ],
  });
  const etag = transcodeEtag({ ...input, start });
  const contentType = MIME[input.format];
  if (start === 0) return { path: whole, size: wholeSize, contentType, etag };
  const cut = `${stem}-${start}s.${extension}`;
  const cutSize = yield* produceCachedFile({
    target: cut,
    maxBytes: input.maxBytes,
    ffmpegPath: input.ffmpegPath,
    args: ["-ss", String(start), "-i", whole, "-c", "copy", ...container],
  });
  return { path: cut, size: cutSize, contentType, etag };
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
