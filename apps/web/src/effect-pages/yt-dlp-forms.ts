import type { MessageKey } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { t } from "../lib/locale.ts";
import { showToast } from "../lib/toast.ts";
import { failureDetail, pluginActionClient } from "./plugin-action.ts";
import { sonarKeys } from "./queries.ts";

export const AUDIO_FORMATS = ["best", "flac", "m4a", "mp3", "opus", "ogg", "wav"] as const;
export const AudioFormat = Schema.Literals(AUDIO_FORMATS);
export const MEDIA_MODES = ["audio", "video", "both"] as const;
export const MediaMode = Schema.Literals(MEDIA_MODES);
export const VIDEO_FORMATS = ["mp4", "webm", "mkv"] as const;
export const VideoFormat = Schema.Literals(VIDEO_FORMATS);

export const YtdlpConfigSchema = Schema.Struct({
  audioFormat: AudioFormat,
  mediaMode: Schema.optionalKey(MediaMode),
  videoFormat: Schema.optionalKey(VideoFormat),
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  concurrency: Schema.Number,
  cookieFile: Schema.NullOr(Schema.String),
  proxy: Schema.NullOr(Schema.String),
  retries: Schema.Number,
});

export const ConfigResponse = Schema.Struct({
  config: YtdlpConfigSchema,
  defaults: Schema.optionalKey(YtdlpConfigSchema),
});

export const DownloadResponse = Schema.Struct({ jobId: Schema.String });

const DownloadInputSchema = Schema.Struct({
  url: Schema.String,
  audioFormat: AudioFormat,
  mediaMode: MediaMode,
  videoFormat: VideoFormat,
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
});

const ProgressSchema = Schema.Struct({
  status: Schema.NullOr(Schema.String),
  downloadedBytes: Schema.NullOr(Schema.Number),
  totalBytes: Schema.NullOr(Schema.Number),
  speed: Schema.NullOr(Schema.Number),
  etaSeconds: Schema.NullOr(Schema.Number),
  filename: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});

export const JobViewSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  state: Schema.Literals(["running", "done", "failed", "cancelled"]),
  startedAt: Schema.String,
  stalled: Schema.Boolean,
  progress: Schema.NullOr(ProgressSchema),
  files: Schema.Array(Schema.String),
  error: Schema.NullOr(Schema.String),
});

export const JobsResponse = Schema.Struct({
  jobs: Schema.Array(JobViewSchema),
  running: Schema.Number,
});

const CancelResponse = Schema.Struct({ cancelled: Schema.Boolean });
const ClearResponse = Schema.Struct({ cleared: Schema.Number });

export const DoctorResponse = Schema.Struct({
  python: Schema.String,
  ytDlp: Schema.String,
  ffmpegPath: Schema.NullOr(Schema.String),
  ready: Schema.Boolean,
});

export const callYtDlpDecoded = pluginActionClient("yt-dlp");

export const ConfigQuery = Query.make({
  name: "plugins/YtDlpConfig",
  arg: Schema.Struct({}),
  lookup: () => callYtDlpDecoded({ schema: ConfigResponse, action: "config" }),
  keys: () => [sonarKeys("ytdlp")],
  staleTime: 0,
});

export const JobsQuery = Query.make({
  name: "plugins/YtDlpJobs",
  arg: Schema.Struct({}),
  lookup: () => callYtDlpDecoded({ schema: JobsResponse, action: "jobs" }),
  keys: () => [sonarKeys("ytdlp")],
  staleTime: 0,
});

const ConfigFormSchema = Schema.Struct({
  audioFormat: AudioFormat,
  mediaMode: MediaMode,
  videoFormat: VideoFormat,
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  concurrency: Schema.Number,
  retries: Schema.Number,
  proxy: Schema.String,
  cookieFile: Schema.String,
});

