import { parseFile } from "music-metadata";
import { Effect, Schema } from "effect";
import { measureLoudness } from "./loudness.ts";

export class MetadataError extends Schema.TaggedError<MetadataError>()("MetadataError", {
  path: Schema.String,
  message: Schema.String,
}) {}

export interface ProbePicture {
  readonly mime: string;
  readonly data: Uint8Array;
}

export interface TrackProbe {
  readonly title: string;
  readonly artists: ReadonlyArray<string>;
  readonly albumArtist: string;
  readonly album: string;
  readonly trackNo: number | null;
  readonly discNo: number | null;
  readonly durationMs: number;
  readonly releaseDate: string | null;
  readonly year: number | null;
  readonly genre: string | null;
  readonly isrc: string | null;
  readonly mbid: string | null;
  readonly bitRate: number | null;
  readonly sampleRate: number | null;
  readonly channels: number | null;
  readonly loudnessLufs: number | null;
  readonly loudnessPeakDb: number | null;
  readonly picture: ProbePicture | null;
}

const splitArtists = (value: string | undefined): ReadonlyArray<string> => {
  if (value === undefined) return [];
  return value
    .split(/\s*(?:&|,|;|\bfeat\.?\b|\bft\.?\b)\s*/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
};

const filenameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export const probeAudio = (path: string): Effect.Effect<TrackProbe, MetadataError> =>
  Effect.gen(function* () {
    const metadata = yield* Effect.tryPromise({
      try: () => parseFile(path),
      catch: (cause) =>
        new MetadataError({
          path,
          message: cause instanceof Error ? cause.message : "metadata parsing failed",
        }),
    });
    const loudness = yield* measureLoudness(path);
    const common = metadata.common;
    const format = metadata.format;
    const artists = splitArtists(common.artist);
    const albumArtist = common.albumArtist ?? artists[0] ?? "Unknown Artist";
    const date = common.date ?? null;
    const year = common.year ?? null;
    const picture = common.picture?.[0];
    const firstGenre = common.genres?.[0];
    return {
      title: common.title ?? filenameOf(path),
      artists: artists.length > 0 ? artists : [albumArtist],
      albumArtist,
      album: common.album ?? "Unknown Album",
      trackNo: common.trackNumber ?? null,
      discNo: common.discNumber ?? null,
      durationMs: Math.round((format.duration ?? 0) * 1000),
      releaseDate: date !== null && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      year,
      genre: typeof firstGenre === "string" ? firstGenre : null,
      isrc: common.isrcs?.[0] ?? null,
      mbid: null,
      bitRate: format.bitrate === undefined ? null : Math.round(format.bitrate),
      sampleRate: format.sampleRate === undefined ? null : Math.round(format.sampleRate),
      channels: format.numberOfChannels ?? null,
      loudnessLufs: loudness.loudnessLufs,
      loudnessPeakDb: loudness.loudnessPeakDb,
      picture:
        picture === undefined ? null : { mime: picture.format, data: new Uint8Array(picture.data) },
    };
  }).pipe(Effect.withSpan("library.probeAudio"));
