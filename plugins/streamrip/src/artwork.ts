import { Effect } from "effect";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, rename, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { HttpClient, type HttpClientShape } from "./http-client.ts";
import type { CoverEntry, CoverSize, StreamripConfig } from "./types.ts";

const execFileAsync = promisify(execFile);

const COVER_RANK: Record<CoverSize, number> = { thumbnail: 0, small: 1, large: 2, original: 3 };

export const makeArtworkTempDir = (): Effect.Effect<string> =>
  Effect.promise(() => mkdtemp(join(tmpdir(), "streamrip-artwork-")));

export const removeArtworkTempDir = (path: string): Effect.Effect<void> =>
  Effect.promise(() => rm(path, { recursive: true, force: true }).catch(() => undefined));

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

const imageDimensions = (path: string): Effect.Effect<{ width: number; height: number }> =>
  Effect.promise(async () => {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
      path,
    ]);
    const [width, height] = stdout.trim().split(",");
    return {
      width: Number.parseInt(width ?? "", 10) || 0,
      height: Number.parseInt(height ?? "", 10) || 0,
    };
  }).pipe(Effect.catch(() => Effect.succeed({ width: 0, height: 0 })));

const resizeImage = (path: string, maxDimension: number): Effect.Effect<void> => {
  if (maxDimension <= 0) return Effect.void;
  return Effect.gen(function* () {
    const dimensions = yield* imageDimensions(path);
    const longest = Math.max(dimensions.width, dimensions.height);
    if (longest === 0 || longest <= maxDimension) return;
    const temporary = `${path}.resized.jpg`;
    yield* Effect.tryPromise({
      try: () =>
        execFileAsync("ffmpeg", [
          "-i",
          path,
          "-vf",
          `scale=${maxDimension}:${maxDimension}:force_original_aspect_ratio=decrease`,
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
  readonly maxDimension: number;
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
      Effect.flatMap(() => resizeImage(input.path, input.maxDimension)),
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
  readonly forPlaylist?: boolean;
}): Effect.Effect<
  { embedPath: string | null; savedPath: string | null; tempDir: string | null },
  never,
  HttpClient
> =>
  Effect.gen(function* () {
    if (input.covers.every((cover) => cover.url === null)) {
      return { embedPath: null, savedPath: null, tempDir: null };
    }

    const client = yield* HttpClient;
    const saveArtwork = input.config.saveArtwork && input.forPlaylist !== true;
    let saved: string | null = null;
    let embedded: string | null = null;
    let tempDir: string | null = null;

    if (saveArtwork) {
      const cover = pickCover(input.covers, "original");
      if (cover?.url != null) {
        yield* Effect.promise(() => mkdir(input.folder, { recursive: true }));
        saved = yield* downloadCover({
          client,
          url: cover.url,
          path: join(input.folder, "cover.jpg"),
          maxDimension: input.config.savedMaxWidth,
        });
      }
    }

    if (input.config.embed) {
      const cover = pickCover(input.covers, input.config.embedSize);
      if (cover?.url != null) {
        tempDir = yield* makeArtworkTempDir();
        embedded = yield* downloadCover({
          client,
          url: cover.url,
          path: join(tempDir, "cover.jpg"),
          maxDimension: input.config.embedMaxWidth,
        });
      }
    }

    return { embedPath: embedded, savedPath: saved, tempDir };
  });
