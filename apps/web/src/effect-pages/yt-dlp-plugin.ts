import { Effect, FiberSet } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine } from "sigil/machine";
import { component, For, Show } from "sigil/render";
import { computed, onCleanup, watch } from "sigil/signal";
import { t } from "../lib/locale.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { clampInteger, failureDetail } from "./plugin-action.ts";
import { sonarKeys } from "./queries.ts";
import {
  AUDIO_FORMATS,
  ConfigQuery,
  DoctorResponse,
  JobsQuery,
  MEDIA_MODES,
  VIDEO_FORMATS,
  VISIBLE_FILES_COLLAPSED,
  VISIBLE_JOBS_COLLAPSED,
  type JobViewSchema,
  callYtDlpDecoded,
  cancelTask,
  clearTask,
  configFormMachine,
  doctorMachine,
  downloadFormMachine,
  downloadTask,
  fileBasename,
  formatLabel,
  jobPercent,
  jobProgress,
  jobStateLabels,
  jobsUiMachine,
  mediaModeLabel,
  parseAudioFormat,
  parseMediaMode,
  parseVideoFormat,
  saveConfigTask,
  videoFormatLabel,
  visibleJobs,
} from "./yt-dlp-forms.ts";
import { ytDlpStyles as styles } from "./yt-dlp-styles.ts";

const jobBadgeTone = (state: (typeof JobViewSchema.Type)["state"]): string => {
  switch (state) {
    case "running":
      return styles.badgeRunning;
    case "done":
      return styles.badgeDone;
    case "failed":
      return styles.badgeFailed;
    case "cancelled":
      return "";
  }
};

const formatOptions = () =>
  AUDIO_FORMATS.map((format) => h.option({ value: format }, formatLabel(format)));

const mediaModeOptions = () =>
  MEDIA_MODES.map((mode) => h.option({ value: mode }, mediaModeLabel(mode)));

