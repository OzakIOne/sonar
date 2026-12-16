import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { computed, onCleanup, watch } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { showToast } from "../lib/toast.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { ApiFailure, decodeInto, fetchFailure, sonarKeys } from "./queries.ts";

const t = createTranslator("fr");

const AUDIO_FORMATS = ["best", "flac", "m4a", "mp3", "opus", "ogg", "wav"] as const;
const AudioFormat = Schema.Literals(AUDIO_FORMATS);

const styles = {
  grid: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
    gap: "4",
    alignItems: "start",
  }),
  card: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  form: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  field: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
  }),
  toggle: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
  }),
  check: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    fontSize: "sm",
    cursor: "pointer",
  }),
  hint: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "xs",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  jobs: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  job: css.class({
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: "3",
    paddingBlock: "2",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  jobText: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    minWidth: "0",
  }),
  jobUrl: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "xs",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  doctorRows: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
  }),
};

const YtdlpConfigSchema = Schema.Struct({
  audioFormat: AudioFormat,
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  concurrency: Schema.Number,
  cookieFile: Schema.NullOr(Schema.String),
  proxy: Schema.NullOr(Schema.String),
  retries: Schema.Number,
});

const ConfigResponse = Schema.Struct({
  config: YtdlpConfigSchema,
  defaults: Schema.optionalKey(YtdlpConfigSchema),
});

const DownloadResponse = Schema.Struct({ jobId: Schema.String });

const DownloadInputSchema = Schema.Struct({
  url: Schema.String,
  audioFormat: AudioFormat,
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

const JobViewSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  state: Schema.Literals(["running", "done", "failed", "cancelled"]),
  startedAt: Schema.String,
  stalled: Schema.Boolean,
  progress: Schema.NullOr(ProgressSchema),
  files: Schema.Array(Schema.String),
  error: Schema.NullOr(Schema.String),
});

const JobsResponse = Schema.Struct({
  jobs: Schema.Array(JobViewSchema),
  running: Schema.Number,
});

const CancelResponse = Schema.Struct({ cancelled: Schema.Boolean });

const DoctorResponse = Schema.Struct({
  python: Schema.String,
  ytDlp: Schema.String,
  ffmpegPath: Schema.NullOr(Schema.String),
  ready: Schema.Boolean,
});

const PluginFailure = Schema.Struct({
  error: Schema.String,
  code: Schema.optionalKey(Schema.String),
});

const callYtDlp = (action: string, input: Schema.Json = {}) =>
  fetchFailure(() => api.plugins.action({ pluginId: "yt-dlp", action, input }));

const callYtDlpDecoded = <Decoded extends Schema.Top>(options: {
  readonly schema: Decoded;
  readonly action: string;
  readonly input?: Schema.Json;
}) =>
  callYtDlp(options.action, options.input ?? {}).pipe(
    Effect.flatMap((response) => {
      const failure = Option.getOrNull(Schema.decodeUnknownOption(PluginFailure)(response.result));
      if (failure !== null) {
        return Effect.fail(
          new ApiFailure({
            code: failure.code ?? "plugin_error",
            detail: failure.error,
            status: 200,
          }),
        );
      }
      return decodeInto(options.schema)(response.result);
    }),
  );

const ConfigQuery = Query.make({
  name: "plugins/YtDlpConfig",
  arg: Schema.Struct({}),
  lookup: () => callYtDlpDecoded({ schema: ConfigResponse, action: "config" }),
  keys: () => [sonarKeys("ytdlp")],
  staleTime: 0,
});

const JobsQuery = Query.make({
  name: "plugins/YtDlpJobs",
  arg: Schema.Struct({}),
  lookup: () => callYtDlpDecoded({ schema: JobsResponse, action: "jobs" }),
  keys: () => [sonarKeys("ytdlp")],
  staleTime: 0,
});

