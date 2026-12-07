import { Effect, Schema } from "effect";
import { execFile } from "node:child_process";
import { rename, unlink } from "node:fs/promises";
import { promisify } from "node:util";
import type { TrackMetadata } from "./types.ts";

const execFileAsync = promisify(execFile);

export class TagError extends Schema.TaggedError<TagError>()("TagError", {
  message: Schema.String,
}) {}

type Container = "vorbis" | "id3" | "mp4";

export type TagPair = readonly [key: string, value: string];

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
  Effect.tryPromise({
    try: () => execFileAsync("ffmpeg", [...args], { maxBuffer: 16 * 1024 * 1024 }),
    catch: (error) =>
      new TagError({ message: error instanceof Error ? error.message : String(error) }),
  }).pipe(Effect.asVoid);

const removeQuietly = (path: string): Effect.Effect<void> =>
  Effect.promise(() => unlink(path).catch(() => undefined));

export const tagFile = (input: {
  readonly path: string;
  readonly meta: TrackMetadata;
  readonly coverPath?: string | null;
  readonly exclude?: ReadonlyArray<string>;
}): Effect.Effect<void, TagError> =>
  Effect.gen(function* () {
    const extension = input.path.split(".").pop() ?? "";
    const pairs = buildTagPairs(extension, input.meta, input.exclude ?? []);
    if (pairs.length === 0) return;
    const outputPath = `${input.path}.tagged.${extension}`;
    const attempt = (coverPath: string | null) =>
      runFfmpeg(
        buildTagArgs({ path: input.path, outputPath, pairs, ...(coverPath ? { coverPath } : {}) }),
      );

    if (input.coverPath) {
      yield* attempt(input.coverPath).pipe(Effect.catch(() => attempt(null)));
    } else {
      yield* attempt(null);
    }
    yield* Effect.tryPromise({
      try: () => rename(outputPath, input.path),
      catch: (error) =>
        new TagError({ message: error instanceof Error ? error.message : String(error) }),
    });
  }).pipe(
    Effect.ensuring(removeQuietly(`${input.path}.tagged.${input.path.split(".").pop() ?? ""}`)),
  );
