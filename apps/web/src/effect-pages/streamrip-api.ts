import { Schema } from "effect";
import { Query } from "sigil/query";
import { sonarKeys } from "./queries.ts";
import { pluginActionClient } from "./plugin-action.ts";

export const SOURCE_NAMES = ["qobuz", "tidal", "deezer", "soundcloud"] as const;
const MEDIA_TYPES = ["track", "album", "playlist", "artist", "label"] as const;
export const CODECS = ["flac", "alac", "opus", "mp3", "vorbis", "aac"] as const;
const COVER_SIZES = ["thumbnail", "small", "large", "original"] as const;
export const QUALITY_CHOICES = ["", "0", "1", "2", "3", "4"] as const;

export const SourceSchema = Schema.Literals(SOURCE_NAMES);
const MediaTypeSchema = Schema.Literals(MEDIA_TYPES);
export const CodecSchema = Schema.Literals(CODECS);
export const CoverSizeSchema = Schema.Literals(COVER_SIZES);
export const QualitySchema = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }));
export const BitDepthSchema = Schema.Literals([16, 24]);

export type SourceValue = (typeof SOURCE_NAMES)[number];
export type CodecValue = (typeof CODECS)[number];
export type QualityChoice = (typeof QUALITY_CHOICES)[number];

export const callStreamripDecoded = pluginActionClient("streamrip");

export const StreamripConfigSchema = Schema.Struct({
  downloadsFolder: Schema.String,
  sourceSubdirectories: Schema.Boolean,
  discSubdirectories: Schema.Boolean,
  concurrency: Schema.Boolean,
  maxConnections: Schema.Int,
  requestsPerMinute: Schema.Int,
  lowerQualityIfNotAvailable: Schema.Boolean,
  defaultQuality: QualitySchema,
  conversion: Schema.Struct({
    enabled: Schema.Boolean,
    codec: CodecSchema,
    samplingRate: Schema.Int,
    bitDepth: BitDepthSchema,
  }),
  artwork: Schema.Struct({
    embed: Schema.Boolean,
    embedSize: CoverSizeSchema,
    embedMaxWidth: Schema.Int,
    saveArtwork: Schema.Boolean,
    savedMaxWidth: Schema.Int,
  }),
  filters: Schema.Struct({
    extras: Schema.Boolean,
    repeats: Schema.Boolean,
    nonAlbums: Schema.Boolean,
    features: Schema.Boolean,
    nonStudioAlbums: Schema.Boolean,
    nonRemaster: Schema.Boolean,
  }),
  lastfm: Schema.Struct({
    source: Schema.Union([SourceSchema, Schema.Literal("")]),
    fallbackSource: Schema.Union([SourceSchema, Schema.Literal("")]),
  }),
});

export const ConfigResponse = Schema.Struct({ config: StreamripConfigSchema });

const SourceStatusSchema = Schema.Struct({
  source: SourceSchema,
  loggedIn: Schema.Boolean,
});

export const SourcesResponse = Schema.Struct({
  sources: Schema.Array(SourceStatusSchema),
});

const DownloadKeySchema = Schema.Struct({
  source: SourceSchema,
  mediaType: MediaTypeSchema,
  id: Schema.String,
});

export const DatabaseResponse = Schema.Struct({
  downloads: Schema.Array(DownloadKeySchema),
  failed: Schema.Array(DownloadKeySchema),
  quarantined: Schema.Array(Schema.String),
});

export const DownloadOutcomeSchema = Schema.Struct({
  url: Schema.String,
  status: Schema.String,
  files: Schema.Array(Schema.String),
  error: Schema.NullOr(Schema.String),
  source: Schema.optionalKey(SourceSchema),
  mediaType: Schema.optionalKey(MediaTypeSchema),
  id: Schema.optionalKey(Schema.String),
});

export const DownloadResponseSchema = Schema.Union([
  DownloadOutcomeSchema,
  Schema.Struct({ results: Schema.Array(DownloadOutcomeSchema) }),
]);

export const RepairResponse = Schema.Struct({
  repaired: Schema.Number,
  remaining: Schema.Number,
  results: Schema.Array(DownloadOutcomeSchema),
});

export const LoginResponse = Schema.Struct({
  source: SourceSchema,
  loggedIn: Schema.Boolean,
  error: Schema.optionalKey(Schema.String),
});

export const ConfigQuery = Query.make({
  name: "plugins/StreamripConfig",
  arg: Schema.Struct({}),
  lookup: () => callStreamripDecoded({ schema: ConfigResponse, action: "config" }),
  keys: () => [sonarKeys("streamrip")],
  staleTime: 0,
});

export const DatabaseQuery = Query.make({
  name: "plugins/StreamripDatabase",
  arg: Schema.Struct({}),
  lookup: () =>
    callStreamripDecoded({
      schema: DatabaseResponse,
      action: "database",
      input: { op: "list" },
    }),
  keys: () => [sonarKeys("streamrip")],
  staleTime: 0,
});
