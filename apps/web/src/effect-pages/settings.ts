import { Command, Component, Query, Router, Subscription, UiSchema, Validation } from "effect/ui";
import { Html, HtmlFiles } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Redacted, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { session, signOut } from "../lib/session.ts";
import { hasAnySetting, visibleSettingsItems } from "../lib/settings-search.ts";
import { ShowToast } from "../lib/toast.ts";
import { LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import {
  ApiFailure,
  ScrobblingSettings,
  apiFailure,
  fetchFailure,
  settingsLayer,
} from "./queries.ts";
import { PluginSlot } from "./plugin-slots.ts";
import { SettingsAppearance } from "./settings-appearance.ts";
import { SettingsEqualizer } from "./settings-equalizer.ts";
import { SettingsFamily } from "./settings-family.ts";
import { SettingsAutoplay } from "./settings-autoplay.ts";
import { SettingsNormalization } from "./settings-normalization.ts";
import { SettingsNotifications } from "./settings-notifications.ts";
import { SettingsPreload } from "./settings-preload.ts";
import { SettingsShortcuts } from "./settings-shortcuts.ts";
import { SettingsSleepTimer } from "./settings-sleep-timer.ts";
import { SettingsSubsonic } from "./settings-subsonic.ts";
import { SettingsTransitions } from "./settings-transitions.ts";
import { SettingsVolumeBoost } from "./settings-volume-boost.ts";

const t = createTranslator("fr");

const VersionSchema = Schema.Struct({ version: Schema.String });

class ServerVersion extends Query.Service<ServerVersion>()("sonar/web/ServerVersion", {
  args: {},
  success: VersionSchema,
  error: ApiFailure,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.system.version()).pipe(
      Effect.flatMap((data) => Schema.decodeUnknownEffect(VersionSchema)(data)),
      Effect.mapError((error) =>
        error instanceof ApiFailure
          ? error
          : new ApiFailure({ code: "invalid_response", detail: error.message, status: 0 }),
      ),
    ),
  );
}

class RetrySettings extends Command.Service<RetrySettings>()("sonar/web/RetrySettings", {
  args: {},
  invalidates: () => [ScrobblingSettings.entry({})],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const timestampFormat = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
});

const formatTimestamp = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return timestampFormat.format(date);
};

export const ScrobblingValidation = Validation.make(
  {
    token: {
      value: Schema.Redacted(Schema.String),
      required: t("settings.listenbrainz.required"),
      rules: [
        [(token) => Redacted.value(token).trim().length > 0, t("settings.listenbrainz.blank")],
        [(token) => Redacted.value(token).trim().length <= 512, t("settings.listenbrainz.tooLong")],
      ],
    },
  },
  { mode: "onBlur" },
);

export const SettingsPageMessage = UiSchema.TaggedEnum({
  ChangedSession: { username: Schema.NullOr(Schema.String), owner: Schema.Boolean },
  UpdatedSearch: { query: Schema.String },
  ClickedClearSearch: {},
  ClickedSignOut: {},
  SignedOut: {},
  FailedSignOut: {},
  UpdatedToken: { token: Schema.Redacted(Schema.String) },
  BlurredToken: {},
  SubmittedToken: {},
  ClickedToggleScrobbling: {},
  ClickedClearToken: {},
  ClickedConnectLastfm: {},
  ClickedDisconnectLastfm: {},
  ClickedExport: {},
  ClickedRetry: {},
  SucceededSaveScrobbling: {},
  FailedSaveScrobbling: {},
  CompletedLastfmStart: {},
  LastfmUnavailable: {},
  FailedConnectLastfm: {},
  FailedDisconnectLastfm: {},
  FailedExport: {},
  CompletedExport: {},
});

const SignOutCommand = Command.make("SettingsSignOut", {}, () =>
  Effect.tryPromise(signOut).pipe(
    Effect.match({
      onSuccess: () => SettingsPageMessage.SignedOut(),
      onFailure: () => SettingsPageMessage.FailedSignOut(),
    }),
  ),
);

