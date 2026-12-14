import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Redacted, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { Show, component } from "sigil/render";
import { Router } from "sigil/router";
import { computed, fromStream } from "sigil/signal";
import { importsRoute, loginRoute, offlineRoute, pluginsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { session, signOut } from "../lib/session.ts";
import { hasAnySetting, visibleSettingsItems } from "../lib/settings-search.ts";
import { showToast } from "../lib/toast.ts";
import { LoadError, PageHead, SkeletonRows, SvgIcon, ui } from "./page-kit.ts";
import { PluginSlot } from "./plugin-slots.ts";
import { ScrobblingSettingsQuery, decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { SettingsAppearance } from "./settings-appearance.ts";
import { SettingsAutoplay } from "./settings-autoplay.ts";
import { SettingsEqualizer } from "./settings-equalizer.ts";
import { SettingsFamily } from "./settings-family.ts";
import { SettingsNormalization } from "./settings-normalization.ts";
import { SettingsNotifications } from "./settings-notifications.ts";
import { SettingsPreload } from "./settings-preload.ts";
import { SettingsShortcuts } from "./settings-shortcuts.ts";
import { SettingsSleepTimer } from "./settings-sleep-timer.ts";
import { SettingsSubsonic } from "./settings-subsonic.ts";
import { SettingsTransitions } from "./settings-transitions.ts";
import { SettingsVolumeBoost } from "./settings-volume-boost.ts";

const t = createTranslator("fr");

const styles = {
  search: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
  }),
  searchBar: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  stack: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "6",
  }),
  section: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  cards: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    minWidth: "0",
  }),
  inlineForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  linkRow: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    padding: "2",
    borderRadius: "sm",
    _hover: { backgroundColor: "surface2" },
  }),
  errorList: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    color: "danger",
    fontSize: "xs",
  }),
  mono: css.class({
    fontFamily: "mono",
  }),
};

const VersionSchema = Schema.Struct({ version: Schema.String });

export const ServerVersionQuery = Query.make({
  name: "sonar/ServerVersion",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.system.version()).pipe(Effect.flatMap(decodeInto(VersionSchema))),
  staleTime: Number.POSITIVE_INFINITY,
});

const timestampFormat = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
});

const formatTimestamp = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return timestampFormat.format(date);
};

const validateToken = (token: Redacted.Redacted<string>, show: boolean): ReadonlyArray<string> => {
  if (!show) return [];
  const raw = Redacted.value(token);
  if (raw.length === 0) return [t("settings.listenbrainz.required")];
  const trimmed = raw.trim();
  if (trimmed.length === 0) return [t("settings.listenbrainz.blank")];
  if (trimmed.length > 512) return [t("settings.listenbrainz.tooLong")];
  return [];
};