const ConfigFormSchema = Schema.Struct({
  audioFormat: AudioFormat,
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  concurrency: Schema.Number,
  retries: Schema.Number,
  proxy: Schema.String,
  cookieFile: Schema.String,
});

const defaultConfigFields = {
  audioFormat: "best" as const,
  playlist: false,
  embedMetadata: true,
  embedThumbnail: true,
  concurrency: 1,
  retries: 3,
  proxy: "",
  cookieFile: "",
};

const configFormMachine = valueMachine({
  name: "ytdlp-config-form",
  schema: ConfigFormSchema,
  initial: defaultConfigFields,
  events: {
    Hydrated: { config: YtdlpConfigSchema },
    UpdatedAudioFormat: { value: AudioFormat },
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
      playlist: config.playlist,
      embedMetadata: config.embedMetadata,
      embedThumbnail: config.embedThumbnail,
      concurrency: config.concurrency,
      retries: config.retries,
      proxy: config.proxy ?? "",
      cookieFile: config.cookieFile ?? "",
    }),
    UpdatedAudioFormat: (state, { value }) => ({ ...state, audioFormat: value }),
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
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
});

const downloadFormMachine = valueMachine({
  name: "ytdlp-download-form",
  schema: DownloadFormSchema,
  initial: {
    url: "",
    audioFormat: "best" as const,
    playlist: false,
    embedMetadata: true,
    embedThumbnail: true,
  },
  events: {
    Hydrated: { config: YtdlpConfigSchema },
    UpdatedUrl: { value: Schema.String },
    UpdatedAudioFormat: { value: AudioFormat },
    ToggledPlaylist: { value: Schema.Boolean },
    ToggledMetadata: { value: Schema.Boolean },
    ToggledThumbnail: { value: Schema.Boolean },
  },
  on: {
    Hydrated: (state, { config }) => ({
      ...state,
      audioFormat: config.audioFormat,
      playlist: config.playlist,
      embedMetadata: config.embedMetadata,
      embedThumbnail: config.embedThumbnail,
    }),
    UpdatedUrl: (state, { value }) => ({ ...state, url: value }),
    UpdatedAudioFormat: (state, { value }) => ({ ...state, audioFormat: value }),
    ToggledPlaylist: (state, { value }) => ({ ...state, playlist: value }),
    ToggledMetadata: (state, { value }) => ({ ...state, embedMetadata: value }),
    ToggledThumbnail: (state, { value }) => ({ ...state, embedThumbnail: value }),
  },
});

const detailOf = (error: ApiFailure): string =>
  error.detail.length > 0 ? error.detail : error.code;

const downloadTask = valueMachine({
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
            message: t("ytdlp.download.failed", { detail: detailOf(error) }),
            tone: "danger",
          }).pipe(Effect.asVoid),
        ),
      ),
  },
});

const ConfigPatchSchema = Schema.Struct({
  audioFormat: AudioFormat,
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  concurrency: Schema.Number,
  retries: Schema.Number,
  cookieFile: Schema.NullOr(Schema.String),
  proxy: Schema.NullOr(Schema.String),
});

const saveConfigTask = valueMachine({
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
            message: t("ytdlp.config.failed", { detail: detailOf(error) }),
            tone: "danger",
          }).pipe(Effect.as(null)),
        ),
      ),
  },
});

const cancelTask = valueMachine({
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
            message: t("ytdlp.jobs.cancelFailed", { detail: detailOf(error) }),
            tone: "danger",
          }).pipe(Effect.asVoid),
        ),
      ),
  },
});

const DoctorStateSchema = Schema.Struct({
  loading: Schema.Boolean,
  result: Schema.NullOr(DoctorResponse),
  error: Schema.String,
});