export class SaveScrobblingSettings extends Command.Service<SaveScrobblingSettings>()(
  "sonar/web/SaveScrobblingSettings",
  {
    args: {
      enabled: Schema.optional(Schema.Boolean),
      listenbrainzToken: Schema.optional(Schema.NullOr(Schema.Redacted(Schema.String))),
    },
    success: SettingsPageMessage,
    invalidates: () => [ScrobblingSettings.entry({})],
  },
) {
  static readonly layer = this.toLayer((body) =>
    Effect.tryPromise({
      try: () =>
        api.scrobbles.updateSettings({
          ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
          ...(body.listenbrainzToken === undefined
            ? {}
            : {
                listenbrainzToken:
                  body.listenbrainzToken === null ? null : Redacted.value(body.listenbrainzToken),
              }),
        }),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: () => SettingsPageMessage.SucceededSaveScrobbling(),
        onFailure: () => SettingsPageMessage.FailedSaveScrobbling(),
      }),
    ),
  );
}

export class ConnectLastfm extends Command.Service<ConnectLastfm>()("sonar/web/ConnectLastfm", {
  args: {},
  success: SettingsPageMessage,
}) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: () => api.scrobbles.lastfmStart(),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: (start) => {
          window.location.assign(start.url);
          return SettingsPageMessage.CompletedLastfmStart();
        },
        onFailure: (error) =>
          error.code === "lastfm_not_configured" || error.status === 503
            ? SettingsPageMessage.LastfmUnavailable()
            : SettingsPageMessage.FailedConnectLastfm(),
      }),
    ),
  );
}

class DisconnectLastfm extends Command.Service<DisconnectLastfm>()("sonar/web/DisconnectLastfm", {
  args: {},
  success: SettingsPageMessage,
  invalidates: () => [ScrobblingSettings.entry({})],
}) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: () => api.scrobbles.lastfmDisconnect(),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: () => SettingsPageMessage.SucceededSaveScrobbling(),
        onFailure: () => SettingsPageMessage.FailedDisconnectLastfm(),
      }),
    ),
  );
}

export class ExportLibrary extends Command.Service<ExportLibrary>()("sonar/web/ExportLibrary", {
  args: {},
  success: SettingsPageMessage,
}) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: () => api.library.export(),
      catch: apiFailure,
    }).pipe(
      Effect.flatMap((dump) =>
        HtmlFiles.download(
          new File(
            [JSON.stringify(dump, null, 2)],
            `sonar-export-${new Date().toISOString().slice(0, 10)}.json`,
            {
              type: "application/json",
            },
          ),
        ),
      ),
      Effect.match({
        onSuccess: () => SettingsPageMessage.CompletedExport(),
        onFailure: () => SettingsPageMessage.FailedExport(),
      }),
    ),
  );
}

const Chevron = <Msg>(h: Html.H<Msg>) =>
  h.svg
    .class("icon settings-link-chevron")
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(h.path.attr("d", "m9 18 6-6-6-6"));

const SettingsLinkRow = <Msg>(
  h: Html.H<Msg>,
  options: { readonly href: string; readonly title: string; readonly hint: string },
) =>
  h.a
    .class("row settings-link-row")
    .attr("href", options.href)
    .children(
      h.div.class("title").children(h.span(options.title), h.small(options.hint)),
      Chevron(h),
    );

const SettingsPageDef = Html.component({
  name: "SettingsPage",
  model: Schema.Struct({
    username: Schema.NullOr(Schema.String),
    owner: Schema.Boolean,
    searchQuery: Schema.String,
    form: ScrobblingValidation.State,
    lastfmUnavailable: Schema.Boolean,
  }),
  message: SettingsPageMessage,
  restore: false,
  queries: {
    status: { query: ScrobblingSettings, args: () => ({}) },
    version: { query: ServerVersion, args: () => ({}) },
  },
});

