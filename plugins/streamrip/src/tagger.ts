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

const append = (input: {
  readonly pairs: TagPair[];
  readonly key: string;
  readonly value: string | null | undefined;
}): void => {
  if (input.value === null || input.value === undefined) return;
  const trimmed = input.value.trim();
  if (trimmed.length === 0) return;
  input.pairs.push([input.key, trimmed]);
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

export const buildTagPairs = (input: {
  readonly extension: string;
  readonly meta: TrackMetadata;
  readonly exclude?: ReadonlyArray<string>;
}): ReadonlyArray<TagPair> => {
  const meta = input.meta;
  const container = containerFor(input.extension);
  if (container === null) return [];
  const skip = new Set(input.exclude ?? []);
  const pairs: TagPair[] = [];
  const add = (tag: {
    readonly name: string;
    readonly key: string;
    readonly value: string | null | undefined;
  }): void => {
    if (skip.has(tag.name)) return;
    append({ pairs, key: tag.key, value: tag.value });
  };
  const date = releaseDate(meta);

  if (container === "vorbis") {
    add({ name: "title", key: "TITLE", value: meta.title });
    add({ name: "artist", key: "ARTIST", value: meta.artist });
    add({ name: "album", key: "ALBUM", value: meta.album.album });
    add({ name: "albumartist", key: "ALBUMARTIST", value: meta.album.albumartist });
    add({ name: "composer", key: "COMPOSER", value: meta.composer });
    add({ name: "year", key: "DATE", value: date });
    add({ name: "genre", key: "GENRE", value: joinGenres(meta.album.genre) });
    add({
      name: "copyright",
      key: "COPYRIGHT",
      value: replaceCopyrightSymbols(meta.album.copyright),
    });
    add({ name: "lyrics", key: "LYRICS", value: meta.lyrics });
    add({ name: "isrc", key: "ISRC", value: meta.isrc });
    add({ name: "tracknumber", key: "TRACKNUMBER", value: pad(meta.tracknumber) });
    add({ name: "discnumber", key: "DISCNUMBER", value: pad(meta.discnumber) });
    add({
      name: "tracktotal",
      key: "TRACKTOTAL",
      value: meta.album.tracktotal > 0 ? pad(meta.album.tracktotal) : null,
    });
    add({
      name: "disctotal",
      key: "DISCTOTAL",
      value: meta.album.disctotal > 0 ? pad(meta.album.disctotal) : null,
    });
    add({ name: "description", key: "DESCRIPTION", value: meta.album.description });
    return pairs;
  }

  if (container === "id3") {
    add({ name: "title", key: "title", value: meta.title });
    add({ name: "artist", key: "artist", value: meta.artist });
    add({ name: "album", key: "album", value: meta.album.album });
    add({ name: "albumartist", key: "album_artist", value: meta.album.albumartist });
    add({ name: "composer", key: "composer", value: meta.composer });
    add({ name: "year", key: "date", value: date });
    add({ name: "genre", key: "genre", value: joinGenres(meta.album.genre) });
    add({
      name: "copyright",
      key: "copyright",
      value: replaceCopyrightSymbols(meta.album.copyright),
    });
    add({ name: "lyrics", key: "lyrics", value: meta.lyrics });
    add({ name: "isrc", key: "isrc", value: meta.isrc });
    add({
      name: "tracknumber",
      key: "track",
      value:
        meta.album.tracktotal > 0
          ? `${meta.tracknumber}/${meta.album.tracktotal}`
          : String(meta.tracknumber),
    });
    add({
      name: "discnumber",
      key: "disc",
      value:
        meta.album.disctotal > 0
          ? `${meta.discnumber}/${meta.album.disctotal}`
          : String(meta.discnumber),
    });
    add({ name: "description", key: "description", value: meta.album.description });
    return pairs;
  }

  add({ name: "title", key: "title", value: meta.title });
  add({ name: "artist", key: "artist", value: meta.artist });
  add({ name: "album", key: "album", value: meta.album.album });
  add({ name: "albumartist", key: "album_artist", value: meta.album.albumartist });
  add({ name: "composer", key: "composer", value: meta.composer });
  add({ name: "year", key: "date", value: date });
  add({ name: "genre", key: "genre", value: joinGenres(meta.album.genre) });
  add({
    name: "copyright",
    key: "copyright",
    value: replaceCopyrightSymbols(meta.album.copyright),
  });
  add({ name: "lyrics", key: "lyrics", value: meta.lyrics });
  add({ name: "isrc", key: "isrc", value: meta.isrc });
  add({
    name: "tracknumber",
    key: "track",
    value:
      meta.album.tracktotal > 0
        ? `${meta.tracknumber}/${meta.album.tracktotal}`
        : String(meta.tracknumber),
  });
  add({
    name: "discnumber",
    key: "disc",
    value:
      meta.album.disctotal > 0
        ? `${meta.discnumber}/${meta.album.disctotal}`
        : String(meta.discnumber),
  });
  add({ name: "description", key: "description", value: meta.album.description });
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
    const pairs = buildTagPairs({ extension, meta: input.meta, exclude: input.exclude ?? [] });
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