export const configFormMachine = valueMachine({
  name: "ytdlp-config-form",
  schema: ConfigFormSchema,
  initial: {
    audioFormat: "best" as const,
    mediaMode: "audio" as const,
    videoFormat: "mp4" as const,
    playlist: false,
    embedMetadata: true,
    embedThumbnail: true,
    concurrency: 1,
    retries: 3,
    proxy: "",
    cookieFile: "",
  },
  events: {
    Hydrated: { config: YtdlpConfigSchema },
    UpdatedAudioFormat: { value: AudioFormat },
    UpdatedMediaMode: { value: MediaMode },
    UpdatedVideoFormat: { value: VideoFormat },
    ToggledPlaylist: { value: Schema.Boolean },
    ToggledMetadata: { value: Schema.Boolean },
    ToggledThumbnail: { value: Schema.Boolean },
    UpdatedConcurrency: { value: Schema.Number },
    UpdatedRetries: { value: Schema.Number },
    UpdatedProxy: { value: Schema.String },
    UpdatedCookieFile: { value: Schema.String },
  },
  on: {
    Hydrated: (_, { config }) => ({
      audioFormat: config.audioFormat,
      mediaMode: config.mediaMode ?? "audio",
      videoFormat: config.videoFormat ?? "mp4",
      playlist: config.playlist,
      embedMetadata: config.embedMetadata,
      embedThumbnail: config.embedThumbnail,
      concurrency: config.concurrency,
      retries: config.retries,
      proxy: config.proxy ?? "",
      cookieFile: config.cookieFile ?? "",
    }),
    UpdatedAudioFormat: (state, { value }) => ({ ...state, audioFormat: value }),
    UpdatedMediaMode: (state, { value }) => ({ ...state, mediaMode: value }),
    UpdatedVideoFormat: (state, { value }) => ({ ...state, videoFormat: value }),
    ToggledPlaylist: (state, { value }) => ({ ...state, playlist: value }),
    ToggledMetadata: (state, { value }) => ({ ...state, embedMetadata: value }),
    ToggledThumbnail: (state, { value }) => ({ ...state, embedThumbnail: value }),
    UpdatedConcurrency: (state, { value }) => ({ ...state, concurrency: value }),
    UpdatedRetries: (state, { value }) => ({ ...state, retries: value }),
    UpdatedProxy: (state, { value }) => ({ ...state, proxy: value }),
    UpdatedCookieFile: (state, { value }) => ({ ...state, cookieFile: value }),
  },
});

const DownloadFormSchema = Schema.Struct({
  url: Schema.String,
  audioFormat: AudioFormat,
  mediaMode: MediaMode,
  videoFormat: VideoFormat,
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
});

export const downloadFormMachine = valueMachine({
  name: "ytdlp-download-form",
  schema: DownloadFormSchema,
  initial: {
    url: "",
    audioFormat: "best" as const,
    mediaMode: "audio" as const,
    videoFormat: "mp4" as const,
    playlist: false,
    embedMetadata: true,
    embedThumbnail: true,
  },
  events: {
    Hydrated: { config: YtdlpConfigSchema },
    UpdatedUrl: { value: Schema.String },
    UpdatedAudioFormat: { value: AudioFormat },
    UpdatedMediaMode: { value: MediaMode },
    UpdatedVideoFormat: { value: VideoFormat },
    ToggledPlaylist: { value: Schema.Boolean },
    ToggledMetadata: { value: Schema.Boolean },
    ToggledThumbnail: { value: Schema.Boolean },
  },
  on: {
    Hydrated: (state, { config }) => ({
      ...state,
      audioFormat: config.audioFormat,
      mediaMode: config.mediaMode ?? "audio",
      videoFormat: config.videoFormat ?? "mp4",
      playlist: config.playlist,
      embedMetadata: config.embedMetadata,
      embedThumbnail: config.embedThumbnail,
    }),
    UpdatedUrl: (state, { value }) => ({ ...state, url: value }),
    UpdatedAudioFormat: (state, { value }) => ({ ...state, audioFormat: value }),
    UpdatedMediaMode: (state, { value }) => ({ ...state, mediaMode: value }),
    UpdatedVideoFormat: (state, { value }) => ({ ...state, videoFormat: value }),
    ToggledPlaylist: (state, { value }) => ({ ...state, playlist: value }),
    ToggledMetadata: (state, { value }) => ({ ...state, embedMetadata: value }),
    ToggledThumbnail: (state, { value }) => ({ ...state, embedThumbnail: value }),
  },
});