const triggerJsonDownload = <Dump>(dump: Dump): void => {
  const doc = globalThis.document;
  if (doc === undefined || globalThis.URL?.createObjectURL === undefined) return;
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = `sonar-export-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
};

const searchMachine = valueMachine({
  name: "settings-search",
  schema: Schema.String,
  initial: "",
  events: {
    Update: { query: Schema.String },
    Clear: {},
  },
  on: {
    Update: (_state, { query }) => query,
    Clear: () => "",
  },
});

const signOutMachine = valueMachine({
  name: "settings-sign-out",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Void,
    success: Schema.Void,
    error: Schema.Never,
    run: () =>
      Effect.gen(function* () {
        const router = yield* Router;
        yield* fetchFailure(() => signOut());
        yield* router.navigate(loginRoute);
      }).pipe(
        Effect.catch(() =>
          showToast({ message: t("auth.signOutFailed"), tone: "danger" }).pipe(Effect.asVoid),
        ),
      ),
  },
});

const exportLibraryMachine = valueMachine({
  name: "settings-export-library",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Void,
    success: Schema.Void,
    error: Schema.Never,
    run: () =>
      fetchFailure(() => api.library.export()).pipe(
        Effect.tap((dump) => Effect.sync(() => triggerJsonDownload(dump))),
        Effect.flatMap(() =>
          showToast({ message: t("settings.library.exportDone"), tone: "success" }).pipe(
            Effect.asVoid,
          ),
        ),
        Effect.catch(() =>
          showToast({ message: t("settings.library.exportFailed"), tone: "danger" }).pipe(
            Effect.asVoid,
          ),
        ),
      ),
  },
});

const ScrobblingState = State({
  Idle: {
    token: Schema.Redacted(Schema.String),
    touched: Schema.Boolean,
    submitted: Schema.Boolean,
    lastfmUnavailable: Schema.Boolean,
  },
  Saving: {
    token: Schema.Redacted(Schema.String),
    lastfmUnavailable: Schema.Boolean,
    enabled: Schema.optional(Schema.Boolean),
    listenbrainzToken: Schema.optional(Schema.NullOr(Schema.Redacted(Schema.String))),
  },
  ConnectingLastfm: {
    token: Schema.Redacted(Schema.String),
    touched: Schema.Boolean,
    submitted: Schema.Boolean,
  },
  DisconnectingLastfm: {
    token: Schema.Redacted(Schema.String),
    touched: Schema.Boolean,
    submitted: Schema.Boolean,
    lastfmUnavailable: Schema.Boolean,
  },
});

const ScrobblingEvent = Event({
  UpdateToken: { token: Schema.Redacted(Schema.String) },
  BlurToken: {},
  SubmitToken: {},
  ToggleEnabled: { nextEnabled: Schema.Boolean },
  ClearToken: {},
  ConnectLastfm: {},
  DisconnectLastfm: {},
  $Saved: {},
  $SaveFailed: {},
  $LastfmStarted: {},
  $LastfmUnavailable: {},
  $LastfmFailed: {},
  $Disconnected: {},
  $DisconnectFailed: {},
});

const scrobblingMachine = Machine.make({
  name: "settings-scrobbling",
  state: ScrobblingState,
  event: ScrobblingEvent,
  initial: () =>
    ScrobblingState.Idle({
      token: Redacted.make(""),
      touched: false,
      submitted: false,
      lastfmUnavailable: false,
    }),
})
  .on(ScrobblingState.Idle, ScrobblingEvent.UpdateToken, ({ state, event }) =>
    ScrobblingState.Idle({ ...state, token: event.token }),
  )
  .on(ScrobblingState.Idle, ScrobblingEvent.BlurToken, ({ state }) =>
    ScrobblingState.Idle({ ...state, touched: true }),
  )
  .on(ScrobblingState.Idle, ScrobblingEvent.SubmitToken, ({ state }) => {
    const errors = validateToken(state.token, true);
    if (errors.length > 0) {
      return ScrobblingState.Idle({ ...state, touched: true, submitted: true });
    }
    return ScrobblingState.Saving({
      token: state.token,
      lastfmUnavailable: state.lastfmUnavailable,
      listenbrainzToken: Redacted.make(Redacted.value(state.token).trim()),
    });
  })
  .on(ScrobblingState.Idle, ScrobblingEvent.ToggleEnabled, ({ state, event }) =>
    ScrobblingState.Saving({
      token: state.token,
      lastfmUnavailable: state.lastfmUnavailable,
      enabled: event.nextEnabled,
    }),
  )
  .on(ScrobblingState.Idle, ScrobblingEvent.ClearToken, ({ state }) =>
    ScrobblingState.Saving({
      token: state.token,
      lastfmUnavailable: state.lastfmUnavailable,
      listenbrainzToken: null,
    }),
  )
  .task(
    ScrobblingState.Saving,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() =>
          api.scrobbles.updateSettings({
            ...(state.enabled === undefined ? {} : { enabled: state.enabled }),
            ...(state.listenbrainzToken === undefined
              ? {}
              : {
                  listenbrainzToken:
                    state.listenbrainzToken === null
                      ? null
                      : Redacted.value(state.listenbrainzToken),
                }),
          }),
        );
        yield* reactivity.invalidate([sonarKeys("scrobbles")]);
        yield* showToast({ message: t("settings.saved"), tone: "success" });
      }).pipe(
        Effect.tapError(() => showToast({ message: t("settings.saveFailed"), tone: "danger" })),
      ),
    {
      onSuccess: () => ScrobblingEvent.$Saved,
      onFailure: () => ScrobblingEvent.$SaveFailed,
    },
  )
  .on(ScrobblingState.Saving, ScrobblingEvent.$Saved, ({ state }) =>
    ScrobblingState.Idle({
      token: Redacted.make(""),
      touched: false,
      submitted: false,
      lastfmUnavailable: state.lastfmUnavailable,
    }),
  )
  .on(ScrobblingState.Saving, ScrobblingEvent.$SaveFailed, ({ state }) =>
    ScrobblingState.Idle({
      token: state.token,
      touched: true,
      submitted: true,
      lastfmUnavailable: state.lastfmUnavailable,
    }),
  )
  .on(ScrobblingState.Idle, ScrobblingEvent.ConnectLastfm, ({ state }) =>
    ScrobblingState.ConnectingLastfm({
      token: state.token,
      touched: state.touched,
      submitted: state.submitted,
    }),
  )
  .task(
    ScrobblingState.ConnectingLastfm,
    () =>
      fetchFailure(() => api.scrobbles.lastfmStart()).pipe(
        Effect.tap((start) => Effect.sync(() => globalThis.location?.assign(start.url))),
        Effect.tapError((error) =>
          error.code === "lastfm_not_configured" || error.status === 503
            ? Effect.void
            : showToast({ message: t("settings.lastfm.connectFailed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: () => ScrobblingEvent.$LastfmStarted,
      onFailure: (error) =>
        error.code === "lastfm_not_configured" || error.status === 503
          ? ScrobblingEvent.$LastfmUnavailable
          : ScrobblingEvent.$LastfmFailed,
    },
  )
  .on(ScrobblingState.ConnectingLastfm, ScrobblingEvent.$LastfmStarted, ({ state }) =>
    ScrobblingState.Idle({ ...state, lastfmUnavailable: false }),
  )
  .on(ScrobblingState.ConnectingLastfm, ScrobblingEvent.$LastfmUnavailable, ({ state }) =>
    ScrobblingState.Idle({ ...state, lastfmUnavailable: true }),
  )
  .on(ScrobblingState.ConnectingLastfm, ScrobblingEvent.$LastfmFailed, ({ state }) =>
    ScrobblingState.Idle({ ...state, lastfmUnavailable: false }),
  )
  .on(ScrobblingState.Idle, ScrobblingEvent.DisconnectLastfm, ({ state }) =>
    ScrobblingState.DisconnectingLastfm({
      token: state.token,
      touched: state.touched,
      submitted: state.submitted,
      lastfmUnavailable: state.lastfmUnavailable,
    }),
  )
  .task(
    ScrobblingState.DisconnectingLastfm,
    () =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() => api.scrobbles.lastfmDisconnect());
        yield* reactivity.invalidate([sonarKeys("scrobbles")]);
        yield* showToast({ message: t("settings.saved"), tone: "success" });
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.lastfm.disconnectFailed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: () => ScrobblingEvent.$Disconnected,
      onFailure: () => ScrobblingEvent.$DisconnectFailed,
    },
  )
  .on(ScrobblingState.DisconnectingLastfm, ScrobblingEvent.$Disconnected, ({ state }) =>
    ScrobblingState.Idle({
      token: Redacted.make(""),
      touched: false,
      submitted: false,
      lastfmUnavailable: state.lastfmUnavailable,
    }),
  )
  .on(ScrobblingState.DisconnectingLastfm, ScrobblingEvent.$DisconnectFailed, ({ state }) =>
    ScrobblingState.Idle({
      token: state.token,
      touched: state.touched,
      submitted: state.submitted,
      lastfmUnavailable: state.lastfmUnavailable,
    }),
  );

const SettingsLinkRow = (options: {
  readonly href: string;
  readonly title: string;
  readonly hint: string;
}) =>
  h.a(
    { class: `row settings-link-row ${styles.linkRow}`, href: options.href },
    h.div(
      { class: `title ${styles.titleCol}` },
      h.span(options.title),
      h.small({ class: ui.muted }, options.hint),
    ),
    SvgIcon(["m9 18 6-6-6-6"]),
  );

export const SettingsPage = component(() =>
  Effect.gen(function* () {
    const status = yield* ScrobblingSettingsQuery.use(() => ({}));
    const version = yield* ServerVersionQuery.use(() => ({}));
    const sessionState = yield* fromStream(session.changes, session.state());
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();

    const search = yield* useMachine(searchMachine);
    const signOutTask = yield* useMachine(signOutMachine);
    const exportTask = yield* useMachine(exportLibraryMachine);
    const scrobbling = yield* useMachine(scrobblingMachine);

    const username = computed(() => sessionState().user?.username ?? null);
    const owner = computed(() => sessionState().user?.role === "owner");

    const trimmedSearch = computed(() => search.value().trim());
    const isFiltering = computed(() => trimmedSearch().length > 0);
    const visible = computed(() => visibleSettingsItems(search.value(), { owner: owner() }));

    const tokenValue = computed(() => Redacted.value(scrobbling.state().token));
    const tokenErrors = computed(() => {
      const state = scrobbling.state();
      if (state._tag !== "Idle") return [];
      return validateToken(state.token, state.touched || state.submitted);
    });
    const savingScrobbling = computed(() => scrobbling.matches("Saving"));
    const connectingLastfm = computed(() => scrobbling.matches("ConnectingLastfm"));
    const disconnectingLastfm = computed(() => scrobbling.matches("DisconnectingLastfm"));
    const lastfmUnavailable = computed(() => {
      const state = scrobbling.state();
      return state._tag === "Idle" && state.lastfmUnavailable;
    });

    const versionText = computed(() =>
      AsyncResult.match(version(), {
        onInitial: () => "…",
        onFailure: () => t("settings.about.unknown"),
        onSuccess: ({ value }) => `v${value.version}`,
      }),
    );

    const retryScrobbling = () => {
      void run(reactivity.invalidate([sonarKeys("scrobbles")]));
    };

    return h.section(
      { class: ui.page },
      PageHead({ title: t("settings.title") }),
      h.div(
        { class: `settings-search ${styles.search}` },
        h.div(
          { class: `settings-search-bar ${styles.searchBar}` },
          h.input({
            class: `input ${ui.input}`,
            type: "search",
            id: "settings-search",
            placeholder: t("settings.search.placeholder"),
            "aria-label": t("settings.search.label"),
            autocomplete: "off",
            value: search.value,
            onInput: (event) => search.send.Update({ query: event.currentTarget.value }),
            onKeyDown: (event) => {
              if (event.key === "Escape" && isFiltering()) {
                search.send.Clear();
              }
            },
          }),
          Show({
            when: isFiltering,
            children: () =>
              h.button(
                {
                  type: "button",
                  class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                  onClick: () => search.send.Clear(),
                },
                t("settings.search.clear"),
              ),
          }),
        ),
        Show({
          when: () => isFiltering() && visible().size > 0,
          children: () =>
            h.p({ class: `muted settings-search-meta ${ui.muted}`, "aria-live": "polite" }, () =>
              visible().size === 1
                ? t("settings.search.countOne")
                : t("settings.search.countMany", { count: String(visible().size) }),
            ),
        }),
      ),
      h.div(
        { class: `settings-stack ${styles.stack}` },
        Show({
          when: () => visible().size === 0,
          children: () =>
            h.div(
              { class: `panel settings-search-empty ${ui.card} ${ui.stack}` },
              h.p({ class: `muted ${ui.muted}` }, () =>
                t("settings.search.empty", { query: trimmedSearch() }),
              ),
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                  onClick: () => search.send.Clear(),
                },
                t("settings.search.reset"),
              ),
            ),
        }),
        Show({
          when: () => hasAnySetting(visible(), ["account", "account.subsonic"]),
          children: () =>
            h.div(
              { class: `settings-section ${styles.section}` },
              h.h2({ class: ui.sectionTitle }, t("settings.account")),
              Show({
                when: () => visible().has("account"),
                children: () =>
                  h.div({ class: `panel ${ui.card}` }, () => {
                    const currentUser = username();
                    return currentUser === null
                      ? h.div(
                          { class: `row ${ui.rowBetween}` },
                          h.div(
                            { class: `title ${styles.titleCol}` },
                            h.span(t("settings.account")),
                            h.small({ class: ui.muted }, t("settings.account.signedOut")),
                          ),
                          h.a(
                            {
                              class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                              href: loginRoute.href(),
                            },
                            t("settings.account.signIn"),
                          ),
                        )
                      : h.div(
                          { class: `row ${ui.rowBetween}` },
                          h.div(
                            { class: `title ${styles.titleCol}` },
                            h.span(t("settings.account.signedInAs", { name: currentUser })),
                            h.small({ class: ui.muted }, t("settings.account.hint")),
                          ),
                          h.button(
                            {
                              type: "button",
                              class: `btn btn-danger btn-sm ${ui.btn} ${ui.btnDanger} ${ui.btnSm}`,
                              disabled: signOutTask.running,
                              onClick: () => signOutTask.run(),
                            },
                            t("auth.signOut"),
                          ),
                        );
                  }),
              }),
              Show({
                when: () => visible().has("account.subsonic"),
                children: () => SettingsSubsonic(),
              }),
            ),
        }),
        Show({
          when: () => visible().has("family.accounts"),
          children: () =>
            h.section(
              {
                class: `settings-section ${styles.section}`,
                "aria-labelledby": "family-title",
              },
              h.div(
                { class: "settings-section-head" },
                h.h2({ id: "family-title", class: ui.sectionTitle }, t("family.title")),
                h.p({ class: `muted ${ui.muted}` }, t("family.hint")),
              ),
              SettingsFamily(),
            ),
        }),
        PluginSlot({ slot: "settings.banner" }),
        Show({
          when: () => visible().has("appearance"),
          children: () =>
            h.section(
              {
                class: `settings-section ${styles.section}`,
                "aria-labelledby": "settings-appearance-heading",
              },
              h.div(
                { class: "settings-section-head" },
                h.h2(
                  { id: "settings-appearance-heading", class: ui.sectionTitle },
                  t("settings.appearance"),
                ),
                h.p({ class: `muted ${ui.muted}` }, t("settings.appearance.hint")),
              ),
              SettingsAppearance(),
            ),
        }),
        Show({
          when: () =>
            hasAnySetting(visible(), [
              "playback.autoplay",
              "playback.sleepTimer",
              "playback.notifications",
              "playback.volumeBoost",
              "playback.normalization",
              "playback.equalizer",
              "playback.transitions",
              "playback.preload",
              "playback.shortcuts",
            ]),
          children: () =>
            h.div(
              { class: `settings-section ${styles.section}` },
              h.h2({ class: ui.sectionTitle }, t("settings.playback")),
              Show({
                when: () => visible().has("playback.autoplay"),
                children: () => SettingsAutoplay(),
              }),
              Show({
                when: () => visible().has("playback.sleepTimer"),
                children: () => SettingsSleepTimer(),
              }),
              Show({
                when: () => visible().has("playback.notifications"),
                children: () => SettingsNotifications(),
              }),
              Show({
                when: () => visible().has("playback.volumeBoost"),
                children: () => SettingsVolumeBoost(),
              }),
              Show({
                when: () => visible().has("playback.normalization"),
                children: () => SettingsNormalization(),
              }),
              Show({
                when: () => visible().has("playback.equalizer"),
                children: () => SettingsEqualizer(),
              }),
              Show({
                when: () => visible().has("playback.transitions"),
                children: () => SettingsTransitions(),
              }),
              Show({
                when: () => visible().has("playback.preload"),
                children: () => SettingsPreload(),
              }),
              Show({
                when: () => visible().has("playback.shortcuts"),
                children: () => SettingsShortcuts(),
              }),
            ),
        }),
        Show({
          when: () =>
            hasAnySetting(visible(), [
              "scrobbling.status",
              "scrobbling.listenbrainz",
              "scrobbling.lastfm",
            ]),
          children: () =>
            h.div(
              { class: `settings-section ${styles.section}` },
              h.div(
                { class: "settings-section-head" },
                h.h2({ class: ui.sectionTitle }, t("settings.scrobbling")),
                h.p({ class: `muted ${ui.muted}` }, t("settings.scrobbling.hint")),
              ),
              () =>
                AsyncResult.match(status(), {
                  onInitial: () => SkeletonRows(3),
                  onFailure: () =>
                    LoadError({
                      message: t("settings.loadFailed"),
                      onRetry: retryScrobbling,
                    }),
                  onSuccess: ({ value: current }) => {
                    const pending = current.pendingScrobbles ?? 0;
                    return h.div(
                      { class: `settings-cards ${styles.cards}` },
                      Show({
                        when: () => visible().has("scrobbling.status"),
                        children: () =>
                          h.div(
                            { class: `panel ${ui.card} ${ui.stack}` },
                            h.div(
                              { class: `row ${ui.rowBetween}` },
                              h.div(
                                { class: `title ${styles.titleCol}` },
                                h.span(t("settings.scrobbling.toggle")),
                                h.small({ class: ui.muted }, t("settings.scrobbling.toggleHint")),
                              ),
                              h.div(
                                { class: ui.row },
                                h.span(
                                  {
                                    class: `chip ${ui.badge}`,
                                    "data-kind": current.enabled === true ? "gen" : "ctx",
                                  },
                                  current.enabled === true
                                    ? t("settings.scrobbling.on")
                                    : t("settings.scrobbling.off"),
                                ),
                                h.button(
                                  {
                                    class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                                    type: "button",
                                    disabled: savingScrobbling,
                                    onClick: () =>
                                      scrobbling.send.ToggleEnabled({
                                        nextEnabled: !current.enabled,
                                      }),
                                  },
                                  current.enabled === true
                                    ? t("settings.scrobbling.disable")
                                    : t("settings.scrobbling.enable"),
                                ),
                              ),
                            ),
                            h.div(
                              { class: `row ${ui.rowBetween}` },
                              h.div(
                                { class: `title ${styles.titleCol}` },
                                h.span(t("settings.scrobbling.pending")),
                                h.small(
                                  { class: ui.muted },
                                  current.lastDeliveredAt == null
                                    ? t("settings.scrobbling.neverSent")
                                    : t("settings.scrobbling.lastSent", {
                                        date: formatTimestamp(current.lastDeliveredAt),
                                      }),
                                ),
                              ),
                              pending > 0
                                ? h.span({ class: `chip ${ui.badge}` }, String(pending))
                                : null,
                            ),
                          ),
                      }),
                      Show({
                        when: () => visible().has("scrobbling.listenbrainz"),
                        children: () =>
                          h.form(
                            {
                              class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
                              novalidate: true,
                              onSubmit: (event) => {
                                event.preventDefault();
                                scrobbling.send.SubmitToken();
                              },
                            },
                            h.h3("ListenBrainz"),
                            h.p(
                              { class: `muted ${ui.muted}`, id: "listenbrainz-hint" },
                              current.listenbrainzConnected
                                ? t("settings.listenbrainz.connected")
                                : t("settings.listenbrainz.missing"),
                            ),
                            h.div(
                              { class: `inline-form ${styles.inlineForm}` },
                              h.input({
                                class: `input ${ui.input}`,
                                type: "password",
                                id: "listenbrainz-token",
                                placeholder: t("settings.listenbrainz.token"),
                                "aria-label": t("settings.listenbrainz.token"),
                                autocomplete: "off",
                                "aria-invalid": () =>
                                  tokenErrors().length > 0 ? "true" : undefined,
                                "aria-describedby": () =>
                                  tokenErrors().length === 0
                                    ? "listenbrainz-hint"
                                    : "listenbrainz-hint listenbrainz-token-error",
                                value: tokenValue,
                                onInput: (event) =>
                                  scrobbling.send.UpdateToken({
                                    token: Redacted.make(event.currentTarget.value),
                                  }),
                                onBlur: () => scrobbling.send.BlurToken(),
                              }),
                              h.button(
                                {
                                  type: "submit",
                                  class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                                  disabled: savingScrobbling,
                                },
                                t("settings.listenbrainz.save"),
                              ),
                              current.listenbrainzConnected
                                ? h.button(
                                    {
                                      type: "button",
                                      class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                                      disabled: savingScrobbling,
                                      onClick: () => scrobbling.send.ClearToken(),
                                    },
                                    t("settings.listenbrainz.clear"),
                                  )
                                : null,
                            ),
                            Show({
                              when: () => tokenErrors().length > 0,
                              children: () =>
                                h.ul(
                                  {
                                    class: `field-error ${styles.errorList}`,
                                    id: "listenbrainz-token-error",
                                  },
                                  () => tokenErrors().map((message) => h.li(message)),
                                ),
                            }),
                          ),
                      }),
                      Show({
                        when: () => visible().has("scrobbling.lastfm"),
                        children: () =>
                          h.div(
                            { class: `panel settings-subpanel ${ui.card} ${ui.stack}` },
                            h.h3("Last.fm"),
                            current.lastfmConnected
                              ? h.div(
                                  { class: `row ${ui.rowBetween}` },
                                  h.div(
                                    { class: `title ${styles.titleCol}` },
                                    h.span(
                                      t("settings.lastfm.connectedAs", {
                                        name: current.lastfmUsername ?? "Last.fm",
                                      }),
                                    ),
                                  ),
                                  h.button(
                                    {
                                      type: "button",
                                      class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                                      disabled: disconnectingLastfm,
                                      onClick: () => scrobbling.send.DisconnectLastfm(),
                                    },
                                    t("settings.lastfm.disconnect"),
                                  ),
                                )
                              : lastfmUnavailable()
                                ? h.p(
                                    { class: `muted ${ui.muted}` },
                                    t("settings.lastfm.unavailable"),
                                  )
                                : [
                                    h.p({ class: `muted ${ui.muted}` }, t("settings.lastfm.hint")),
                                    h.div(
                                      { class: `actions ${styles.actions}` },
                                      h.button(
                                        {
                                          type: "button",
                                          class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                                          disabled: connectingLastfm,
                                          onClick: () => scrobbling.send.ConnectLastfm(),
                                        },
                                        t("settings.lastfm.connect"),
                                      ),
                                    ),
                                  ],
                          ),
                      }),
                    );
                  },
                }),
            ),
        }),
        Show({
          when: () =>
            hasAnySetting(visible(), ["library.imports", "library.offline", "library.export"]),
          children: () =>
            h.div(
              { class: `settings-section ${styles.section}` },
              h.h2({ class: ui.sectionTitle }, t("settings.library")),
              h.div(
                { class: `panel ${ui.card} ${ui.stack}` },
                Show({
                  when: () => visible().has("library.imports"),
                  children: () =>
                    SettingsLinkRow({
                      href: importsRoute.href(),
                      title: t("settings.library.imports"),
                      hint: t("settings.library.importsHint"),
                    }),
                }),
                Show({
                  when: () => visible().has("library.offline"),
                  children: () =>
                    SettingsLinkRow({
                      href: offlineRoute.href(),
                      title: t("settings.library.offline"),
                      hint: t("settings.library.offlineHint"),
                    }),
                }),
                Show({
                  when: () => visible().has("library.export"),
                  children: () =>
                    h.div(
                      { class: `row ${ui.rowBetween}` },
                      h.div(
                        { class: `title ${styles.titleCol}` },
                        h.span(t("settings.library.export")),
                        h.small({ class: ui.muted }, t("settings.library.exportHint")),
                      ),
                      h.button(
                        {
                          class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                          type: "button",
                          disabled: exportTask.running,
                          onClick: () => exportTask.run(),
                        },
                        t("settings.library.exportAction"),
                      ),
                    ),
                }),
              ),
            ),
        }),
        Show({
          when: () => visible().has("extensions.plugins"),
          children: () =>
            h.div(
              { class: `settings-section ${styles.section}` },
              h.h2({ class: ui.sectionTitle }, t("settings.extensions")),
              h.div(
                { class: `panel ${ui.card}` },
                SettingsLinkRow({
                  href: pluginsRoute.href(),
                  title: t("settings.extensions.plugins"),
                  hint: t("settings.extensions.pluginsHint"),
                }),
              ),
            ),
        }),
        Show({
          when: () => visible().has("about.version"),
          children: () =>
            h.div(
              { class: `settings-section ${styles.section}` },
              h.h2({ class: ui.sectionTitle }, t("settings.about")),
              h.div(
                { class: `panel ${ui.card}` },
                h.div(
                  { class: `row settings-about-row ${ui.rowBetween}` },
                  h.span({ class: "title" }, t("settings.about.version")),
                  h.span({ class: `mono muted ${styles.mono} ${ui.muted}` }, versionText),
                ),
              ),
            ),
        }),
      ),
    );
  }),
);
