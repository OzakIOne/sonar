import { Effect, Schema } from "effect";
import { execFile } from "node:child_process";
import { rename, rm } from "node:fs/promises";
import { extname } from "node:path";
import { promisify } from "node:util";
import type { TrackMetadata } from "./types.ts";

const execFileAsync = promisify(execFile);

export class TagError extends Schema.TaggedError<TagError, { readonly brand: unique symbol }>()(
  "TagError",
  {
    message: Schema.String,
  },
) {}

type Container = "vorbis" | "id3" | "mp4";

export type TagPair = readonly [key: string, value: string];

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const attempt = <A>(label: string, run: () => Promise<A>): Effect.Effect<A, TagError> =>
  Effect.tryPromise({
    try: run,
    catch: (error) => new TagError({ message: `${label}: ${messageOf(error)}` }),
  });

const removeQuietly = (path: string): Effect.Effect<void> =>
  attempt(`failed to remove ${path}`, () => rm(path, { force: true })).pipe(
    Effect.asVoid,
    Effect.catch((error) => Effect.logDebug("tagger.temp_file_removal_failed", error.message)),
  );

const extensionOf = (path: string): string => extname(path).slice(1);

const containerFor = (extension: string): Container | null => {
  switch (extension.toLowerCase()) {
    case "flac":
    case "ogg":
    case "opus":
      return "vorbis";
    case "mp3":
      return "id3";
    case "m4a":
    case "mp4":
    case "alac":
      return "mp4";
    default:
      return null;
  }
};

const pad = (value: number): string => String(value).padStart(2, "0");

const append = (pairs: TagPair[], key: string, value: string | null | undefined): void => {
  if (value === null || value === undefined) return;
  const trimmed = value.trim();
  if (trimmed.length === 0) return;
  pairs.push([key, trimmed]);
};

const joinGenres = (genres: ReadonlyArray<string>): string =>
  genres.filter((genre) => genre.trim().length > 0).join(", ");

const replaceCopyrightSymbols = (value: string | null): string | null =>
  value === null ? null : value.replaceAll("(P)", "\u2117").replaceAll("(C)", "\u00a9");

const releaseDate = (meta: TrackMetadata): string | null => {
  const date = meta.album.date;
  if (date !== null && date.trim().length > 0) return date;
  return meta.album.year.length > 0 ? meta.album.year : null;
};

export const buildTagPairs = (
  extension: string,
  meta: TrackMetadata,
  exclude: ReadonlyArray<string> = [],
): ReadonlyArray<TagPair> => {
  const container = containerFor(extension);
  if (container === null) return [];
  const skip = new Set(exclude);
  const pairs: TagPair[] = [];
  const add = (name: string, key: string, value: string | null | undefined): void => {
    if (skip.has(name)) return;
    append(pairs, key, value);
  };
  const date = releaseDate(meta);

  if (container === "vorbis") {
    add("title", "TITLE", meta.title);
    add("artist", "ARTIST", meta.artist);
    add("album", "ALBUM", meta.album.album);
    add("albumartist", "ALBUMARTIST", meta.album.albumartist);
    add("composer", "COMPOSER", meta.composer);
    add("year", "DATE", date);
    add("genre", "GENRE", joinGenres(meta.album.genre));
    add("copyright", "COPYRIGHT", replaceCopyrightSymbols(meta.album.copyright));
    add("lyrics", "LYRICS", meta.lyrics);
    add("isrc", "ISRC", meta.isrc);
    add("tracknumber", "TRACKNUMBER", pad(meta.tracknumber));
    add("discnumber", "DISCNUMBER", pad(meta.discnumber));
    add("tracktotal", "TRACKTOTAL", meta.album.tracktotal > 0 ? pad(meta.album.tracktotal) : null);
    add("disctotal", "DISCTOTAL", meta.album.disctotal > 0 ? pad(meta.album.disctotal) : null);
    add("description", "DESCRIPTION", meta.album.description);
    return pairs;
  }

  if (container === "id3") {
    add("title", "title", meta.title);
    add("artist", "artist", meta.artist);
    add("album", "album", meta.album.album);
    add("albumartist", "album_artist", meta.album.albumartist);
    add("composer", "composer", meta.composer);
    add("year", "date", date);
    add("genre", "genre", joinGenres(meta.album.genre));
    add("copyright", "copyright", replaceCopyrightSymbols(meta.album.copyright));
    add("lyrics", "lyrics", meta.lyrics);
    add("isrc", "isrc", meta.isrc);
    add(
      "tracknumber",
      "track",
      meta.album.tracktotal > 0
        ? `${meta.tracknumber}/${meta.album.tracktotal}`
        : String(meta.tracknumber),
    );
    add(
      "discnumber",
      "disc",
      meta.album.disctotal > 0
        ? `${meta.discnumber}/${meta.album.disctotal}`
        : String(meta.discnumber),
    );
    add("description", "description", meta.album.description);
    return pairs;
  }

  add("title", "title", meta.title);
  add("artist", "artist", meta.artist);
  add("album", "album", meta.album.album);
  add("albumartist", "album_artist", meta.album.albumartist);
  add("composer", "composer", meta.composer);
  add("year", "date", date);
  add("genre", "genre", joinGenres(meta.album.genre));
  add("copyright", "copyright", replaceCopyrightSymbols(meta.album.copyright));
  add("lyrics", "lyrics", meta.lyrics);
  add("isrc", "isrc", meta.isrc);
  add(
    "tracknumber",
    "track",
    meta.album.tracktotal > 0
      ? `${meta.tracknumber}/${meta.album.tracktotal}`
      : String(meta.tracknumber),
  );
  add(
    "discnumber",
    "disc",
    meta.album.disctotal > 0
      ? `${meta.discnumber}/${meta.album.disctotal}`
      : String(meta.discnumber),
  );
  add("description", "description", meta.album.description);
  return pairs;
};