export const downloadTask = valueMachine({
  name: "ytdlp-download",
  schema: Schema.Null,
  initial: null,
  task: {
    input: DownloadInputSchema,
    success: Schema.Void,
    error: Schema.Never,
    run: ({ input }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* callYtDlpDecoded({ schema: DownloadResponse, action: "download", input });
        yield* reactivity.invalidate([sonarKeys("ytdlp")]);
        yield* showToast({ message: t("ytdlp.download.started"), tone: "success" });
      }).pipe(
        Effect.catch((error) =>
          showToast({
            message: t("ytdlp.download.failed", { detail: failureDetail(error) }),
            tone: "danger",
          }).pipe(Effect.asVoid),
        ),
      ),
  },
});

const ConfigPatchSchema = Schema.Struct({
  audioFormat: AudioFormat,
  mediaMode: MediaMode,
  videoFormat: VideoFormat,
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  concurrency: Schema.Number,
  retries: Schema.Number,
  cookieFile: Schema.NullOr(Schema.String),
  proxy: Schema.NullOr(Schema.String),
});

export const saveConfigTask = valueMachine({
  name: "ytdlp-save-config",
  schema: Schema.Null,
  initial: null,
  task: {
    input: ConfigPatchSchema,
    success: Schema.NullOr(YtdlpConfigSchema),
    error: Schema.Never,
    run: ({ input }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const response = yield* callYtDlpDecoded({
          schema: ConfigResponse,
          action: "config",
          input: { patch: input },
        });
        yield* reactivity.invalidate([sonarKeys("ytdlp")]);
        yield* showToast({ message: t("ytdlp.config.saved"), tone: "success" });
        return response.config;
      }).pipe(
        Effect.catch((error) =>
          showToast({
            message: t("ytdlp.config.failed", { detail: failureDetail(error) }),
            tone: "danger",
          }).pipe(Effect.as(null)),
        ),
      ),
  },
});

export const cancelTask = valueMachine({
  name: "ytdlp-cancel",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Struct({ jobId: Schema.String }),
    success: Schema.Void,
    error: Schema.Never,
    run: ({ input }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const decoded = yield* callYtDlpDecoded({
          schema: CancelResponse,
          action: "cancel",
          input: { jobId: input.jobId },
        });
        yield* reactivity.invalidate([sonarKeys("ytdlp")]);
        yield* showToast({
          message: decoded.cancelled
            ? t("ytdlp.jobs.cancelledToast")
            : t("ytdlp.jobs.cancelRefused"),
          tone: decoded.cancelled ? "success" : "neutral",
        });
      }).pipe(
        Effect.catch((error) =>
          showToast({
            message: t("ytdlp.jobs.cancelFailed", { detail: failureDetail(error) }),
            tone: "danger",
          }).pipe(Effect.asVoid),
        ),
      ),
  },
});

export const clearTask = valueMachine({
  name: "ytdlp-clear",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Struct({}),
    success: Schema.Void,
    error: Schema.Never,
    run: () =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* callYtDlpDecoded({ schema: ClearResponse, action: "clear" });
        yield* reactivity.invalidate([sonarKeys("ytdlp")]);
        yield* showToast({ message: t("ytdlp.jobs.clearedToast"), tone: "success" });
      }).pipe(
        Effect.catch((error) =>
          showToast({
            message: t("ytdlp.jobs.clearFailed", { detail: failureDetail(error) }),
            tone: "danger",
          }).pipe(Effect.asVoid),
        ),
      ),
  },
});

export const jobsUiMachine = valueMachine({
  name: "ytdlp-jobs-ui",
  schema: Schema.Struct({
    showAll: Schema.Boolean,
    expandedFiles: Schema.Array(Schema.String),
  }),
  initial: { showAll: false, expandedFiles: [] },
  events: {
    ToggledShowAll: {},
    ToggledJobFiles: { jobId: Schema.String },
  },
  on: {
    ToggledShowAll: (state) => ({ ...state, showAll: !state.showAll }),
    ToggledJobFiles: (state, { jobId }) => ({
      ...state,
      expandedFiles: state.expandedFiles.includes(jobId)
        ? state.expandedFiles.filter((id) => id !== jobId)
        : [...state.expandedFiles, jobId],
    }),
  },
});