const doctorMachine = valueMachine({
  name: "ytdlp-doctor",
  schema: DoctorStateSchema,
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

const clampInt = (options: {
  readonly raw: string;
  readonly fallback: number;
  readonly minimum: number;
  readonly maximum: number;
}): number => {
  const value = Number.parseInt(options.raw, 10);
  if (!Number.isFinite(value)) return options.fallback;
  return Math.max(options.minimum, Math.min(options.maximum, value));
};

const formatLabels: Readonly<Record<(typeof AUDIO_FORMATS)[number], MessageKey>> = {
  best: "ytdlp.format.best",
  flac: "ytdlp.format.flac",
  m4a: "ytdlp.format.m4a",
  mp3: "ytdlp.format.mp3",
  opus: "ytdlp.format.opus",
  ogg: "ytdlp.format.ogg",
  wav: "ytdlp.format.wav",
};

const formatLabel = (format: (typeof AUDIO_FORMATS)[number]): string => t(formatLabels[format]);

const parseAudioFormat = (value: string): (typeof AUDIO_FORMATS)[number] | null =>
  Option.getOrNull(Schema.decodeUnknownOption(AudioFormat)(value));

const jobStateLabels: Readonly<Record<(typeof JobViewSchema.Type)["state"], MessageKey>> = {
  running: "ytdlp.jobs.running",
  done: "ytdlp.jobs.done",
  failed: "ytdlp.jobs.failed",
  cancelled: "ytdlp.jobs.cancelled",
};

const jobStateLabel = (state: (typeof JobViewSchema.Type)["state"]): string =>
  t(jobStateLabels[state]);

const jobProgress = (job: typeof JobViewSchema.Type): string => {
  const progress = job.progress;
  if (progress === null) return "";
  if (
    progress.downloadedBytes !== null &&
    progress.totalBytes !== null &&
    progress.totalBytes > 0
  ) {
    const percent = Math.min(
      100,
      Math.round((progress.downloadedBytes / progress.totalBytes) * 100),
    );
    return t("ytdlp.jobs.progress", { percent: String(percent) });
  }
  return progress.message ?? progress.filename ?? "";
};

const formatOptions = () =>
  AUDIO_FORMATS.map((format) => h.option({ value: format }, formatLabel(format)));

export const YtDlpPanel = component(() =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const configResult = yield* ConfigQuery.use(() => ({}));
    const jobsResult = yield* JobsQuery.use(() => ({}));
    const configForm = yield* useMachine(configFormMachine);
    const downloadForm = yield* useMachine(downloadFormMachine);
    const download = yield* useMachine(downloadTask);
    const saveConfig = yield* useMachine(saveConfigTask);
    const cancel = yield* useMachine(cancelTask);
    const doctor = yield* useMachine(doctorMachine);

    let configHydrated = false;
    let downloadHydrated = false;
    watch(() => {
      const current = configResult();
      if (!AsyncResult.isSuccess(current)) return;
      if (!configHydrated) {
        configHydrated = true;
        configForm.send.Hydrated({ config: current.value.config });
      }
      if (!downloadHydrated) {
        downloadHydrated = true;
        downloadForm.send.Hydrated({ config: current.value.config });
      }
    });

    const configReady = computed(() => AsyncResult.isSuccess(configResult()));

    watch(() => {
      const saved = saveConfig.result();
      if (saved !== undefined && saved !== null) {
        downloadForm.send.Hydrated({ config: saved });
      }
    });

    let jobTimer: ReturnType<typeof setInterval> | undefined;
    const stopJobPolling = () => {
      if (jobTimer === undefined) return;
      clearInterval(jobTimer);
      jobTimer = undefined;
    };
    watch(() => {
      const current = jobsResult();
      const running =
        AsyncResult.isSuccess(current) && current.value.jobs.some((job) => job.state === "running");
      if (!running) {
        stopJobPolling();
        return;
      }
      if (jobTimer === undefined) {
        jobTimer = setInterval(() => {
          void run(reactivity.invalidate([sonarKeys("ytdlp")]));
        }, 2000);
      }
    });
    onCleanup(stopJobPolling);

    const configFailed = computed(() => AsyncResult.isFailure(configResult()));
    const refresh = () => {
      void run(reactivity.invalidate([sonarKeys("ytdlp")]));
    };

    const submitDownload = () => {
      const value = downloadForm.value();
      const url = value.url.trim();
      if (url.length === 0) return;
      download.run({ ...value, url });
    };

    const submitConfig = () => {
      const value = configForm.value();
      saveConfig.run({
        audioFormat: value.audioFormat,
        playlist: value.playlist,
        embedMetadata: value.embedMetadata,
        embedThumbnail: value.embedThumbnail,
        concurrency: clampInt({
          raw: String(value.concurrency),
          fallback: 1,
          minimum: 1,
          maximum: 8,
        }),
        retries: clampInt({
          raw: String(value.retries),
          fallback: 0,
          minimum: 0,
          maximum: 10,
        }),
        cookieFile: value.cookieFile.trim().length > 0 ? value.cookieFile.trim() : null,
        proxy: value.proxy.trim().length > 0 ? value.proxy.trim() : null,
      });
    };

    const checkDoctor = () => {
      if (doctor.value().loading) return;
      doctor.send.Started();
      void run(
        callYtDlpDecoded({ schema: DoctorResponse, action: "doctor" }).pipe(
          Effect.match({
            onSuccess: (result) => doctor.send.Loaded({ result }),
            onFailure: (error) => doctor.send.Failed({ message: detailOf(error) }),
          }),
        ),
      );
    };

    const toggleField = (options: {
      readonly checked: () => boolean;
      readonly onChange: (checked: boolean) => void;
      readonly label: string;
      readonly hint: string;
    }) =>
      h.div(
        { class: styles.toggle },
        h.label(
          { class: styles.check },
          h.input({
            type: "checkbox",
            checked: options.checked,
            onChange: (event) => options.onChange(event.currentTarget.checked),
          }),
          h.span(options.label),
        ),
        h.p({ class: `muted ${ui.muted} ${styles.hint}` }, options.hint),
      );

    const downloadFormView = () =>
      h.div(
        { class: styles.form },
        h.label({ for: "ytdlp-url", class: ui.label }, t("ytdlp.url")),
        h.input({
          id: "ytdlp-url",
          type: "url",
          class: `input ${ui.input}`,
          autocomplete: "off",
          placeholder: t("ytdlp.urlPlaceholder"),
          value: () => downloadForm.value().url,
          onInput: (event) => downloadForm.send.UpdatedUrl({ value: event.currentTarget.value }),
        }),
        h.label({ for: "ytdlp-format", class: ui.label }, t("ytdlp.format")),
        h.select(
          {
            id: "ytdlp-format",
            class: `select ${ui.select}`,
            value: () => downloadForm.value().audioFormat,
            onChange: (event) => {
              const parsed = parseAudioFormat(event.currentTarget.value);
              if (parsed !== null) downloadForm.send.UpdatedAudioFormat({ value: parsed });
            },
          },
          ...formatOptions(),
        ),
        toggleField({
          checked: () => downloadForm.value().embedThumbnail,
          onChange: (value) => downloadForm.send.ToggledThumbnail({ value }),
          label: t("ytdlp.embedThumbnail"),
          hint: t("ytdlp.embedThumbnailHint"),
        }),
        toggleField({
          checked: () => downloadForm.value().embedMetadata,
          onChange: (value) => downloadForm.send.ToggledMetadata({ value }),
          label: t("ytdlp.embedMetadata"),
          hint: t("ytdlp.embedMetadataHint"),
        }),
        toggleField({
          checked: () => downloadForm.value().playlist,
          onChange: (value) => downloadForm.send.ToggledPlaylist({ value }),
          label: t("ytdlp.playlist"),
          hint: t("ytdlp.playlistHint"),
        }),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
              disabled: () => download.running() || downloadForm.value().url.trim().length === 0,
              onClick: submitDownload,
            },
            () => (download.running() ? t("ytdlp.download.running") : t("ytdlp.download.submit")),
          ),
        ),
      );

    const configFormView = () => {
      const value = configForm.value;
      return h.div(
        { class: styles.form },
        h.label({ for: "ytdlp-default-format", class: ui.label }, t("ytdlp.config.format")),
        h.select(
          {
            id: "ytdlp-default-format",
            class: `select ${ui.select}`,
            value: () => value().audioFormat,
            onChange: (event) => {
              const parsed = parseAudioFormat(event.currentTarget.value);
              if (parsed !== null) configForm.send.UpdatedAudioFormat({ value: parsed });
            },
          },
          ...formatOptions(),
        ),
        toggleField({
          checked: () => value().embedThumbnail,
          onChange: (checked) => configForm.send.ToggledThumbnail({ value: checked }),
          label: t("ytdlp.config.embedThumbnail"),
          hint: t("ytdlp.embedThumbnailHint"),
        }),
        toggleField({
          checked: () => value().embedMetadata,
          onChange: (checked) => configForm.send.ToggledMetadata({ value: checked }),
          label: t("ytdlp.config.embedMetadata"),
          hint: t("ytdlp.embedMetadataHint"),
        }),
        toggleField({
          checked: () => value().playlist,
          onChange: (checked) => configForm.send.ToggledPlaylist({ value: checked }),
          label: t("ytdlp.config.playlist"),
          hint: t("ytdlp.playlistHint"),
        }),
        h.div(
          { class: styles.grid },
          h.div(
            { class: styles.field },
            h.label({ for: "ytdlp-concurrency", class: ui.label }, t("ytdlp.concurrency")),
            h.input({
              id: "ytdlp-concurrency",
              type: "number",
              min: "1",
              max: "8",
              class: `input ${ui.input}`,
              value: () => String(value().concurrency),
              onInput: (event) =>
                configForm.send.UpdatedConcurrency({
                  value: clampInt({
                    raw: event.currentTarget.value,
                    fallback: value().concurrency,
                    minimum: 1,
                    maximum: 8,
                  }),
                }),
            }),
          ),
          h.div(
            { class: styles.field },
            h.label({ for: "ytdlp-retries", class: ui.label }, t("ytdlp.retries")),
            h.input({
              id: "ytdlp-retries",
              type: "number",
              min: "0",
              max: "10",
              class: `input ${ui.input}`,
              value: () => String(value().retries),
              onInput: (event) =>
                configForm.send.UpdatedRetries({
                  value: clampInt({
                    raw: event.currentTarget.value,
                    fallback: value().retries,
                    minimum: 0,
                    maximum: 10,
                  }),
                }),
            }),
          ),
        ),
        h.div(
          { class: styles.field },
          h.label({ for: "ytdlp-proxy", class: ui.label }, t("ytdlp.proxy")),
          h.input({
            id: "ytdlp-proxy",
            type: "text",
            class: `input ${ui.input}`,
            placeholder: t("ytdlp.proxyPlaceholder"),
            autocomplete: "off",
            value: () => value().proxy,
            onInput: (event) => configForm.send.UpdatedProxy({ value: event.currentTarget.value }),
          }),
        ),
        h.div(
          { class: styles.field },
          h.label({ for: "ytdlp-cookie-file", class: ui.label }, t("ytdlp.cookieFile")),
          h.input({
            id: "ytdlp-cookie-file",
            type: "text",
            class: `input ${ui.input}`,
            placeholder: t("ytdlp.cookieFilePlaceholder"),
            autocomplete: "off",
            value: () => value().cookieFile,
            onInput: (event) =>
              configForm.send.UpdatedCookieFile({ value: event.currentTarget.value }),
          }),
        ),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
              disabled: () => saveConfig.running() || !configReady(),
              onClick: submitConfig,
            },
            t("ytdlp.config.save"),
          ),
        ),
      );
    };

    const jobsView = () =>
      AsyncResult.match(jobsResult(), {
        onInitial: () => SkeletonRows(2),
        onFailure: () => LoadError({ message: t("ytdlp.jobs.loadFailed"), onRetry: refresh }),
        onSuccess: ({ value }) =>
          value.jobs.length === 0
            ? h.p({ class: `muted ${ui.muted}` }, t("ytdlp.jobs.empty"))
            : h.div(
                { class: styles.jobs },
                For({
                  each: () => value.jobs,
                  key: (job) => job.id,
                  children: (job) =>
                    h.div(
                      { class: styles.job },
                      h.div(
                        { class: styles.jobText },
                        h.div(
                          { class: ui.rowBetween },
                          h.span({ class: ui.badge }, jobStateLabel(job.state)),
                          job.stalled ? h.span({ class: ui.badge }, t("ytdlp.jobs.stalled")) : null,
                          h.span({ class: `muted ${ui.muted}` }, jobProgress(job)),
                        ),
                        h.p({ class: styles.jobUrl, title: job.url }, job.url),
                        job.files.length > 0
                          ? h.small({ class: `muted ${ui.muted}` }, job.files.join(", "))
                          : null,
                        job.error !== null
                          ? h.p({ class: `error ${ui.error}`, role: "alert" }, job.error)
                          : null,
                      ),
                      job.state === "running"
                        ? h.button(
                            {
                              type: "button",
                              class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                              disabled: cancel.running,
                              onClick: () => cancel.run({ jobId: job.id }),
                            },
                            t("ytdlp.jobs.cancel"),
                          )
                        : null,
                    ),
                }),
              ),
      });

    const doctorView = () => {
      const current = doctor.value();
      return h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.h2({ class: ui.sectionTitle }, t("ytdlp.doctor.title")),
        h.p({ class: `muted ${ui.muted}` }, t("ytdlp.doctor.intro")),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
              disabled: current.loading,
              onClick: checkDoctor,
            },
            current.loading ? t("ytdlp.doctor.running") : t("ytdlp.doctor.run"),
          ),
        ),
        current.error.length > 0
          ? h.p(
              { class: `error ${ui.error}`, role: "alert" },
              t("ytdlp.doctor.failed", {
                detail: current.error,
              }),
            )
          : null,
        current.result === null
          ? null
          : h.div(
              { class: styles.doctorRows },
              h.span(
                { class: ui.badge },
                current.result.ready ? t("ytdlp.doctor.ready") : t("ytdlp.doctor.notReady"),
              ),
              h.span(
                { class: `muted ${ui.muted}` },
                `${t("ytdlp.doctor.python")}: ${current.result.python}`,
              ),
              h.span(
                { class: `muted ${ui.muted}` },
                `${t("ytdlp.doctor.ytdlp")}: ${current.result.ytDlp}`,
              ),
              h.span(
                { class: `muted ${ui.muted}` },
                `${t("ytdlp.doctor.ffmpeg")}: ${current.result.ffmpegPath ?? "—"}`,
              ),
            ),
      );
    };

    return h.div(
      { class: `ytdlp-panel ${styles.grid}` },
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.h2({ class: ui.sectionTitle }, t("ytdlp.download.title")),
        h.p({ class: `muted ${ui.muted}` }, t("ytdlp.download.intro")),
        downloadFormView(),
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.h2({ class: ui.sectionTitle }, t("ytdlp.config.title")),
        h.p({ class: `muted ${ui.muted}` }, t("ytdlp.config.intro")),
        Show({
          when: configFailed,
          children: () => LoadError({ message: t("ytdlp.config.loadFailed"), onRetry: refresh }),
        }),
        configFormView(),
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.div(
          { class: ui.rowBetween },
          h.h2({ class: ui.sectionTitle }, t("ytdlp.jobs.title")),
          h.button(
            {
              type: "button",
              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
              onClick: refresh,
            },
            t("ytdlp.jobs.refresh"),
          ),
        ),
        jobsView,
      ),
      doctorView,
    );
  }),
);
