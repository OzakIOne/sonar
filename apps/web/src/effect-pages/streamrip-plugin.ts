import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine } from "sigil/machine";
import { component, For, Show } from "sigil/render";
import { computed, untrack, watch } from "sigil/signal";
import { css } from "../design.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { sonarKeys } from "./queries.ts";
import { clampInteger, failureDetail } from "./plugin-action.ts";
import {
  ConfigQuery,
  DatabaseQuery,
  SOURCE_NAMES,
  SourcesResponse,
  callStreamripDecoded,
} from "./streamrip-api.ts";
import {
  CodecOptions,
  QualityOptions,
  SourceOptions,
  buildLoginInput,
  configFormMachine,
  credentialsComplete,
  credentialsFormMachine,
  downloadFormMachine,
  downloadTask,
  loginTask,
  outcomeStatusLabel,
  parseCodecChoice,
  parseQualityChoice,
  parseSourceChoice,
  repairTask,
  saveConfigTask,
  sourceLabel,
  sourcesMachine,
} from "./streamrip-forms.ts";

const t = createTranslator("fr");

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
  stackFields: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  checks: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
    gap: "2",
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
  results: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    paddingTop: "3",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
  result: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    paddingBlock: "2",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  resultUrl: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "xs",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  files: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    fontSize: "2xs",
    color: "fgMuted",
  }),
  sourceList: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  sourceRow: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    paddingBlock: "1.5",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  statusOn: css.class({
    color: "success",
  }),
  statusOff: css.class({
    color: "fgMuted",
  }),
  dbSection: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
  }),
  dbHeading: css.class({
    margin: "0",
    fontSize: "xs",
    fontWeight: "semibold",
    color: "fgMuted",
  }),
  dbList: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    maxHeight: "140px",
    overflowY: "auto",
    margin: "0",
    padding: "0",
    listStyle: "none",
    fontSize: "2xs",
    fontFamily: "mono",
    color: "fgMuted",
  }),
  dbRow: css.class({
    overflowWrap: "anywhere",
  }),
  divider: css.class({
    paddingTop: "3",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
};

export const StreamripPanel = component(() =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const configResult = yield* ConfigQuery.use(() => ({}));
    const databaseResult = yield* DatabaseQuery.use(() => ({}));
    const downloadForm = yield* useMachine(downloadFormMachine);
    const download = yield* useMachine(downloadTask);
    const configForm = yield* useMachine(configFormMachine);
    const saveConfig = yield* useMachine(saveConfigTask);
    const credentialsForm = yield* useMachine(credentialsFormMachine);
    const login = yield* useMachine(loginTask);
    const sources = yield* useMachine(sourcesMachine);
    const repair = yield* useMachine(repairTask);

    let configHydrated = false;
    watch(() => {
      const current = configResult();
      if (!AsyncResult.isSuccess(current) || configHydrated) return;
      configHydrated = true;
      configForm.send.Hydrated({ config: current.value.config });
    });

    let sourcesRequested = false;
    const checkSources = () => {
      sourcesRequested = true;
      if (sources.value().loading) return;
      sources.send.Started();
      void run(
        callStreamripDecoded({ schema: SourcesResponse, action: "sources" }).pipe(
          Effect.match({
            onSuccess: (result) => sources.send.Loaded({ result }),
            onFailure: (error) => sources.send.Failed({ message: failureDetail(error) }),
          }),
        ),
      );
    };

    watch(() => {
      const result = login.result();
      if (result?.saved !== true) return;
      untrack(() => {
        credentialsForm.send.Cleared();
        if (sourcesRequested) checkSources();
      });
    });

    const configReady = computed(() => AsyncResult.isSuccess(configResult()));
    const configFailed = computed(() => AsyncResult.isFailure(configResult()));
    const folderValid = computed(() => configForm.value().downloadsFolder.trim().length > 0);
    const credentialsValid = computed(() => credentialsComplete(credentialsForm.value()));
    const sourcesState = computed(() => sources.value());
    const downloadOutcomes = computed(() => download.result() ?? []);
    const refresh = () => {
      void run(reactivity.invalidate([sonarKeys("streamrip")]));
    };

    const submitDownload = () => {
      const value = downloadForm.value();
      const urls = value.urls
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (urls.length === 0) return;
      const quality = parseQualityChoice(value.quality);
      const codec = parseCodecChoice(value.codec);
      const source = parseSourceChoice(value.source);
      const fallbackSource = parseSourceChoice(value.fallbackSource);
      download.run({
        urls,
        ...(quality === null ? {} : { quality }),
        ...(codec === null ? {} : { codec }),
        ...(source === null ? {} : { source }),
        ...(fallbackSource === null ? {} : { fallbackSource }),
      });
    };

    const submitConfig = () => {
      const current = configResult();
      if (!AsyncResult.isSuccess(current)) return;
      const base = current.value.config;
      const value = configForm.value();
      const folder = value.downloadsFolder.trim();
      if (folder.length === 0) return;
      const defaultQuality = parseQualityChoice(value.defaultQuality) ?? base.defaultQuality;
      const codec = parseCodecChoice(value.conversionCodec) ?? base.conversion.codec;
      const lastfmSource = parseSourceChoice(value.lastfmSource) ?? "";
      const lastfmFallback = parseSourceChoice(value.lastfmFallback) ?? "";
      saveConfig.run({
        downloadsFolder: folder,
        defaultQuality,
        conversion: {
          ...base.conversion,
          enabled: value.conversionEnabled,
          codec,
        },
        artwork: {
          ...base.artwork,
          embed: value.artworkEmbed,
          saveArtwork: value.artworkSave,
        },
        filters: {
          extras: value.filtersExtras,
          repeats: value.filtersRepeats,
          nonAlbums: value.filtersNonAlbums,
          features: value.filtersFeatures,
          nonStudioAlbums: value.filtersNonStudioAlbums,
          nonRemaster: value.filtersNonRemaster,
        },
        lastfm: {
          source: lastfmSource,
          fallbackSource: lastfmFallback,
        },
        concurrency: value.concurrency,
        maxConnections: clampInteger({
          raw: String(value.maxConnections),
          fallback: base.maxConnections,
          minimum: 1,
          maximum: 64,
        }),
        requestsPerMinute: clampInteger({
          raw: String(value.requestsPerMinute),
          fallback: base.requestsPerMinute,
          minimum: 1,
          maximum: 600,
        }),
        lowerQualityIfNotAvailable: value.lowerQualityIfNotAvailable,
      });
    };

    const submitLogin = () => {
      const input = buildLoginInput(credentialsForm.value());
      if (input === null) return;
      login.run(input);
    };

    const textField = (options: {
      readonly id: string;
      readonly label: string;
      readonly value: () => string;
      readonly onChange: (value: string) => void;
      readonly type?: "text" | "password";
      readonly placeholder?: string;
      readonly invalid?: () => boolean;
    }) =>
      h.div(
        { class: styles.field },
        h.label({ for: options.id, class: ui.label }, options.label),
        h.input({
          id: options.id,
          type: options.type ?? "text",
          class: `input ${ui.input}`,
          autocomplete: "off",
          "aria-invalid":
            options.invalid === undefined
              ? undefined
              : () => (options.invalid?.() === true ? "true" : "false"),
          ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
          value: options.value,
          onInput: (event) => options.onChange(event.currentTarget.value),
        }),
      );

    const selectField = (options: {
      readonly id: string;
      readonly label: string;
      readonly value: () => string;
      readonly choices: ReadonlyArray<{ readonly value: string; readonly label: string }>;
      readonly onChange: (value: string) => void;
    }) =>
      h.div(
        { class: styles.field },
        h.label({ for: options.id, class: ui.label }, options.label),
        h.select(
          {
            id: options.id,
            class: `select ${ui.select}`,
            value: options.value,
            onChange: (event) => options.onChange(event.currentTarget.value),
          },
          ...options.choices.map((choice) => h.option({ value: choice.value }, choice.label)),
        ),
      );

    const toggleField = (options: {
      readonly checked: () => boolean;
      readonly onChange: (checked: boolean) => void;
      readonly label: string;
    }) =>
      h.label(
        { class: styles.check },
        h.input({
          type: "checkbox",
          checked: options.checked,
          onChange: (event) => options.onChange(event.currentTarget.checked),
        }),
        h.span(options.label),
      );

    const downloadFormView = () =>
      h.div(
        { class: styles.form },
        h.label({ for: "streamrip-urls", class: ui.label }, t("streamrip.download.urls")),
        h.textarea({
          id: "streamrip-urls",
          class: `textarea ${ui.textarea}`,
          rows: 4,
          placeholder: t("streamrip.download.urlsPlaceholder"),
          value: () => downloadForm.value().urls,
          onInput: (event) => downloadForm.send.UpdatedUrls({ value: event.currentTarget.value }),
        }),
        h.div(
          { class: styles.stackFields },
          selectField({
            id: "streamrip-download-quality",
            label: t("streamrip.download.quality"),
            value: () => downloadForm.value().quality,
            choices: QualityOptions(),
            onChange: (value) => downloadForm.send.UpdatedQuality({ value }),
          }),
          selectField({
            id: "streamrip-download-codec",
            label: t("streamrip.download.codec"),
            value: () => downloadForm.value().codec,
            choices: CodecOptions(),
            onChange: (value) => downloadForm.send.UpdatedCodec({ value }),
          }),
          selectField({
            id: "streamrip-download-source",
            label: t("streamrip.download.source"),
            value: () => downloadForm.value().source,
            choices: SourceOptions(),
            onChange: (value) => downloadForm.send.UpdatedSource({ value }),
          }),
          selectField({
            id: "streamrip-download-fallback",
            label: t("streamrip.download.fallbackSource"),
            value: () => downloadForm.value().fallbackSource,
            choices: SourceOptions(),
            onChange: (value) => downloadForm.send.UpdatedFallbackSource({ value }),
          }),
        ),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
              disabled: () => download.running() || downloadForm.value().urls.trim().length === 0,
              onClick: submitDownload,
            },
            () =>
              download.running() ? t("streamrip.download.running") : t("streamrip.download.submit"),
          ),
        ),
      );

    const downloadResultsView = () => {
      const outcomes = downloadOutcomes();
      if (outcomes.length === 0) return null;
      return h.div(
        { class: styles.results },
        h.h3({ class: ui.sectionTitle }, t("streamrip.download.resultTitle")),
        For({
          each: downloadOutcomes,
          key: (outcome) =>
            `${outcome.url}:${outcome.status}:${outcome.id ?? ""}:${String(outcome.files.length)}`,
          children: (outcome) => {
            const status = outcome.status;
            return h.div(
              { class: styles.result },
              h.div(
                { class: ui.rowBetween },
                h.span({ class: ui.badge }, outcomeStatusLabel(status)),
                outcome.source === undefined
                  ? null
                  : h.span(
                      { class: `muted ${ui.muted}` },
                      [sourceLabel(outcome.source), outcome.mediaType, outcome.id]
                        .filter((part): part is string => part !== undefined)
                        .join(" · "),
                    ),
              ),
              h.p({ class: styles.resultUrl, title: outcome.url }, outcome.url),
              outcome.files.length === 0
                ? null
                : h.div(
                    { class: styles.files },
                    h.span(t("streamrip.download.files")),
                    ...outcome.files.map((file) => h.code({ class: "mono" }, file)),
                  ),
              outcome.error === null
                ? null
                : h.p({ class: `error ${ui.error}`, role: "alert" }, outcome.error),
            );
          },
        }),
      );
    };

    const configFormView = () => {
      const value = configForm.value;
      return h.div(
        { class: styles.form },
        h.div(
          { class: styles.field },
          h.label(
            { for: "streamrip-downloads-folder", class: ui.label },
            t("streamrip.config.folder"),
          ),
          h.input({
            id: "streamrip-downloads-folder",
            type: "text",
            class: `input ${ui.input}`,
            autocomplete: "off",
            "aria-invalid": () => (folderValid() ? "false" : "true"),
            value: () => value().downloadsFolder,
            onInput: (event) => configForm.send.UpdatedFolder({ value: event.currentTarget.value }),
          }),
          Show({
            when: () => !folderValid(),
            children: () =>
              h.p(
                { class: `error ${ui.error} ${styles.hint}`, role: "alert" },
                t("streamrip.config.folderRequired"),
              ),
          }),
        ),
        h.div(
          { class: styles.stackFields },
          selectField({
            id: "streamrip-default-quality",
            label: t("streamrip.config.quality"),
            value: () => value().defaultQuality,
            choices: QualityOptions().filter((choice) => choice.value.length > 0),
            onChange: (next) => configForm.send.UpdatedQuality({ value: next }),
          }),
          selectField({
            id: "streamrip-conversion-codec",
            label: t("streamrip.config.conversionCodec"),
            value: () => value().conversionCodec,
            choices: CodecOptions().filter((choice) => choice.value.length > 0),
            onChange: (next) => configForm.send.UpdatedConversionCodec({ value: next }),
          }),
        ),
        h.div(
          { class: styles.checks },
          toggleField({
            checked: () => value().conversionEnabled,
            onChange: (checked) => configForm.send.UpdatedConversionEnabled({ value: checked }),
            label: t("streamrip.config.conversion"),
          }),
          toggleField({
            checked: () => value().artworkEmbed,
            onChange: (checked) => configForm.send.UpdatedArtworkEmbed({ value: checked }),
            label: t("streamrip.config.artwork"),
          }),
          toggleField({
            checked: () => value().artworkSave,
            onChange: (checked) => configForm.send.UpdatedArtworkSave({ value: checked }),
            label: t("streamrip.config.saveArtwork"),
          }),
          toggleField({
            checked: () => value().concurrency,
            onChange: (checked) => configForm.send.UpdatedConcurrency({ value: checked }),
            label: t("streamrip.config.concurrency"),
          }),
          toggleField({
            checked: () => value().lowerQualityIfNotAvailable,
            onChange: (checked) => configForm.send.UpdatedLowerQuality({ value: checked }),
            label: t("streamrip.config.lowerQuality"),
          }),
        ),
        h.div(
          { class: styles.stackFields },
          selectField({
            id: "streamrip-lastfm-source",
            label: t("streamrip.config.lastfmSource"),
            value: () => value().lastfmSource,
            choices: SourceOptions(),
            onChange: (next) => configForm.send.UpdatedLastfmSource({ value: next }),
          }),
          selectField({
            id: "streamrip-lastfm-fallback",
            label: t("streamrip.config.lastfmFallback"),
            value: () => value().lastfmFallback,
            choices: SourceOptions(),
            onChange: (next) => configForm.send.UpdatedLastfmFallback({ value: next }),
          }),
        ),
        h.div(
          { class: styles.stackFields },
          h.div(
            { class: styles.field },
            h.label(
              { for: "streamrip-max-connections", class: ui.label },
              t("streamrip.config.maxConnections"),
            ),
            h.input({
              id: "streamrip-max-connections",
              type: "number",
              min: "1",
              max: "64",
              class: `input ${ui.input}`,
              value: () => String(value().maxConnections),
              onInput: (event) =>
                configForm.send.UpdatedMaxConnections({
                  value: clampInteger({
                    raw: event.currentTarget.value,
                    fallback: value().maxConnections,
                    minimum: 1,
                    maximum: 64,
                  }),
                }),
            }),
          ),
          h.div(
            { class: styles.field },
            h.label(
              { for: "streamrip-requests-per-minute", class: ui.label },
              t("streamrip.config.requestsPerMinute"),
            ),
            h.input({
              id: "streamrip-requests-per-minute",
              type: "number",
              min: "1",
              max: "600",
              class: `input ${ui.input}`,
              value: () => String(value().requestsPerMinute),
              onInput: (event) =>
                configForm.send.UpdatedRequestsPerMinute({
                  value: clampInteger({
                    raw: event.currentTarget.value,
                    fallback: value().requestsPerMinute,
                    minimum: 1,
                    maximum: 600,
                  }),
                }),
            }),
          ),
        ),
        h.div(
          { class: styles.field },
          h.span({ class: ui.label }, t("streamrip.config.filters")),
          h.div(
            { class: styles.checks },
            toggleField({
              checked: () => value().filtersExtras,
              onChange: (checked) => configForm.send.UpdatedFiltersExtras({ value: checked }),
              label: t("streamrip.config.filter.extras"),
            }),
            toggleField({
              checked: () => value().filtersRepeats,
              onChange: (checked) => configForm.send.UpdatedFiltersRepeats({ value: checked }),
              label: t("streamrip.config.filter.repeats"),
            }),
            toggleField({
              checked: () => value().filtersNonAlbums,
              onChange: (checked) => configForm.send.UpdatedFiltersNonAlbums({ value: checked }),
              label: t("streamrip.config.filter.nonAlbums"),
            }),
            toggleField({
              checked: () => value().filtersFeatures,
              onChange: (checked) => configForm.send.UpdatedFiltersFeatures({ value: checked }),
              label: t("streamrip.config.filter.features"),
            }),
            toggleField({
              checked: () => value().filtersNonStudioAlbums,
              onChange: (checked) =>
                configForm.send.UpdatedFiltersNonStudioAlbums({ value: checked }),
              label: t("streamrip.config.filter.nonStudioAlbums"),
            }),
            toggleField({
              checked: () => value().filtersNonRemaster,
              onChange: (checked) => configForm.send.UpdatedFiltersNonRemaster({ value: checked }),
              label: t("streamrip.config.filter.nonRemaster"),
            }),
          ),
        ),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
              disabled: () => saveConfig.running() || !configReady() || !folderValid(),
              onClick: submitConfig,
            },
            t("streamrip.config.save"),
          ),
        ),
      );
    };

    const credentialsFieldsView = () => {
      const value = credentialsForm.value();
      if (value.source === "qobuz") {
        return h.div(
          { class: styles.form },
          textField({
            id: "streamrip-qobuz-email",
            label: t("streamrip.login.qobuz.email"),
            value: () => credentialsForm.value().qobuzEmail,
            onChange: (next) => credentialsForm.send.UpdatedQobuzEmail({ value: next }),
          }),
          textField({
            id: "streamrip-qobuz-password",
            label: t("streamrip.login.qobuz.password"),
            value: () => credentialsForm.value().qobuzPassword,
            onChange: (next) => credentialsForm.send.UpdatedQobuzPassword({ value: next }),
            type: "password",
          }),
          textField({
            id: "streamrip-qobuz-app-id",
            label: t("streamrip.login.qobuz.appId"),
            value: () => credentialsForm.value().qobuzAppId,
            onChange: (next) => credentialsForm.send.UpdatedQobuzAppId({ value: next }),
          }),
          toggleField({
            checked: () => credentialsForm.value().qobuzUseAuthToken,
            onChange: (checked) =>
              credentialsForm.send.UpdatedQobuzUseAuthToken({ value: checked }),
            label: t("streamrip.login.qobuz.useAuthToken"),
          }),
        );
      }
      if (value.source === "tidal") {
        return h.div(
          { class: styles.form },
          h.div(
            { class: styles.stackFields },
            textField({
              id: "streamrip-tidal-user-id",
              label: t("streamrip.login.tidal.userId"),
              value: () => credentialsForm.value().tidalUserId,
              onChange: (next) => credentialsForm.send.UpdatedTidalUserId({ value: next }),
            }),
            textField({
              id: "streamrip-tidal-country-code",
              label: t("streamrip.login.tidal.countryCode"),
              value: () => credentialsForm.value().tidalCountryCode,
              onChange: (next) => credentialsForm.send.UpdatedTidalCountryCode({ value: next }),
            }),
          ),
          textField({
            id: "streamrip-tidal-access-token",
            label: t("streamrip.login.tidal.accessToken"),
            value: () => credentialsForm.value().tidalAccessToken,
            onChange: (next) => credentialsForm.send.UpdatedTidalAccessToken({ value: next }),
            type: "password",
          }),
          textField({
            id: "streamrip-tidal-refresh-token",
            label: t("streamrip.login.tidal.refreshToken"),
            value: () => credentialsForm.value().tidalRefreshToken,
            onChange: (next) => credentialsForm.send.UpdatedTidalRefreshToken({ value: next }),
            type: "password",
          }),
        );
      }
      if (value.source === "deezer") {
        return h.div(
          { class: styles.form },
          textField({
            id: "streamrip-deezer-arl",
            label: t("streamrip.login.deezer.arl"),
            value: () => credentialsForm.value().deezerArl,
            onChange: (next) => credentialsForm.send.UpdatedDeezerArl({ value: next }),
            type: "password",
          }),
        );
      }
      return h.div(
        { class: styles.form },
        textField({
          id: "streamrip-soundcloud-client-id",
          label: t("streamrip.login.soundcloud.clientId"),
          value: () => credentialsForm.value().soundcloudClientId,
          onChange: (next) => credentialsForm.send.UpdatedSoundcloudClientId({ value: next }),
          type: "password",
        }),
        textField({
          id: "streamrip-soundcloud-app-version",
          label: t("streamrip.login.soundcloud.appVersion"),
          value: () => credentialsForm.value().soundcloudAppVersion,
          onChange: (next) => credentialsForm.send.UpdatedSoundcloudAppVersion({ value: next }),
        }),
      );
    };

    const sourcesResultView = () => {
      const current = sourcesState();
      if (current.loading) return SkeletonRows(2);
      if (current.result === null) return null;
      return h.div(
        { class: styles.sourceList },
        For({
          each: () => current.result?.sources ?? [],
          key: (status) => status.source,
          children: (status) =>
            h.div(
              {
                class: styles.sourceRow,
                "data-source": status.source,
                "data-status": status.loggedIn ? "connected" : "disconnected",
              },
              h.span(sourceLabel(status.source)),
              h.span(
                {
                  class: `badge ${ui.badge} ${status.loggedIn ? styles.statusOn : styles.statusOff}`,
                },
                status.loggedIn
                  ? t("streamrip.sources.connected")
                  : t("streamrip.sources.disconnected"),
              ),
            ),
        }),
      );
    };

    const databaseView = () =>
      AsyncResult.match(databaseResult(), {
        onInitial: () => SkeletonRows(2),
        onFailure: () =>
          LoadError({ message: t("streamrip.database.loadFailed"), onRetry: refresh }),
        onSuccess: ({ value }) => {
          const sections = [
            {
              key: "downloads",
              title: t("streamrip.database.downloads"),
              items: value.downloads.map(
                (item) => `${sourceLabel(item.source)} · ${item.mediaType} · ${item.id}`,
              ),
            },
            {
              key: "failed",
              title: t("streamrip.database.failed"),
              items: value.failed.map(
                (item) => `${sourceLabel(item.source)} · ${item.mediaType} · ${item.id}`,
              ),
            },
            {
              key: "quarantined",
              title: t("streamrip.database.quarantined"),
              items: [...value.quarantined],
            },
          ];
          return h.div(
            { class: styles.form },
            ...sections.map((section) =>
              h.div(
                { class: styles.dbSection },
                h.h3({ class: styles.dbHeading }, `${section.title} (${section.items.length})`),
                section.items.length === 0
                  ? h.p(
                      { class: `muted ${ui.muted} ${styles.hint}` },
                      t("streamrip.database.empty"),
                    )
                  : h.ul(
                      { class: styles.dbList },
                      ...section.items.map((item) => h.li({ class: styles.dbRow }, item)),
                    ),
              ),
            ),
            h.div(
              { class: styles.actions },
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                  disabled: repair.running,
                  onClick: () => repair.run({}),
                },
                repair.running()
                  ? t("streamrip.database.repairing")
                  : t("streamrip.database.repair"),
              ),
            ),
          );
        },
      });

    return h.div(
      { class: `streamrip-panel ${styles.grid}` },
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.h2({ class: ui.sectionTitle }, t("streamrip.download.title")),
        h.p({ class: `muted ${ui.muted}` }, t("streamrip.download.intro")),
        downloadFormView(),
        downloadResultsView,
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.h2({ class: ui.sectionTitle }, t("streamrip.config.title")),
        h.p({ class: `muted ${ui.muted}` }, t("streamrip.config.intro")),
        Show({
          when: configFailed,
          children: () =>
            LoadError({ message: t("streamrip.config.loadFailed"), onRetry: refresh }),
        }),
        configFormView(),
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.h2({ class: ui.sectionTitle }, t("streamrip.sources.title")),
        h.p({ class: `muted ${ui.muted}` }, t("streamrip.sources.intro")),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
              disabled: () => sourcesState().loading,
              onClick: checkSources,
            },
            () =>
              sourcesState().loading
                ? t("streamrip.sources.checking")
                : t("streamrip.sources.check"),
          ),
        ),
        Show({
          when: () => sourcesState().error.length > 0,
          children: () =>
            h.p(
              { class: `error ${ui.error}`, role: "alert" },
              t("streamrip.sources.failed", { detail: sourcesState().error }),
            ),
        }),
        sourcesResultView,
        h.div(
          { class: `${styles.divider} ${styles.form}` },
          h.h3({ class: ui.sectionTitle }, t("streamrip.login.title")),
          h.p({ class: `muted ${ui.muted}` }, t("streamrip.login.intro")),
          selectField({
            id: "streamrip-login-source",
            label: t("streamrip.login.source"),
            value: () => credentialsForm.value().source,
            choices: SOURCE_NAMES.map((source) => ({
              value: source,
              label: sourceLabel(source),
            })),
            onChange: (next) => {
              const parsed = parseSourceChoice(next);
              if (parsed !== null) credentialsForm.send.UpdatedSource({ value: parsed });
            },
          }),
          credentialsFieldsView,
          Show({
            when: () => !credentialsValid(),
            children: () =>
              h.p(
                { class: `error ${ui.error} ${styles.hint}`, role: "alert" },
                t("streamrip.login.incomplete"),
              ),
          }),
          h.div(
            { class: styles.actions },
            h.button(
              {
                type: "button",
                class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                disabled: () => login.running() || !credentialsValid(),
                onClick: submitLogin,
              },
              () => (login.running() ? t("streamrip.login.running") : t("streamrip.login.submit")),
            ),
          ),
        ),
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.div(
          { class: ui.rowBetween },
          h.h2({ class: ui.sectionTitle }, t("streamrip.database.title")),
          h.button(
            {
              type: "button",
              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
              onClick: refresh,
            },
            t("streamrip.database.refresh"),
          ),
        ),
        h.p({ class: `muted ${ui.muted}` }, t("streamrip.database.intro")),
        databaseView,
      ),
    );
  }),
);