export const VISIBLE_JOBS_COLLAPSED = 5;
export const VISIBLE_FILES_COLLAPSED = 2;

export const fileBasename = (path: string): string => {
  const parts = path.split(/[\\/]+/u).filter((segment) => segment.length > 0);
  return parts[parts.length - 1] ?? path;
};

export const visibleJobs = (
  jobs: ReadonlyArray<typeof JobViewSchema.Type>,
  showAll: boolean,
): ReadonlyArray<typeof JobViewSchema.Type> =>
  showAll
    ? jobs
    : jobs.filter((job, index) => job.state === "running" || index < VISIBLE_JOBS_COLLAPSED);

export const doctorMachine = valueMachine({
  name: "ytdlp-doctor",
  schema: Schema.Struct({
    loading: Schema.Boolean,
    result: Schema.NullOr(DoctorResponse),
    error: Schema.String,
  }),
  initial: { loading: false, result: null, error: "" },
  events: {
    Started: {},
    Loaded: { result: DoctorResponse },
    Failed: { message: Schema.String },
  },
  on: {
    Started: (state) => ({ ...state, loading: true, error: "" }),
    Loaded: (state, { result }) => ({ ...state, loading: false, result }),
    Failed: (state, { message }) => ({ ...state, loading: false, error: message }),
  },
});

const formatLabels: Readonly<Record<(typeof AUDIO_FORMATS)[number], MessageKey>> = {
  best: "ytdlp.format.best",
  flac: "ytdlp.format.flac",
  m4a: "ytdlp.format.m4a",
  mp3: "ytdlp.format.mp3",
  opus: "ytdlp.format.opus",
  ogg: "ytdlp.format.ogg",
  wav: "ytdlp.format.wav",
};

const mediaModeLabels: Readonly<Record<(typeof MEDIA_MODES)[number], MessageKey>> = {
  audio: "ytdlp.mode.audio",
  video: "ytdlp.mode.video",
  both: "ytdlp.mode.both",
};

const videoFormatLabels: Readonly<Record<(typeof VIDEO_FORMATS)[number], MessageKey>> = {
  mp4: "ytdlp.videoFormat.mp4",
  webm: "ytdlp.videoFormat.webm",
  mkv: "ytdlp.videoFormat.mkv",
};

export const formatLabel = (format: (typeof AUDIO_FORMATS)[number]): string =>
  t(formatLabels[format]);

export const mediaModeLabel = (mode: (typeof MEDIA_MODES)[number]): string =>
  t(mediaModeLabels[mode]);

export const videoFormatLabel = (format: (typeof VIDEO_FORMATS)[number]): string =>
  t(videoFormatLabels[format]);

export const parseAudioFormat = (value: string): (typeof AUDIO_FORMATS)[number] | null =>
  Option.getOrNull(Schema.decodeUnknownOption(AudioFormat)(value));

export const parseMediaMode = (value: string): (typeof MEDIA_MODES)[number] | null =>
  Option.getOrNull(Schema.decodeUnknownOption(MediaMode)(value));

export const parseVideoFormat = (value: string): (typeof VIDEO_FORMATS)[number] | null =>
  Option.getOrNull(Schema.decodeUnknownOption(VideoFormat)(value));

export const jobStateLabels: Readonly<Record<(typeof JobViewSchema.Type)["state"], MessageKey>> = {
  running: "ytdlp.jobs.running",
  done: "ytdlp.jobs.done",
  failed: "ytdlp.jobs.failed",
  cancelled: "ytdlp.jobs.cancelled",
};

export const jobPercent = (job: typeof JobViewSchema.Type): number | null => {
  const progress = job.progress;
  if (
    progress === null ||
    progress.downloadedBytes === null ||
    progress.totalBytes === null ||
    progress.totalBytes <= 0
  ) {
    return null;
  }
  return Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100));
};

export const jobProgress = (job: typeof JobViewSchema.Type): string => {
  const percent = jobPercent(job);
  if (percent !== null) return t("ytdlp.jobs.progress", { percent: String(percent) });
  return job.progress?.message ?? job.progress?.filename ?? "";
};
