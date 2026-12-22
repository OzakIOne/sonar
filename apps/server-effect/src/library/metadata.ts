import { readFile } from "node:fs/promises";
import { parseBuffer, parseFile, type IAudioMetadata } from "music-metadata";
import { Effect, Schema } from "effect";
import { hashBuffer, hashFile } from "./hash.ts";
import { recordingMbid } from "./mbid.ts";

export class MetadataError extends Schema.TaggedError<
  MetadataError,
  { readonly brand: unique symbol }
>()("MetadataError", {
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
  readonly picture: ProbePicture | null;
}

const SINGLE_READ_MAX_BYTES = 4 * 1024 * 1024;

const splitArtists = (value: string | undefined): ReadonlyArray<string> => {
  if (value === undefined) return [];
  return value
    .split(/\s*(?:&|,|;|\bfeat\.?\b|\bft\.?\b)\s*/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
};

const filenameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

const stripNullTail = (value: string): string => {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0) end -= 1;
  return value.slice(0, end).trim();
};

const tryParseSimpleWav = (buffer: Buffer, path: string): TrackProbe | null => {
  if (buffer.byteLength < 44) return null;
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  let channels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let dataBytes = -1;
  let audioFormat = 0;
  let artistRaw: string | undefined;
  let albumRaw: string | undefined;
  let titleRaw: string | undefined;
  let trackRaw: string | undefined;
  let dateRaw: string | undefined;
  let genreRaw: string | undefined;

  let offset = 12;
  const limit = buffer.byteLength;
  while (offset + 8 <= limit) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = bodyStart + size;
    if (bodyEnd > limit) return null;
    if (id === "id3 " || id === "ID3 ") return null;
    if (id === "fmt ") {
      if (size < 16) return null;
      audioFormat = buffer.readUInt16LE(bodyStart);
      if (audioFormat !== 1) return null;
      channels = buffer.readUInt16LE(bodyStart + 2);
      sampleRate = buffer.readUInt32LE(bodyStart + 4);
      byteRate = buffer.readUInt32LE(bodyStart + 8);
    } else if (id === "data") {
      dataBytes = size;
    } else if (
      id === "LIST" &&
      size >= 4 &&
      buffer.toString("ascii", bodyStart, bodyStart + 4) === "INFO"
    ) {
      let infoOffset = bodyStart + 4;
      while (infoOffset + 8 <= bodyEnd) {
        const tagId = buffer.toString("ascii", infoOffset, infoOffset + 4);
        const tagSize = buffer.readUInt32LE(infoOffset + 4);
        const tagStart = infoOffset + 8;
        const tagEnd = tagStart + tagSize;
        if (tagEnd > bodyEnd) return null;
        const text = stripNullTail(buffer.toString("utf8", tagStart, tagEnd));
        if (text.length > 0) {
          if (tagId === "IART") artistRaw = text;
          else if (tagId === "IPRD") albumRaw = text;
          else if (tagId === "INAM") titleRaw = text;
          else if (tagId === "ITRK") trackRaw = text;
          else if (tagId === "ICRD") dateRaw = text;
          else if (tagId === "IGNR") genreRaw = text;
        }
        infoOffset = tagEnd + (tagSize % 2);
      }
    }
    offset = bodyEnd + (size % 2);
  }

  if (channels <= 0 || sampleRate <= 0 || byteRate <= 0 || dataBytes < 0) return null;

  const artists = splitArtists(artistRaw);
  const albumArtist = artists[0] ?? "Unknown Artist";
  const trackParsed = trackRaw === undefined ? Number.NaN : Number.parseInt(trackRaw, 10);
  const yearMatch = dateRaw === undefined ? null : /^(\d{4})/.exec(dateRaw);
  const year = yearMatch?.[1] === undefined ? null : Number.parseInt(yearMatch[1], 10);
  const releaseDate = dateRaw !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : null;

  return {
    title: titleRaw ?? filenameOf(path),
    artists: artists.length > 0 ? artists : [albumArtist],
    albumArtist,
    album: albumRaw ?? "Unknown Album",
    trackNo: Number.isFinite(trackParsed) ? trackParsed : null,
    discNo: null,
    durationMs: Math.round((dataBytes / byteRate) * 1000),
    releaseDate,
    year,
    genre: genreRaw ?? null,
    isrc: null,
    mbid: null,
    bitRate: byteRate * 8,
    sampleRate,
    channels,
    picture: null,
  };
};

const toTrackProbe = (metadata: IAudioMetadata, path: string): TrackProbe => {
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
    genre: firstGenre ?? null,
    isrc: common.isrcs?.[0] ?? null,
    mbid: recordingMbid(common.mbRecordingId),
    bitRate: format.bitrate === undefined ? null : Math.round(format.bitrate),
    sampleRate: format.sampleRate === undefined ? null : Math.round(format.sampleRate),
    channels: format.numberOfChannels ?? null,
    picture: picture === undefined ? null : { mime: picture.format, data: picture.data },
  };
};

export const probeAudio = (
  path: string,
  options: { readonly skipCovers?: boolean } = {},
): Effect.Effect<TrackProbe, MetadataError> =>
  Effect.gen(function* () {
    const metadata = yield* Effect.tryPromise({
      try: () => parseFile(path, { skipCovers: options.skipCovers === true }),
      catch: (cause) =>
        new MetadataError({
          path,
          message: cause instanceof Error ? cause.message : "metadata parsing failed",
        }),
    });
    return toTrackProbe(metadata, path);
  }).pipe(Effect.withSpan("library.probeAudio"));

export const probeAudioWithHash = (
  path: string,
  options: { readonly size: number; readonly skipCovers?: boolean },
): Effect.Effect<{ readonly probe: TrackProbe; readonly contentHash: string }, MetadataError> =>
  Effect.gen(function* () {
    const skipCovers = options.skipCovers === true;
    if (options.size <= SINGLE_READ_MAX_BYTES) {
      const buffer = yield* Effect.tryPromise({
        try: () => readFile(path),
        catch: (cause) =>
          new MetadataError({
            path,
            message: cause instanceof Error ? cause.message : "file read failed",
          }),
      });
      const contentHash = hashBuffer(buffer);
      const fastWav = path.toLowerCase().endsWith(".wav") ? tryParseSimpleWav(buffer, path) : null;
      if (fastWav !== null) return { probe: fastWav, contentHash };
      const metadata = yield* Effect.tryPromise({
        try: () => parseBuffer(buffer, { path, size: buffer.byteLength }, { skipCovers }),
        catch: (cause) =>
          new MetadataError({
            path,
            message: cause instanceof Error ? cause.message : "metadata parsing failed",
          }),
      });
      return { probe: toTrackProbe(metadata, path), contentHash };
    }

    const [probe, contentHash] = yield* Effect.all(
      [
        probeAudio(path, { skipCovers }),
        hashFile(path).pipe(
          Effect.mapError((error) => new MetadataError({ path, message: error.message })),
        ),
      ],
      { concurrency: 2 },
    );
    return { probe, contentHash };
  }).pipe(Effect.withSpan("library.probeAudioWithHash"));
