import { Effect, FiberSet, Redacted, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { intlLocale, t } from "../lib/locale.ts";
import type { SettingsItemId } from "../lib/settings-search.ts";
import { showToast } from "../lib/toast.ts";
import { LoadError, SkeletonRows, ToggleSwitch, ui } from "./page-kit.ts";
import { ScrobblingSettingsQuery, decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { ScrobbleRetryResult } from "./schemas.ts";
import { SettingsScrobblers } from "./settings-scrobblers.ts";

const styles = {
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
    flexWrap: "wrap",
  }),
  errorList: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    color: "danger",
    fontSize: "xs",
  }),
  lastError: css.class({
    margin: "0",
    color: "danger",
    fontSize: "xs",
    overflowWrap: "anywhere",
  }),
};

const timestampFormat = new Intl.DateTimeFormat(intlLocale(), {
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

const retryPendingMachine = valueMachine({
  name: "settings-scrobbling-retry",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Void,
    success: Schema.Void,
    error: Schema.Never,
    run: () =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const result = yield* fetchFailure(() => api.scrobbles.retryPending()).pipe(
          Effect.flatMap(decodeInto(ScrobbleRetryResult)),
        );
        yield* reactivity.invalidate([sonarKeys("scrobbles")]);
        if (result.delivered > 0 && result.failed === 0) {
          yield* showToast({
            message: t("settings.scrobbling.retryDelivered", { count: String(result.delivered) }),
            tone: "success",
          });
          return;
        }
        if (result.failed > 0) {
          yield* showToast({
            message: t("settings.scrobbling.retryFailed", { count: String(result.failed) }),
            tone: "danger",
          });
          return;
        }
        yield* showToast({ message: t("settings.scrobbling.retryEmpty"), tone: "neutral" });
      }).pipe(
        Effect.catch(() =>
          showToast({ message: t("settings.scrobbling.retryError"), tone: "danger" }).pipe(
            Effect.asVoid,
          ),
        ),
      ),
  },
});

export const SettingsScrobblingSection = component(
  (props: { readonly visible: () => ReadonlySet<SettingsItemId>; readonly owner: () => boolean }) =>
    Effect.gen(function* () {
      const visible = props.visible;
      const owner = props.owner;
      const status = yield* ScrobblingSettingsQuery.use(() => ({}));
      const reactivity = yield* Reactivity.Reactivity;
      const run = yield* FiberSet.makeRuntime();
      const scrobbling = yield* useMachine(scrobblingMachine);
      const retryPending = yield* useMachine(retryPendingMachine);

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
      const showCoreScrobbling = computed(
        () =>
          visible().has("scrobbling.status") ||
          visible().has("scrobbling.listenbrainz") ||
          visible().has("scrobbling.lastfm"),
      );

      const retryScrobbling = () => {
        void run(reactivity.invalidate([sonarKeys("scrobbles")]));
      };

      return h.div(
        { class: `settings-section ${styles.section}` },
        h.div(
          { class: "settings-section-head" },
          h.h2({ class: ui.sectionTitle }, t("settings.scrobbling")),
          h.p({ class: `muted ${ui.muted}` }, t("settings.scrobbling.hint")),
        ),
        Show({
          when: showCoreScrobbling,
          children: () =>
            AsyncResult.match(status(), {
              onInitial: () => SkeletonRows(3),
              onFailure: (failure) =>
                LoadError({
                  message: t("settings.loadFailed"),
                  cause: failure.cause,
                  waiting: () => status().waiting,
                  onRetry: retryScrobbling,
                }),
              onSuccess: ({ value: current }) => {
                const pending = current.pendingScrobbles ?? 0;
                const lastError = current.lastError ?? null;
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
                          ToggleSwitch({
                            checked: () => current.enabled === true,
                            name: t("settings.scrobbling.toggle"),
                            disabled: savingScrobbling,
                            onChange: (next) =>
                              scrobbling.send.ToggleEnabled({ nextEnabled: next }),
                          }),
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
                            lastError === null
                              ? null
                              : h.p(
                                  { class: styles.lastError, role: "alert" },
                                  t("settings.scrobbling.lastError", { detail: lastError }),
                                ),
                          ),
                          h.div(
                            { class: styles.actions },
                            pending > 0
                              ? h.span({ class: `chip ${ui.badge}` }, String(pending))
                              : null,
                            pending > 0
                              ? h.button(
                                  {
                                    type: "button",
                                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                                    disabled: retryPending.running,
                                    onClick: () => retryPending.run(),
                                  },
                                  () =>
                                    retryPending.running()
                                      ? t("settings.scrobbling.retrying")
                                      : t("settings.scrobbling.retry"),
                                )
                              : null,
                          ),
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
                            "aria-invalid": () => (tokenErrors().length > 0 ? "true" : undefined),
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
                                  class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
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
                                  class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                                  disabled: disconnectingLastfm,
                                  onClick: () => scrobbling.send.DisconnectLastfm(),
                                },
                                t("settings.lastfm.disconnect"),
                              ),
                            )
                          : lastfmUnavailable()
                            ? h.div(
                                { class: ui.stack },
                                h.p(
                                  { class: `muted ${ui.muted}` },
                                  t("settings.lastfm.unavailable"),
                                ),
                                Show({
                                  when: owner,
                                  children: () =>
                                    h.div(
                                      { class: styles.actions },
                                      h.a(
                                        {
                                          class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                                          href: "#settings-integrations-lastfm",
                                        },
                                        t("settings.lastfm.configureServer"),
                                      ),
                                    ),
                                }),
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
        }),
        Show({ when: () => visible().has("scrobbling.others"), children: SettingsScrobblers }),
      );
    }),
);