const SettingsPageNoDeps = SettingsPageDef.make({
  init: () => ({
    username: null,
    owner: false,
    searchQuery: "",
    form: ScrobblingValidation.init({ token: Redacted.make("") }),
    lastfmUnavailable: false,
  }),
  update: {
    ChangedSession: ($, { username, owner }) => $.evolve({ username, owner }),
    UpdatedSearch: ($, { query }) => $.evolve({ searchQuery: query }),
    ClickedClearSearch: ($) => $.evolve({ searchQuery: "" }),
    ClickedSignOut: ($) => $.run(SignOutCommand.make()),
    SignedOut: ($) => $.run(Router.push(AppRoute, AppRoute.Login()).pipe(Command.asNoop)),
    FailedSignOut: ($) =>
      $.run(ShowToast.make({ message: t("auth.signOutFailed"), tone: "danger" })),
    UpdatedToken: ($, { token }) => ({
      ...$.model,
      form: ScrobblingValidation.change($.model.form, "token", token),
    }),
    BlurredToken: ($) => ({
      ...$.model,
      form: ScrobblingValidation.blur($.model.form, "token"),
    }),
    SubmittedToken: ($) => {
      const form = ScrobblingValidation.submit($.model.form);
      return Option.match(ScrobblingValidation.validate(form).value, {
        onNone: () => ({ ...$.model, form }),
        onSome: ({ token }) =>
          $.evolve({ form }).run(
            SaveScrobblingSettings.make({
              listenbrainzToken: Redacted.make(Redacted.value(token).trim()),
            }),
          ),
      });
    },
    ClickedToggleScrobbling: ($) => {
      const status = $.queries.status;
      if (!AsyncResult.isSuccess(status)) return $.model;
      return $.run(SaveScrobblingSettings.make({ enabled: !status.value.enabled }));
    },
    ClickedClearToken: ($) => $.run(SaveScrobblingSettings.make({ listenbrainzToken: null })),
    ClickedConnectLastfm: ($) => $.run(ConnectLastfm.make()),
    ClickedDisconnectLastfm: ($) => $.run(DisconnectLastfm.make()),
    ClickedExport: ($) => $.run(ExportLibrary.make()),
    ClickedRetry: ($) => $.run(RetrySettings.make({})),
    SucceededSaveScrobbling: ($) =>
      $.evolve({ form: ScrobblingValidation.init({ token: Redacted.make("") }) }).run(
        ShowToast.make({ message: t("settings.saved"), tone: "success" }),
      ),
    CompletedExport: ($) =>
      $.run(ShowToast.make({ message: t("settings.library.exportDone"), tone: "success" })),
    CompletedLastfmStart: ($) => $.model,
    LastfmUnavailable: ($) => $.evolve({ lastfmUnavailable: true }),
    FailedSaveScrobbling: ($) =>
      $.run(ShowToast.make({ message: t("settings.saveFailed"), tone: "danger" })),
    FailedConnectLastfm: ($) =>
      $.run(ShowToast.make({ message: t("settings.lastfm.connectFailed"), tone: "danger" })),
    FailedDisconnectLastfm: ($) =>
      $.run(ShowToast.make({ message: t("settings.lastfm.disconnectFailed"), tone: "danger" })),
    FailedExport: ($) =>
      $.run(ShowToast.make({ message: t("settings.library.exportFailed"), tone: "danger" })),
  },
  subscriptions: () => [
    Subscription.make(
      "settings-session",
      session.changes.pipe(
        Stream.map(({ user }) =>
          SettingsPageMessage.ChangedSession({
            username: user?.username ?? null,
            owner: user?.role === "owner",
          }),
        ),
      ),
    ),
  ],
  view: (h, model) => {
    const tokenField = ScrobblingValidation.validate(model.form).fields.token;
    const tokenErrors = tokenField._tag === "Invalid" ? tokenField.errors : [];
    const versionText = AsyncResult.match(h.queries.version, {
      onInitial: () => "…",
      onFailure: () => t("settings.about.unknown"),
      onSuccess: ({ value }) => `v${value.version}`,
    });
    const visible = visibleSettingsItems(model.searchQuery, { owner: model.owner });
    const trimmedSearch = model.searchQuery.trim();
    const isFiltering = trimmedSearch.length > 0;
    const showAccount = hasAnySetting(visible, ["account", "account.subsonic"]);
    const showFamily = visible.has("family.accounts");
    const showAppearance = visible.has("appearance");
    const showPlayback = hasAnySetting(visible, [
      "playback.autoplay",
      "playback.sleepTimer",
      "playback.notifications",
      "playback.volumeBoost",
      "playback.normalization",
      "playback.equalizer",
      "playback.transitions",
      "playback.preload",
      "playback.shortcuts",
    ]);
    const showScrobbling = hasAnySetting(visible, [
      "scrobbling.status",
      "scrobbling.listenbrainz",
      "scrobbling.lastfm",
    ]);
    const showLibrary = hasAnySetting(visible, [
      "library.imports",
      "library.offline",
      "library.export",
    ]);
    const showExtensions = visible.has("extensions.plugins");
    const showAbout = visible.has("about.version");

    return h.section(
      PageHead(h, { title: t("settings.title") }),
      h.div.class("settings-search").children(
        h.div.class("settings-search-bar").children(
          h.input
            .class("input")
            .attr("type", "search")
            .attrs({
              id: "settings-search",
              placeholder: t("settings.search.placeholder"),
              "aria-label": t("settings.search.label"),
              autocomplete: "off",
            })
            .value(model.searchQuery)
            .on("input", ({ value }) => SettingsPageMessage.UpdatedSearch({ query: value }))
            .on("keydown", ({ key }) =>
              key === "Escape" && isFiltering
                ? SettingsPageMessage.ClickedClearSearch()
                : undefined,
            ),
          isFiltering &&
            h.button
              .attr("type", "button")
              .class("btn btn-ghost btn-sm")
              .on("click", SettingsPageMessage.ClickedClearSearch())
              .children(t("settings.search.clear")),
        ),
        isFiltering &&
          visible.size > 0 &&
          h.p
            .class("muted settings-search-meta")
            .attr("aria-live", "polite")
            .children(
              visible.size === 1
                ? t("settings.search.countOne")
                : t("settings.search.countMany", { count: String(visible.size) }),
            ),
      ),
      h.div.class("settings-stack").children(
        visible.size === 0 &&
          h.div
            .class("panel settings-search-empty")
            .children(
              h.p.class("muted").children(t("settings.search.empty", { query: trimmedSearch })),
              h.button
                .attr("type", "button")
                .class("btn btn-secondary btn-sm")
                .on("click", SettingsPageMessage.ClickedClearSearch())
                .children(t("settings.search.reset")),
            ),
        showAccount &&
          h.div
            .class("settings-section")
            .children(
              h.h2(t("settings.account")),
              visible.has("account") &&
                h.div
                  .class("panel")
                  .children(
                    model.username === null
                      ? h.div
                          .class("row")
                          .children(
                            h.div
                              .class("title")
                              .children(
                                h.span(t("settings.account")),
                                h.small(t("settings.account.signedOut")),
                              ),
                            h.a
                              .class("btn btn-primary btn-sm")
                              .attr("href", "/login")
                              .children(t("settings.account.signIn")),
                          )
                      : h.div
                          .class("row")
                          .children(
                            h.div
                              .class("title")
                              .children(
                                h.span(t("settings.account.signedInAs", { name: model.username })),
                                h.small(t("settings.account.hint")),
                              ),
                            h.button
                              .attr("type", "button")
                              .class("btn btn-danger btn-sm")
                              .disabled(h.isRunning(SignOutCommand))
                              .on("click", SettingsPageMessage.ClickedSignOut())
                              .children(t("auth.signOut")),
                          ),
                  ),
              visible.has("account.subsonic") && SettingsSubsonic(h, {}),
            ),
        showFamily &&
          h.section
            .class("settings-section")
            .attr("aria-labelledby", "family-title")
            .children(
              h.div
                .class("settings-section-head")
                .children(
                  h.h2.attr("id", "family-title").children(t("family.title")),
                  h.p.class("muted").children(t("family.hint")),
                ),
              SettingsFamily(h, {}),
            ),
        PluginSlot(h, { props: { slot: "settings.banner" } }),
        showAppearance &&
          h.section
            .class("settings-section")
            .attr("aria-labelledby", "settings-appearance-heading")
            .children(
              h.div
                .class("settings-section-head")
                .children(
                  h.h2.attr("id", "settings-appearance-heading").children(t("settings.appearance")),
                  h.p.class("muted").children(t("settings.appearance.hint")),
                ),
              SettingsAppearance(h, {}),
            ),
        showPlayback &&
          h.div
            .class("settings-section")
            .children(
              h.h2(t("settings.playback")),
              visible.has("playback.autoplay") && SettingsAutoplay(h, {}),
              visible.has("playback.sleepTimer") && SettingsSleepTimer(h, {}),
              visible.has("playback.notifications") && SettingsNotifications(h, {}),
              visible.has("playback.volumeBoost") && SettingsVolumeBoost(h, {}),
              visible.has("playback.normalization") && SettingsNormalization(h, {}),
              visible.has("playback.equalizer") && SettingsEqualizer(h, {}),
              visible.has("playback.transitions") && SettingsTransitions(h, {}),
              visible.has("playback.preload") && SettingsPreload(h, {}),
              visible.has("playback.shortcuts") && SettingsShortcuts(h, {}),
            ),
        showScrobbling &&
          h.div.class("settings-section").children(
            h.div
              .class("settings-section-head")
              .children(
                h.h2(t("settings.scrobbling")),
                h.p.class("muted").children(t("settings.scrobbling.hint")),
              ),
            AsyncResult.match(h.queries.status, {
              onInitial: () => SkeletonRows(h, 3),
              onFailure: () =>
                LoadError(h, {
                  message: t("settings.loadFailed"),
                  retry: SettingsPageMessage.ClickedRetry(),
                }),
              onSuccess: ({ value: current }) => {
                const pending = current.pendingScrobbles ?? 0;
                return h.div.class("settings-cards").children(
                  visible.has("scrobbling.status") &&
                    h.div.class("panel").children(
                      h.div.class("row").children(
                        h.div
                          .class("title")
                          .children(
                            h.span(t("settings.scrobbling.toggle")),
                            h.small(t("settings.scrobbling.toggleHint")),
                          ),
                        h.span
                          .class("chip")
                          .attr("data-kind", current.enabled === true ? "gen" : "ctx")
                          .children(
                            current.enabled === true
                              ? t("settings.scrobbling.on")
                              : t("settings.scrobbling.off"),
                          ),
                        h.button
                          .class("btn btn-secondary btn-sm")
                          .attr("type", "button")
                          .disabled(h.isRunning(SaveScrobblingSettings))
                          .on("click", SettingsPageMessage.ClickedToggleScrobbling())
                          .children(
                            current.enabled === true
                              ? t("settings.scrobbling.disable")
                              : t("settings.scrobbling.enable"),
                          ),
                      ),
                      h.div.class("row").children(
                        h.div.class("title").children(
                          h.span(t("settings.scrobbling.pending")),
                          h.small(
                            current.lastDeliveredAt == null
                              ? t("settings.scrobbling.neverSent")
                              : t("settings.scrobbling.lastSent", {
                                  date: formatTimestamp(current.lastDeliveredAt),
                                }),
                          ),
                        ),
                        pending > 0 && h.span.class("chip").children(String(pending)),
                      ),
                    ),
                  visible.has("scrobbling.listenbrainz") &&
                    h.form
                      .class("panel settings-subpanel")
                      .attr("novalidate", "")
                      .on("submit", SettingsPageMessage.SubmittedToken())
                      .children(
                        h.h3("ListenBrainz"),
                        h.p
                          .class("muted")
                          .attr("id", "listenbrainz-hint")
                          .children(
                            current.listenbrainzConnected
                              ? t("settings.listenbrainz.connected")
                              : t("settings.listenbrainz.missing"),
                          ),
                        h.div.class("inline-form").children(
                          h.input
                            .class("input")
                            .attr("type", "password")
                            .attrs({
                              id: "listenbrainz-token",
                              placeholder: t("settings.listenbrainz.token"),
                              "aria-label": t("settings.listenbrainz.token"),
                              autocomplete: "off",
                              "aria-invalid": tokenField._tag === "Invalid" ? "true" : undefined,
                              "aria-describedby":
                                tokenErrors.length === 0
                                  ? "listenbrainz-hint"
                                  : "listenbrainz-hint listenbrainz-token-error",
                            })
                            .value(Redacted.value(tokenField.value))
                            .on("input", ({ value }) =>
                              SettingsPageMessage.UpdatedToken({ token: Redacted.make(value) }),
                            )
                            .on("blur", () => SettingsPageMessage.BlurredToken()),
                          h.button
                            .attr("type", "submit")
                            .class("btn btn-primary")
                            .disabled(h.isRunning(SaveScrobblingSettings))
                            .children(t("settings.listenbrainz.save")),
                          current.listenbrainzConnected &&
                            h.button
                              .attr("type", "button")
                              .class("btn btn-ghost btn-sm")
                              .disabled(h.isRunning(SaveScrobblingSettings))
                              .on("click", SettingsPageMessage.ClickedClearToken())
                              .children(t("settings.listenbrainz.clear")),
                        ),
                        tokenErrors.length > 0 &&
                          h.ul
                            .class("field-error")
                            .attr("id", "listenbrainz-token-error")
                            .children(
                              tokenErrors.map((message, index) =>
                                h.li.key(String(index)).children(message),
                              ),
                            ),
                      ),
                  visible.has("scrobbling.lastfm") &&
                    h.div.class("panel settings-subpanel").children(
                      h.h3("Last.fm"),
                      current.lastfmConnected
                        ? h.div.class("row").children(
                            h.div.class("title").children(
                              h.span(
                                t("settings.lastfm.connectedAs", {
                                  name: current.lastfmUsername ?? "Last.fm",
                                }),
                              ),
                            ),
                            h.button
                              .attr("type", "button")
                              .class("btn btn-ghost btn-sm")
                              .disabled(h.isRunning(DisconnectLastfm))
                              .on("click", SettingsPageMessage.ClickedDisconnectLastfm())
                              .children(t("settings.lastfm.disconnect")),
                          )
                        : model.lastfmUnavailable
                          ? h.p.class("muted").children(t("settings.lastfm.unavailable"))
                          : [
                              h.p.class("muted").children(t("settings.lastfm.hint")),
                              h.div
                                .class("actions")
                                .children(
                                  h.button
                                    .attr("type", "button")
                                    .class("btn btn-secondary")
                                    .disabled(h.isRunning(ConnectLastfm))
                                    .on("click", SettingsPageMessage.ClickedConnectLastfm())
                                    .children(t("settings.lastfm.connect")),
                                ),
                            ],
                    ),
                );
              },
            }),
          ),
        showLibrary &&
          h.div.class("settings-section").children(
            h.h2(t("settings.library")),
            h.div.class("panel").children(
              visible.has("library.imports") &&
                SettingsLinkRow(h, {
                  href: "/imports",
                  title: t("settings.library.imports"),
                  hint: t("settings.library.importsHint"),
                }),
              visible.has("library.offline") &&
                SettingsLinkRow(h, {
                  href: "/offline",
                  title: t("settings.library.offline"),
                  hint: t("settings.library.offlineHint"),
                }),
              visible.has("library.export") &&
                h.div
                  .class("row")
                  .children(
                    h.div
                      .class("title")
                      .children(
                        h.span(t("settings.library.export")),
                        h.small(t("settings.library.exportHint")),
                      ),
                    h.button
                      .class("btn btn-secondary btn-sm")
                      .attr("type", "button")
                      .disabled(h.isRunning(ExportLibrary))
                      .on("click", SettingsPageMessage.ClickedExport())
                      .children(t("settings.library.exportAction")),
                  ),
            ),
          ),
        showExtensions &&
          h.div.class("settings-section").children(
            h.h2(t("settings.extensions")),
            h.div.class("panel").children(
              SettingsLinkRow(h, {
                href: "/plugins",
                title: t("settings.extensions.plugins"),
                hint: t("settings.extensions.pluginsHint"),
              }),
            ),
          ),
        showAbout &&
          h.div
            .class("settings-section")
            .children(
              h.h2(t("settings.about")),
              h.div
                .class("panel")
                .children(
                  h.div
                    .class("row settings-about-row")
                    .children(
                      h.span.class("title").children(t("settings.about.version")),
                      h.span.class("mono muted").children(versionText),
                    ),
                ),
            ),
      ),
    );
  },
});

const settingsCommandLayer = Layer.mergeAll(
  SaveScrobblingSettings.layer,
  ConnectLastfm.layer,
  DisconnectLastfm.layer,
  ExportLibrary.layer,
  ServerVersion.layer,
  RetrySettings.layer,
);

export const SettingsPage = SettingsPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(settingsLayer, settingsCommandLayer)),
);