export const buildTagArgs = (input: {
  readonly path: string;
  readonly outputPath: string;
  readonly pairs: ReadonlyArray<TagPair>;
  readonly coverPath?: string | null;
}): ReadonlyArray<string> => {
  const args = ["-i", input.path];
  const hasCover = input.coverPath !== null && input.coverPath !== undefined;
  if (hasCover) args.push("-i", input.coverPath);
  args.push("-map", "0:a", "-c:a", "copy");
  if (hasCover) {
    args.push("-map", "1:v", "-c:v", "copy", "-disposition:v", "attached_pic");
  }
  for (const [key, value] of input.pairs) {
    args.push("-metadata", `${key}=${value}`);
  }
  args.push("-y", input.outputPath);
  return args;
};

const runFfmpeg = (args: ReadonlyArray<string>): Effect.Effect<void, TagError> =>
  attempt("ffmpeg failed", () =>
    execFileAsync("ffmpeg", [...args], { maxBuffer: 16 * 1024 * 1024 }),
  ).pipe(Effect.asVoid);

export const tagFile = (input: {
  readonly path: string;
  readonly meta: TrackMetadata;
  readonly coverPath?: string | null;
  readonly exclude?: ReadonlyArray<string>;
}): Effect.Effect<void, TagError> =>
  Effect.gen(function* () {
    const extension = extensionOf(input.path);
    if (containerFor(extension) === null) {
      return yield* Effect.fail(
        new TagError({ message: `Unsupported container .${extension} for ${input.path}` }),
      );
    }
    const pairs = buildTagPairs(extension, input.meta, input.exclude ?? []);
    if (pairs.length === 0) return;
    const outputPath = `${input.path}.tagged.${extension}`;
    const attemptWithCover = (coverPath: string | null) =>
      runFfmpeg(
        buildTagArgs({ path: input.path, outputPath, pairs, ...(coverPath ? { coverPath } : {}) }),
      );

    if (input.coverPath) {
      yield* attemptWithCover(input.coverPath).pipe(Effect.catch(() => attemptWithCover(null)));
    } else {
      yield* attemptWithCover(null);
    }
    yield* attempt(`failed to move ${outputPath} to ${input.path}`, () =>
      rename(outputPath, input.path),
    );
  }).pipe(Effect.ensuring(removeQuietly(`${input.path}.tagged.${extensionOf(input.path)}`)));