const videoFormatOptions = () =>
  VIDEO_FORMATS.map((format) => h.option({ value: format }, videoFormatLabel(format)));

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
    const clear = yield* useMachine(clearTask);
    const jobsUi = yield* useMachine(jobsUiMachine);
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
    const needsAudioFormat = computed(() => downloadForm.value().mediaMode !== "video");
    const needsVideoFormat = computed(() => downloadForm.value().mediaMode !== "audio");
    const jobsCount = computed(() => {
      const current = jobsResult();
      return AsyncResult.isSuccess(current) ? current.value.jobs.length : 0;
    });
    const hasFinishedJobs = computed(() => {
      const current = jobsResult();
      return (
        AsyncResult.isSuccess(current) && current.value.jobs.some((job) => job.state !== "running")
      );
    });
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
        mediaMode: value.mediaMode,
        videoFormat: value.videoFormat,
        playlist: value.playlist,
        embedMetadata: value.embedMetadata,
        embedThumbnail: value.embedThumbnail,
        concurrency: clampInteger({
          raw: String(value.concurrency),
          fallback: 1,
          minimum: 1,
          maximum: 8,
        }),
        retries: clampInteger({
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
            onFailure: (error) => doctor.send.Failed({ message: failureDetail(error) }),
          }),
        ),
      );
    };

    const toggleField = (options: {
      readonly checked: () => boolean;
      readonly onChange: (checked: boolean) => void;
      readonly label: string;
      readonly hint: string;
      readonly tile?: boolean;
    }) =>
      h.div(
        { class: options.tile === true ? styles.toggleTile : styles.toggleRow },
        h.label(
          { class: styles.check },
          h.input({
            type: "checkbox",
            class: styles.checkbox,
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
        h.div(
          { class: styles.field },
          h.span({ class: styles.label }, t("ytdlp.mode")),
          h.div(
            { class: styles.modeSwitch, role: "group", "aria-label": t("ytdlp.mode") },
            ...MEDIA_MODES.map((mode) =>
              h.button(
                {
                  type: "button",
                  class: () =>
                    downloadForm.value().mediaMode === mode
                      ? styles.modeButtonActive
                      : styles.modeButton,
                  "aria-pressed": () =>
                    downloadForm.value().mediaMode === mode ? "true" : "false",
                  onClick: () => downloadForm.send.UpdatedMediaMode({ value: mode }),
                },
                mediaModeLabel(mode),
              ),
            ),
          ),
        ),
        h.div(
          { class: styles.heroBar },
          h.div(
            { class: styles.field },
            h.label({ for: "ytdlp-url", class: styles.label }, t("ytdlp.url")),
            h.input({
              id: "ytdlp-url",
              type: "url",
              class: `input ${ui.input} ${styles.control}`,
              autocomplete: "off",
              placeholder: t("ytdlp.urlPlaceholder"),
              value: () => downloadForm.value().url,
              onInput: (event) =>
                downloadForm.send.UpdatedUrl({ value: event.currentTarget.value }),
            }),
          ),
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
        h.div(
          { class: styles.twoCol },
          Show({
            when: needsAudioFormat,
            children: () =>
              h.div(
                { class: styles.field },
                h.label({ for: "ytdlp-format", class: styles.label }, t("ytdlp.format")),
                h.select(
                  {
                    id: "ytdlp-format",
                    class: `select ${ui.select} ${styles.control}`,
                    value: () => downloadForm.value().audioFormat,
                    onChange: (event) => {
                      const parsed = parseAudioFormat(event.currentTarget.value);
                      if (parsed !== null) downloadForm.send.UpdatedAudioFormat({ value: parsed });
                    },
                  },
                  ...formatOptions(),
                ),
              ),
          }),
          Show({
            when: needsVideoFormat,
            children: () =>
              h.div(
                { class: styles.field },
                h.label({ for: "ytdlp-video-format", class: styles.label }, t("ytdlp.videoFormat")),
                h.select(
                  {
                    id: "ytdlp-video-format",
                    class: `select ${ui.select} ${styles.control}`,
                    value: () => downloadForm.value().videoFormat,
                    onChange: (event) => {
                      const parsed = parseVideoFormat(event.currentTarget.value);
                      if (parsed !== null) downloadForm.send.UpdatedVideoFormat({ value: parsed });
                    },
                  },
                  ...videoFormatOptions(),
                ),
              ),
          }),
        ),
        h.div(
          { class: styles.toggleGrid },
          toggleField({
            checked: () => downloadForm.value().embedThumbnail,
            onChange: (value) => downloadForm.send.ToggledThumbnail({ value }),
            label: t("ytdlp.embedThumbnail"),
            hint: t("ytdlp.embedThumbnailHint"),
            tile: true,
          }),
          toggleField({
            checked: () => downloadForm.value().embedMetadata,
            onChange: (value) => downloadForm.send.ToggledMetadata({ value }),
            label: t("ytdlp.embedMetadata"),
            hint: t("ytdlp.embedMetadataHint"),
            tile: true,
          }),
          toggleField({
            checked: () => downloadForm.value().playlist,
            onChange: (value) => downloadForm.send.ToggledPlaylist({ value }),
            label: t("ytdlp.playlist"),
            hint: t("ytdlp.playlistHint"),
            tile: true,
          }),
        ),
      );

    const configFormView = () => {
      const value = configForm.value;
      return h.div(
        { class: styles.form },
        h.div(
          { class: styles.field },
          h.label({ for: "ytdlp-default-mode", class: styles.label }, t("ytdlp.config.mode")),
          h.select(
            {
              id: "ytdlp-default-mode",
              class: `select ${ui.select} ${styles.control}`,
              value: () => value().mediaMode,
              onChange: (event) => {
                const parsed = parseMediaMode(event.currentTarget.value);
                if (parsed !== null) configForm.send.UpdatedMediaMode({ value: parsed });
              },
            },
            ...mediaModeOptions(),
          ),
        ),
        h.div(
          { class: styles.twoCol },
          h.div(
            { class: styles.field },
            h.label({ for: "ytdlp-default-format", class: styles.label }, t("ytdlp.config.format")),
            h.select(
              {
                id: "ytdlp-default-format",
                class: `select ${ui.select} ${styles.control}`,
                value: () => value().audioFormat,
                onChange: (event) => {
                  const parsed = parseAudioFormat(event.currentTarget.value);
                  if (parsed !== null) configForm.send.UpdatedAudioFormat({ value: parsed });
                },
              },
              ...formatOptions(),
            ),
          ),
          h.div(
            { class: styles.field },
            h.label(
              { for: "ytdlp-default-video-format", class: styles.label },
              t("ytdlp.config.videoFormat"),
            ),
            h.select(
              {
                id: "ytdlp-default-video-format",
                class: `select ${ui.select} ${styles.control}`,
                value: () => value().videoFormat,
                onChange: (event) => {
                  const parsed = parseVideoFormat(event.currentTarget.value);
                  if (parsed !== null) configForm.send.UpdatedVideoFormat({ value: parsed });
                },
              },
              ...videoFormatOptions(),
            ),
          ),
        ),
        h.div(
          { class: styles.toggleList },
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
        ),
        h.div(
          { class: styles.twoCol },
          h.div(
            { class: styles.field },
            h.label({ for: "ytdlp-concurrency", class: styles.label }, t("ytdlp.concurrency")),
            h.input({
              id: "ytdlp-concurrency",
              type: "number",
              min: "1",
              max: "8",
              class: `input ${ui.input} ${styles.control}`,
              value: () => String(value().concurrency),
              onInput: (event) =>
                configForm.send.UpdatedConcurrency({
                  value: clampInteger({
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
            h.label({ for: "ytdlp-retries", class: styles.label }, t("ytdlp.retries")),
            h.input({
              id: "ytdlp-retries",
              type: "number",
              min: "0",
              max: "10",
              class: `input ${ui.input} ${styles.control}`,
              value: () => String(value().retries),
              onInput: (event) =>
                configForm.send.UpdatedRetries({
                  value: clampInteger({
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
          { class: styles.twoCol },
          h.div(
            { class: styles.field },
            h.label({ for: "ytdlp-proxy", class: styles.label }, t("ytdlp.proxy")),
            h.input({
              id: "ytdlp-proxy",
              type: "text",
              class: `input ${ui.input} ${styles.monoControl}`,
              placeholder: t("ytdlp.proxyPlaceholder"),
              autocomplete: "off",
              value: () => value().proxy,
              onInput: (event) =>
                configForm.send.UpdatedProxy({ value: event.currentTarget.value }),
            }),
          ),
          h.div(
            { class: styles.field },
            h.label({ for: "ytdlp-cookie-file", class: styles.label }, t("ytdlp.cookieFile")),
            h.input({
              id: "ytdlp-cookie-file",
              type: "text",
              class: `input ${ui.input} ${styles.monoControl}`,
              placeholder: t("ytdlp.cookieFilePlaceholder"),
              autocomplete: "off",
              value: () => value().cookieFile,
              onInput: (event) =>
                configForm.send.UpdatedCookieFile({ value: event.currentTarget.value }),
            }),
          ),
        ),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
              disabled: () => saveConfig.running() || !configReady(),
              onClick: submitConfig,
            },
            t("ytdlp.config.save"),
          ),
        ),
      );
    };

    const jobFilesView = (job: typeof JobViewSchema.Type) => {
      if (job.files.length === 0) return null;
      return () => {
        const expanded = jobsUi.value().expandedFiles.includes(job.id);
        const shown = expanded ? job.files : job.files.slice(0, VISIBLE_FILES_COLLAPSED);
        const extra = job.files.length - shown.length;
        return h.div(
          { class: styles.jobFilesList },
          ...shown.map((path) =>
            h.span({ class: styles.jobFileChip, title: path }, fileBasename(path)),
          ),
          job.files.length > VISIBLE_FILES_COLLAPSED
            ? h.button(
                {
                  type: "button",
                  class: styles.jobInlineToggle,
                  onClick: () => jobsUi.send.ToggledJobFiles({ jobId: job.id }),
                },
                expanded
                  ? t("ytdlp.jobs.showLess")
                  : t("ytdlp.jobs.moreFiles", { count: String(extra) }),
              )
            : null,
        );
      };
    };

    const jobsView = () =>
      AsyncResult.match(jobsResult(), {
        onInitial: () => SkeletonRows(2),
        onFailure: () => LoadError({ message: t("ytdlp.jobs.loadFailed"), onRetry: refresh }),
        onSuccess: ({ value }) => {
          if (value.jobs.length === 0) {
            return h.p({ class: `muted ${ui.muted}` }, t("ytdlp.jobs.empty"));
          }
          const uiState = jobsUi.value();
          const shownJobs = visibleJobs(value.jobs, uiState.showAll);
          const hasToggle = value.jobs.length > VISIBLE_JOBS_COLLAPSED;
          return h.div(
            { class: styles.jobs },
            For({
              each: () => shownJobs,
              key: (job) => job.id,
              children: (job) => {
                const percent = jobPercent(job);
                const progressText = jobProgress(job);
                return h.div(
                  { class: styles.job },
                  h.div(
                    { class: styles.jobText },
                    h.div(
                      { class: styles.jobMeta },
                      h.span(
                        { class: `${ui.badge} ${jobBadgeTone(job.state)}` },
                        t(jobStateLabels[job.state]),
                      ),
                      job.stalled
                        ? h.span(
                            { class: `${ui.badge} ${styles.badgeWarning}` },
                            t("ytdlp.jobs.stalled"),
                          )
                        : null,
                      progressText.length > 0
                        ? h.span({ class: styles.jobProgressText }, progressText)
                        : null,
                    ),
                    h.p({ class: styles.jobUrl, title: job.url }, job.url),
                    percent !== null
                      ? h.div(
                          { class: styles.progressTrack },
                          h.div({
                            class: styles.progressFill,
                            style: { width: `${percent}%` },
                          }),
                        )
                      : null,
                    jobFilesView(job),
                    job.error !== null
                      ? h.p({ class: `error ${ui.error}`, role: "alert" }, job.error)
                      : null,
                  ),
                  job.state === "running"
                    ? h.button(
                        {
                          type: "button",
                          class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                          disabled: cancel.running,
                          onClick: () => cancel.run({ jobId: job.id }),
                        },
                        t("ytdlp.jobs.cancel"),
                      )
                    : null,
                );
              },
            }),
            hasToggle
              ? h.div(
                  { class: styles.jobsFooter },
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                      onClick: () => jobsUi.send.ToggledShowAll(),
                    },
                    uiState.showAll
                      ? t("ytdlp.jobs.showLess")
                      : t("ytdlp.jobs.showAll", { count: String(value.jobs.length) }),
                  ),
                )
              : null,
          );
        },
      });

    const doctorView = () => {
      const current = doctor.value();
      return h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.div(
          { class: styles.cardHeadText },
          h.div(
            { class: styles.cardHead },
            h.h2({ class: ui.sectionTitle }, t("ytdlp.doctor.title")),
            current.result === null
              ? null
              : h.span(
                  {
                    class: `${ui.badge} ${current.result.ready ? styles.badgeDone : styles.badgeWarning}`,
                  },
                  current.result.ready ? t("ytdlp.doctor.ready") : t("ytdlp.doctor.notReady"),
                ),
          ),
          h.p({ class: `muted ${ui.muted}` }, t("ytdlp.doctor.intro")),
        ),
        h.div(
          { class: styles.doctorAction },
          h.button(
            {
              type: "button",
              class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
              disabled: current.loading,
              onClick: checkDoctor,
            },
            current.loading ? t("ytdlp.doctor.running") : t("ytdlp.doctor.run"),
          ),
        ),
        current.error.length > 0
          ? h.p(
              { class: `error ${ui.error}`, role: "alert" },
              t("ytdlp.doctor.failed", { detail: current.error }),
            )
          : null,
        current.result === null
          ? null
          : h.div(
              { class: styles.doctorRows },
              h.span(
                { class: styles.doctorLine },
                `${t("ytdlp.doctor.python")}: ${current.result.python}`,
              ),
              h.span(
                { class: styles.doctorLine },
                `${t("ytdlp.doctor.ytdlp")}: ${current.result.ytDlp}`,
              ),
              h.span(
                { class: styles.doctorLine },
                `${t("ytdlp.doctor.ffmpeg")}: ${current.result.ffmpegPath ?? "—"}`,
              ),
            ),
      );
    };

    return h.div(
      { class: `ytdlp-panel ${styles.layout}` },
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.div(
          { class: styles.cardHeadText },
          h.h2({ class: ui.sectionTitle }, t("ytdlp.download.title")),
          h.p({ class: `muted ${ui.muted}` }, t("ytdlp.download.intro")),
        ),
        downloadFormView(),
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.div(
          { class: styles.cardHead },
          h.div(
            { class: styles.cardTitleGroup },
            h.h2({ class: ui.sectionTitle }, t("ytdlp.jobs.title")),
            () => (jobsCount() > 0 ? h.span({ class: ui.badge }, String(jobsCount())) : null),
          ),
          h.div(
            { class: styles.cardHeadActions },
            Show({
              when: hasFinishedJobs,
              children: () =>
                h.button(
                  {
                    type: "button",
                    class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                    disabled: clear.running,
                    onClick: () => clear.run({}),
                  },
                  t("ytdlp.jobs.clear"),
                ),
            }),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                onClick: refresh,
              },
              t("ytdlp.jobs.refresh"),
            ),
          ),
        ),
        jobsView,
      ),
      h.div(
        { class: styles.bottomGrid },
        h.div(
          { class: `panel ${ui.card} ${styles.card}` },
          h.div(
            { class: styles.cardHeadText },
            h.h2({ class: ui.sectionTitle }, t("ytdlp.config.title")),
            h.p({ class: `muted ${ui.muted}` }, t("ytdlp.config.intro")),
          ),
          Show({
            when: configFailed,
            children: () => LoadError({ message: t("ytdlp.config.loadFailed"), onRetry: refresh }),
          }),
          configFormView(),
        ),
        doctorView,
      ),
    );
  }),
);
