import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { Show, component } from "sigil/render";
import { Router } from "sigil/router";
import { computed, fromStream } from "sigil/signal";
import { loginRoute, pluginsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import { session, signOut } from "../lib/session.ts";
import { hasSettingInSection, visibleSettingsItems } from "../lib/settings-search.ts";
import { showToast } from "../lib/toast.ts";
import { PageHead, ui } from "./page-kit.ts";
import { PluginSlot } from "./plugin-slots.ts";
import { decodeInto, fetchFailure } from "./queries.ts";
import { SettingsAppearance } from "./settings-appearance.ts";
import { SettingsAutoplay } from "./settings-autoplay.ts";
import { SettingsEqualizer } from "./settings-equalizer.ts";
import { SettingsFamily } from "./settings-family.ts";
import { SettingsFederation } from "./settings-federation.ts";
import { SettingsIntegrations } from "./settings-integrations.ts";
import { SettingsLibrarySection } from "./settings-library-section.ts";
import { SettingsLinkRow } from "./settings-link-row.ts";
import { SettingsNormalization } from "./settings-normalization.ts";
import { SettingsNotifications } from "./settings-notifications.ts";
import { SettingsPreload } from "./settings-preload.ts";
import { SettingsScrobblingSection } from "./settings-scrobbling.ts";
import { SettingsShortcuts } from "./settings-shortcuts.ts";
import { SettingsSleepTimer } from "./settings-sleep-timer.ts";
import { SettingsSubsonic } from "./settings-subsonic.ts";
import { SettingsTransitions } from "./settings-transitions.ts";
import { SettingsVolumeBoost } from "./settings-volume-boost.ts";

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
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    minWidth: "0",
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

export const SettingsPage = component(() =>
  Effect.gen(function* () {
    const version = yield* ServerVersionQuery.use(() => ({}));
    const sessionState = yield* fromStream(session.changes, session.state());
    const search = yield* useMachine(searchMachine);
    const signOutTask = yield* useMachine(signOutMachine);
    const username = computed(() => sessionState().user?.username ?? null);
    const owner = computed(() => sessionState().user?.role === "owner");

    const trimmedSearch = computed(() => search.value().trim());
    const isFiltering = computed(() => trimmedSearch().length > 0);
    const visible = computed(() => visibleSettingsItems(search.value(), { owner: owner() }));

    const versionText = computed(() =>
      AsyncResult.match(version(), {
        onInitial: () => "…",
        onFailure: () => t("settings.about.unknown"),
        onSuccess: ({ value }) => `v${value.version}`,
      }),
    );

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
                  class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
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
                  class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                  onClick: () => search.send.Clear(),
                },
                t("settings.search.reset"),
              ),
            ),
        }),
        Show({
          when: () => hasSettingInSection(visible(), "account"),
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
                          h.span({ class: `muted ${ui.muted}` }, t("settings.account.signedOut")),
                          h.a(
                            {
                              class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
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
                              class: `btn btn-danger btn-sm ${ui.btnDanger} ${ui.btnSm}`,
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
          when: () => hasSettingInSection(visible(), "playback"),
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
          when: () => hasSettingInSection(visible(), "scrobbling"),
          children: () => SettingsScrobblingSection({ visible, owner }),
        }),
        Show({
          when: () => visible().has("services.integrations"),
          children: () => SettingsIntegrations(),
        }),
        Show({
          when: () => hasSettingInSection(visible(), "library"),
          children: () => SettingsLibrarySection({ visible }),
        }),
        Show({ when: () => visible().has("federation.servers"), children: SettingsFederation }),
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
