import { Effect } from "effect";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, rename, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { HttpClient, type HttpClientShape } from "./http-client.ts";
import type { CoverEntry, CoverSize, StreamripConfig } from "./types.ts";

const execFileAsync = promisify(execFile);

const COVER_RANK: Record<CoverSize, number> = { thumbnail: 0, small: 1, large: 2, original: 3 };

const hashUrl = (url: string): string => createHash("sha1").update(url).digest("hex");

export const artworkTempRoot = (): string => join(tmpdir(), "streamrip-artwork");

export const removeArtworkTempDirs = (): Effect.Effect<void> =>
  Effect.promise(() =>
    rm(artworkTempRoot(), { recursive: true, force: true }).catch(() => undefined),
  );

export const pickCover = (
  covers: ReadonlyArray<CoverEntry>,
  size: CoverSize,
): CoverEntry | null => {
  const available = covers.filter((cover) => cover.url !== null);
  if (available.length === 0) return null;
  const exact = available.find((cover) => cover.size === size);
  if (exact !== undefined) return exact;
  const sorted = [...available].sort(
    (left, right) => COVER_RANK[right.size] - COVER_RANK[left.size],
  );
  return sorted[0] ?? null;
};

const imageWidth = (path: string): Effect.Effect<number> =>
  Effect.promise(async () => {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width",
      "-of",
      "csv=p=0",
      path,
    ]);
    const width = Number.parseInt(stdout.trim(), 10);
    return Number.isFinite(width) ? width : 0;
  }).pipe(Effect.catch(() => Effect.succeed(0)));

const resizeImage = (path: string, maxWidth: number): Effect.Effect<void> => {
  if (maxWidth <= 0) return Effect.void;
  return Effect.gen(function* () {
    const width = yield* imageWidth(path);
    if (width === 0 || width <= maxWidth) return;
    const temporary = `${path}.resized.jpg`;
    yield* Effect.tryPromise({
      try: () =>
        execFileAsync("ffmpeg", [
          "-i",
          path,
          "-vf",
          `scale=w=${maxWidth}:h=-2`,
          "-q:v",
          "2",
          "-y",
          temporary,
        ]),
      catch: (error) => error,
    });
    yield* Effect.promise(() => rename(temporary, path));
  }).pipe(
    Effect.catch(() => Effect.promise(() => unlink(`${path}.resized.jpg`).catch(() => undefined))),
    Effect.asVoid,
  );
};

const downloadCover = (input: {
  readonly client: HttpClientShape;
  readonly url: string;
  readonly path: string;
  readonly maxWidth: number;
}): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    const exists = yield* Effect.promise(() =>
      access(input.path).then(
        () => true,
        () => false,
      ),
    );
    if (exists) return input.path;
    return yield* input.client.downloadToFile(input.url, input.path).pipe(
      Effect.flatMap(() => resizeImage(input.path, input.maxWidth)),
      Effect.as(input.path),
      Effect.catch(() =>
        Effect.promise(() => unlink(input.path).catch(() => undefined)).pipe(Effect.as(null)),
      ),
    );
  });

export const downloadArtwork = (input: {
  readonly folder: string;
  readonly covers: ReadonlyArray<CoverEntry>;
  readonly config: StreamripConfig["artwork"];
}): Effect.Effect<{ embedPath: string | null; savedPath: string | null }, never, HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient;
    let embedPath: string | null = null;
    let savedPath: string | null = null;
    if (input.covers.every((cover) => cover.url === null)) {
      return { embedPath, savedPath };
    }

    if (input.config.saveArtwork) {
      const cover = pickCover(input.covers, "original");
      if (cover?.url != null) {
        yield* Effect.promise(() => mkdir(input.folder, { recursive: true }));
        savedPath = yield* downloadCover({
          client,
          url: cover.url,
          path: join(input.folder, "cover.jpg"),
          maxWidth: input.config.savedMaxWidth,
        });
      }
    }

    if (input.config.embed) {
      const cover = pickCover(input.covers, input.config.embedSize);
      if (cover?.url != null) {
        const directory = join(artworkTempRoot(), hashUrl(cover.url));
        yield* Effect.promise(() => mkdir(directory, { recursive: true }));
        embedPath = yield* downloadCover({
          client,
          url: cover.url,
          path: join(directory, "cover.jpg"),
          maxWidth: input.config.embedMaxWidth,
        });
      }
    }

    return { embedPath, savedPath };
  });
