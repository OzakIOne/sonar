import { Schema } from "effect";
import {
  AUDIO_FORMATS,
  MAX_QUERY_LENGTH,
  MAX_URL_LENGTH,
  MEDIA_MODES,
  VIDEO_FORMATS,
} from "./config.ts";

const AudioFormat = Schema.Literals(AUDIO_FORMATS);
const MediaMode = Schema.Literals(MEDIA_MODES);
const VideoFormat = Schema.Literals(VIDEO_FORMATS);
const Url = Schema.String.check(Schema.isMaxLength(MAX_URL_LENGTH));
const Query = Schema.String.check(Schema.isMaxLength(MAX_QUERY_LENGTH));

export const NormalizedItem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  album: Schema.NullOr(Schema.String),
  durationMs: Schema.Number,
  uploadDate: Schema.NullOr(Schema.String),
  isLive: Schema.Boolean,
  webpageUrl: Schema.NullOr(Schema.String),
  thumbnailUrl: Schema.NullOr(Schema.String),
  extractor: Schema.NullOr(Schema.String),
});

export type NormalizedItem = typeof NormalizedItem.Type;

export const DownloadedItem = Schema.Struct({
  ...NormalizedItem.fields,
  files: Schema.Array(Schema.String),
});

export type DownloadedItem = typeof DownloadedItem.Type;

export const InfoResponse = Schema.Struct({ item: NormalizedItem });

export const SearchResponse = Schema.Struct({
  query: Schema.String,
  items: Schema.Array(NormalizedItem),
});

export const DoctorResponse = Schema.Struct({
  python: Schema.String,
  ytDlp: Schema.String,
  ffmpegPath: Schema.NullOr(Schema.String),
  ready: Schema.Boolean,
});

export type DoctorResponse = typeof DoctorResponse.Type;

export const Progress = Schema.Struct({
  status: Schema.NullOr(Schema.String),
  downloadedBytes: Schema.NullOr(Schema.Number),
  totalBytes: Schema.NullOr(Schema.Number),
  speed: Schema.NullOr(Schema.Number),
  etaSeconds: Schema.NullOr(Schema.Number),
  filename: Schema.NullOr(Schema.String),
  postprocessor: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});

export type Progress = typeof Progress.Type;

export const JobSuccess = Schema.Struct({
  ok: Schema.Literal(true),
  startedAt: Schema.String,
  finishedAt: Schema.String,
  item: DownloadedItem,
});

export const JobFailure = Schema.Struct({
  ok: Schema.Literal(false),
  startedAt: Schema.String,
  finishedAt: Schema.String,
  code: Schema.String,
  message: Schema.String,
});

export const JobResult = Schema.Union([JobSuccess, JobFailure]);

export type JobResult = typeof JobResult.Type;

export const JobRecord = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  pid: Schema.Number,
  startedAt: Schema.String,
  inboxDir: Schema.String,
  cancelledAt: Schema.NullOr(Schema.String),
});

export type JobRecord = typeof JobRecord.Type;

export const DownloadInput = Schema.Struct({
  url: Url,
  audioFormat: Schema.optionalKey(AudioFormat),
  mediaMode: Schema.optionalKey(MediaMode),
  videoFormat: Schema.optionalKey(VideoFormat),
  playlist: Schema.optionalKey(Schema.Boolean),
  embedMetadata: Schema.optionalKey(Schema.Boolean),
  embedThumbnail: Schema.optionalKey(Schema.Boolean),
});

export type DownloadInput = typeof DownloadInput.Type;

export const JobRequest = Schema.Struct({
  url: Url,
  audioFormat: AudioFormat,
  mediaMode: MediaMode,
  videoFormat: VideoFormat,
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  cookieFile: Schema.NullOr(Schema.String),
  proxy: Schema.NullOr(Schema.String),
  retries: Schema.Int,
});

export type JobRequest = typeof JobRequest.Type;

export const InfoInput = Schema.Struct({
  url: Url,
  playlist: Schema.optionalKey(Schema.Boolean),
});

export const SearchInput = Schema.Struct({
  query: Query,
  limit: Schema.optionalKey(Schema.Int),
});

export const JobIdInput = Schema.Struct({ jobId: Schema.String });

export const ConfigInput = Schema.Struct({
  patch: Schema.optionalKey(Schema.Unknown),
});
