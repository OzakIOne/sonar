import { execFile } from "node:child_process";
import { Effect, Schema } from "effect";

export class ProbeError extends Schema.TaggedError<ProbeError>()("ProbeError", {
  path: Schema.String,
  message: Schema.String,
}) {}

const Stream = Schema.Struct({
  codec_name: Schema.optional(Schema.String),
  sample_rate: Schema.optional(Schema.String),
  channels: Schema.optional(Schema.Number),
  bit_rate: Schema.optional(Schema.String),
});

const Format = Schema.Struct({
  duration: Schema.optional(Schema.String),
  size: Schema.optional(Schema.String),
  bit_rate: Schema.optional(Schema.String),
  tags: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

const Document = Schema.Struct({
  streams: Schema.Array(Stream),
  format: Format,
});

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
}

const run = (file: string, args: ReadonlyArray<string>): Promise<{ stdout: string }> =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], { timeout: 20000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error);
      else resolve({ stdout });
    });
  });

const tagValue = (
  tags: Readonly<Record<string, string>> | undefined,
  name: string,
): string | null => {
  if (tags === undefined) return null;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(tags)) {
    if (key.toLowerCase() === wanted && value.trim().length > 0) return value.trim();
  }
  return null;
};

const splitArtists = (value: string | null): ReadonlyArray<string> => {
  if (value === null) return [];
  return value
    .split(/\s*(?:&|,|;|\bfeat\.?\b|\bft\.?\b)\s*/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
};

const parseNumber = (value: string | null): number | null => {
  if (value === null) return null;
  const parsed = Number.parseInt(value.split("/")[0] ?? "", 10);
  return Number.isNaN(parsed) ? null : parsed;
};

const parseRate = (value: string | null): number | null => {
  if (value === null) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? null : parsed;
};

export const probeAudio = (path: string): Effect.Effect<TrackProbe, ProbeError> =>
  Effect.gen(function* () {
    const { stdout } = yield* Effect.tryPromise({
      try: () =>
        run(process.env["SONAR_FFPROBE"] ?? "ffprobe", [
          "-v",
          "quiet",
          "-print_format",
          "json",
          "-show_format",
          "-show_streams",
          path,
        ]),
      catch: (cause) =>
        new ProbeError({
          path,
          message: cause instanceof Error ? cause.message : "ffprobe failed",
        }),
    });

    const parsed = yield* Effect.try({
      try: () => JSON.parse(stdout) as unknown,
      catch: () => new ProbeError({ path, message: "ffprobe returned invalid JSON" }),
    });

    const document = yield* Schema.decodeUnknownEffect(Document)(parsed).pipe(
      Effect.mapError(() => new ProbeError({ path, message: "unexpected ffprobe document" })),
    );

    const tags = document.format.tags;
    const audio = document.streams[0];
    const filename = path.slice(path.lastIndexOf("/") + 1);
    const title = tagValue(tags, "title") ?? filename;
    const albumArtist =
      tagValue(tags, "album_artist") ?? tagValue(tags, "albumartist") ?? tagValue(tags, "artist");
    const artists = splitArtists(tagValue(tags, "artist"));
    const durationSeconds = Number.parseFloat(document.format.duration ?? "0");
    const date = tagValue(tags, "date");
    const year = date === null ? null : parseNumber(date.slice(0, 4));
    const releaseDate = date !== null && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;

    return {
      title,
      artists: artists.length > 0 ? artists : [albumArtist ?? "Unknown Artist"],
      albumArtist: albumArtist ?? artists[0] ?? "Unknown Artist",
      album: tagValue(tags, "album") ?? "Unknown Album",
      trackNo: parseNumber(tagValue(tags, "track")),
      discNo: parseNumber(tagValue(tags, "disc")),
      durationMs: Math.round(durationSeconds * 1000),
      releaseDate,
      year,
      genre: tagValue(tags, "genre"),
      isrc: tagValue(tags, "isrc"),
      mbid: tagValue(tags, "musicbrainz_trackid"),
      bitRate: parseRate(audio?.bit_rate ?? null) ?? parseRate(document.format.bit_rate ?? null),
      sampleRate: parseRate(audio?.sample_rate ?? null),
      channels: audio?.channels ?? null,
    };
  });
