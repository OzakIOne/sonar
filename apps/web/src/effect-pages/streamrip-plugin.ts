import { Effect, FiberSet } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine } from "sigil/machine";
import { component, Show } from "sigil/render";
import { computed, untrack, watch } from "sigil/signal";
import { t } from "../lib/locale.ts";
import { LoadError, ui } from "./page-kit.ts";
import { clampInteger, failureDetail } from "./plugin-action.ts";
import { sonarKeys } from "./queries.ts";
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
  parseCodecChoice,
  parseQualityChoice,
  parseSourceChoice,
  repairTask,
  saveConfigTask,
  sourceLabel,
  sourcesMachine,
} from "./streamrip-forms.ts";
import {
  renderDatabase,
  renderDownloadResults,
  renderSourcesResult,
  selectField,
  textField,
  toggleField,
} from "./streamrip-sections.ts";
import { streamripStyles as styles } from "./streamrip-styles.ts";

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

    const downloadFormView = () =>
      h.div(
        { class: styles.form },
        h.div(
          { class: styles.field },
          h.label({ for: "streamrip-urls", class: styles.label }, t("streamrip.download.urls")),
          h.textarea({
            id: "streamrip-urls",
            class: `textarea ${ui.textarea} ${styles.textarea}`,
            rows: 3,
            placeholder: t("streamrip.download.urlsPlaceholder"),
            value: () => downloadForm.value().urls,
            onInput: (event) => downloadForm.send.UpdatedUrls({ value: event.currentTarget.value }),
          }),
        ),
        h.div(
          { class: styles.fourCol },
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

    const configFormView = () => {
      const value = configForm.value;
      return h.div(
        { class: styles.form },
        h.div(
          { class: styles.field },
          h.label(
            { for: "streamrip-downloads-folder", class: styles.label },
            t("streamrip.config.folder"),
          ),
          h.input({
            id: "streamrip-downloads-folder",
            type: "text",
            class: `input ${ui.input} ${styles.monoControl}`,
            autocomplete: "off",
            "aria-invalid": () => (folderValid() ? "false" : "true"),
            value: () => value().downloadsFolder,
            onInput: (event) => configForm.send.UpdatedFolder({ value: event.currentTarget.value }),
          }),
          Show({
            when: () => !folderValid(),
            children: () =>
              h.p(
                { class: `error ${ui.error}`, role: "alert" },
                t("streamrip.config.folderRequired"),
              ),
          }),
        ),
        h.div(
          { class: styles.twoCol },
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
          { class: styles.sectionGroup },
          h.div(
            { class: styles.checksTwoCol },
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
        ),
        h.div(
          { class: styles.twoCol },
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
          { class: styles.twoCol },
          h.div(
            { class: styles.field },
            h.label(
              { for: "streamrip-max-connections", class: styles.label },
              t("streamrip.config.maxConnections"),
            ),
            h.input({
              id: "streamrip-max-connections",
              type: "number",
              min: "1",
              max: "64",
              class: `input ${ui.input} ${styles.control}`,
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
              { for: "streamrip-requests-per-minute", class: styles.label },
              t("streamrip.config.requestsPerMinute"),
            ),
            h.input({
              id: "streamrip-requests-per-minute",
              type: "number",
              min: "1",
              max: "600",
              class: `input ${ui.input} ${styles.control}`,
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
          { class: styles.sectionGroup },
          h.span({ class: styles.label }, t("streamrip.config.filters")),
          h.div(
            { class: styles.checksThreeCol },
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
              class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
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
            mono: true,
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
            { class: styles.twoCol },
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

    return h.div(
      { class: `streamrip-panel ${styles.layout}` },
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.div(
          { class: styles.cardHeadText },
          h.h2({ class: ui.sectionTitle }, t("streamrip.download.title")),
          h.p({ class: `muted ${ui.muted}` }, t("streamrip.download.intro")),
        ),
        downloadFormView(),
        () => renderDownloadResults(downloadOutcomes),
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.div(
          { class: styles.cardHead },
          h.div(
            { class: styles.cardHeadText },
            h.h2({ class: ui.sectionTitle }, t("streamrip.database.title")),
            h.p({ class: `muted ${ui.muted}` }, t("streamrip.database.intro")),
          ),
          h.div(
            { class: styles.cardHeadActions },
            h.button(
              {
                type: "button",
                class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                disabled: repair.running,
                onClick: () => repair.run({}),
              },
              () =>
                repair.running()
                  ? t("streamrip.database.repairing")
                  : t("streamrip.database.repair"),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                onClick: refresh,
              },
              t("streamrip.database.refresh"),
            ),
          ),
        ),
        () => renderDatabase({ result: databaseResult(), onRetry: refresh }),
      ),
      h.div(
        { class: styles.bottomGrid },
        h.div(
          { class: `panel ${ui.card} ${styles.card}` },
          h.div(
            { class: styles.cardHeadText },
            h.h2({ class: ui.sectionTitle }, t("streamrip.config.title")),
            h.p({ class: `muted ${ui.muted}` }, t("streamrip.config.intro")),
          ),
          Show({
            when: configFailed,
            children: () =>
              LoadError({ message: t("streamrip.config.loadFailed"), onRetry: refresh }),
          }),
          configFormView(),
        ),
        h.div(
          { class: `panel ${ui.card} ${styles.card}` },
          h.div(
            { class: styles.cardHead },
            h.div(
              { class: styles.cardHeadText },
              h.h2({ class: ui.sectionTitle }, t("streamrip.sources.title")),
              h.p({ class: `muted ${ui.muted}` }, t("streamrip.sources.intro")),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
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
          () => renderSourcesResult(sourcesState()),
          h.div(
            { class: `${styles.divider} ${styles.form}` },
            h.div(
              { class: styles.cardHeadText },
              h.h3({ class: ui.sectionTitle }, t("streamrip.login.title")),
              h.p({ class: `muted ${ui.muted}` }, t("streamrip.login.intro")),
            ),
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
                h.p({ class: `error ${ui.error}`, role: "alert" }, t("streamrip.login.incomplete")),
            }),
            h.div(
              { class: styles.actions },
              h.button(
                {
                  type: "button",
                  class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                  disabled: () => login.running() || !credentialsValid(),
                  onClick: submitLogin,
                },
                () =>
                  login.running() ? t("streamrip.login.running") : t("streamrip.login.submit"),
              ),
            ),
          ),
        ),
      ),
    );
  }),
);
