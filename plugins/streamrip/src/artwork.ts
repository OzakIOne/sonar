import { Effect, Schema } from "effect";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { HttpClient, type HttpClientShape } from "./http-client.ts";
import type { CoverEntry, CoverSize, StreamripConfig } from "./types.ts";

const execFileAsync = promisify(execFile);

const COVER_RANK: Record<CoverSize, number> = { thumbnail: 0, small: 1, large: 2, original: 3 };
const COVER_FILE = "cover.jpg";

export class ArtworkError extends Schema.TaggedError<
  ArtworkError,
  { readonly brand: unique symbol }
>()("ArtworkError", {
  message: Schema.String,
}) {}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const attempt = <A>(label: string, run: () => Promise<A>): Effect.Effect<A, ArtworkError> =>
  Effect.tryPromise({
    try: run,
    catch: (error) => new ArtworkError({ message: `${label}: ${messageOf(error)}` }),
  });

const removeQuietly = (path: string, recursive: boolean): Effect.Effect<void> =>
  attempt(`failed to remove ${path}`, () => rm(path, { recursive, force: true })).pipe(
    Effect.asVoid,
    Effect.catch((error) => Effect.logDebug("artwork.removal_failed", error.message)),
  );

const pathExists = (path: string): Effect.Effect<boolean> =>
  attempt(`failed to access ${path}`, () => access(path)).pipe(
    Effect.as(true),
    Effect.catch(() => Effect.succeed(false)),
  );

export const makeArtworkTempDir = (): Effect.Effect<string, ArtworkError> =>
  attempt("failed to create the artwork temp dir", () =>
    mkdtemp(join(tmpdir(), "streamrip-artwork-")),
  );

export const removeArtworkTempDir = (path: string): Effect.Effect<void> =>
  removeQuietly(path, true);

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
  attempt(`failed to probe ${path}`, () =>
    execFileAsync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
      path,
    ]),
  ).pipe(
    Effect.map(({ stdout }) => {
      const [width, height] = stdout.trim().split(",");
      return {
        width: Number.parseInt(width ?? "", 10) || 0,
        height: Number.parseInt(height ?? "", 10) || 0,
      };
    }),
    Effect.catch(() => Effect.succeed({ width: 0, height: 0 })),
  );

const resizedPath = (path: string): string => `${path}.resized.jpg`;

const resizeImage = (path: string, maxDimension: number): Effect.Effect<void, ArtworkError> => {
  if (maxDimension <= 0) return Effect.void;
  const temporary = resizedPath(path);
  return Effect.gen(function* () {
    const dimensions = yield* imageDimensions(path);
    const longest = Math.max(dimensions.width, dimensions.height);
    if (longest === 0 || longest <= maxDimension) return;
    yield* attempt(`failed to resize ${path}`, () =>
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
    );
    yield* attempt(`failed to replace ${path}`, () => rename(temporary, path));
  }).pipe(Effect.catch(() => removeQuietly(temporary, false)));
};

const downloadCover = (input: {
  readonly client: HttpClientShape;
  readonly url: string;
  readonly path: string;
  readonly maxDimension: number;
}): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    if (yield* pathExists(input.path)) return input.path;
    return yield* input.client.downloadToFile({ url: input.url, path: input.path }).pipe(
      Effect.flatMap(() => resizeImage(input.path, input.maxDimension)),
      Effect.as(input.path),
      Effect.catch((error) =>
        Effect.gen(function* () {
          yield* removeQuietly(input.path, false);
          yield* Effect.logWarning("artwork.cover_failed", messageOf(error));
          return null;
        }),
      ),
    );
  });

const saveCover = (input: {
  readonly client: HttpClientShape;
  readonly folder: string;
  readonly url: string;
  readonly maxDimension: number;
}): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    yield* attempt(`failed to create ${input.folder}`, () =>
      mkdir(input.folder, { recursive: true }),
    );
    return yield* downloadCover({
      client: input.client,
      url: input.url,
      path: join(input.folder, COVER_FILE),
      maxDimension: input.maxDimension,
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("artwork.save_failed", messageOf(error)).pipe(Effect.as(null)),
    ),
  );

const embedCover = (input: {
  readonly client: HttpClientShape;
  readonly url: string;
  readonly maxDimension: number;
}): Effect.Effect<{ readonly embedPath: string | null; readonly tempDir: string | null }> =>
  Effect.gen(function* () {
    const tempDir = yield* makeArtworkTempDir();
    const embedPath = yield* downloadCover({
      client: input.client,
      url: input.url,
      path: join(tempDir, COVER_FILE),
      maxDimension: input.maxDimension,
    });
    return { embedPath, tempDir };
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("artwork.embed_failed", messageOf(error)).pipe(
        Effect.as({ embedPath: null, tempDir: null }),
      ),
    ),
  );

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
    let embedded: { embedPath: string | null; tempDir: string | null } = {
      embedPath: null,
      tempDir: null,
    };

    if (saveArtwork) {
      const cover = pickCover(input.covers, "original");
      if (cover !== null && cover.url !== null) {
        saved = yield* saveCover({
          client,
          folder: input.folder,
          url: cover.url,
          maxDimension: input.config.savedMaxWidth,
        });
      }
    }

    if (input.config.embed) {
      const cover = pickCover(input.covers, input.config.embedSize);
      if (cover !== null && cover.url !== null) {
        embedded = yield* embedCover({
          client,
          url: cover.url,
          maxDimension: input.config.embedMaxWidth,
        });
      }
    }

    return { embedPath: embedded.embedPath, savedPath: saved, tempDir: embedded.tempDir };
  });
