import { Effect, FiberSet, Redacted, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { Show, component } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api, apiBaseUrl } from "../lib/client.ts";
import { session } from "../lib/session.ts";
import { absoluteApiBaseUrl } from "../lib/servers.ts";
import { showToast } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { SubsonicPassword, SubsonicSettings } from "./schemas.ts";
import { intlLocale, t } from "../lib/locale.ts";

const titleId = "subsonic-title";
const passwordId = "subsonic-password";
const createdFormat = new Intl.DateTimeFormat(intlLocale(), {
  dateStyle: "medium",
  timeStyle: "short",
});

const styles = {
  details: css.class({
    display: "grid",
    gridTemplateColumns: "auto 1fr",
    gap: "2",
    margin: "0",
    fontSize: "sm",
  }),
  dt: css.class({
    color: "fgMuted",
    fontWeight: "medium",
  }),
  dd: css.class({
    margin: "0",
  }),
  mono: css.class({
    fontFamily: "mono",
  }),
  secret: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  warning: css.class({
    margin: "0",
    fontSize: "xs",
    color: "warning",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
};

const formatCreatedAt = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : createdFormat.format(date);
};

export const SubsonicSettingsQuery = Query.make({
  name: "sonar/SubsonicSettings",
  arg: Schema.Struct({ userId: Schema.String }),
  lookup: () =>
    fetchFailure(() => api.subsonic.settings()).pipe(Effect.flatMap(decodeInto(SubsonicSettings))),
  keys: () => [sonarKeys("auth")],
  staleTime: 0,
});

const Confirming = Schema.NullOr(Schema.Literals(["regenerate", "revoke"]));

const SubsonicState = State({
  Idle: {
    password: Schema.NullOr(Schema.Redacted(Schema.String)),
    confirming: Confirming,
  },
  Generating: {},
  Revoking: {},
});

const SubsonicEvent = Event({
  ClickGenerate: { configured: Schema.Boolean },
  ClickRevoke: {},
  ConfirmRegenerate: {},
  ConfirmRevoke: {},
  CancelConfirm: {},
  $Generated: { password: Schema.Redacted(Schema.String) },
  $FailedGenerate: {},
  $Revoked: {},
  $FailedRevoke: {},
});

const subsonicMachine = Machine.make({
  name: "settings-subsonic",
  state: SubsonicState,
  event: SubsonicEvent,
  initial: () => SubsonicState.Idle({ password: null, confirming: null }),
})
  .on(SubsonicState.Idle, SubsonicEvent.ClickGenerate, ({ state, event }) =>
    event.configured
      ? SubsonicState.Idle({ ...state, confirming: "regenerate" })
      : SubsonicState.Generating,
  )
  .on(SubsonicState.Idle, SubsonicEvent.ClickRevoke, ({ state }) =>
    SubsonicState.Idle({ ...state, confirming: "revoke" }),
  )
  .on(SubsonicState.Idle, SubsonicEvent.ConfirmRegenerate, () => SubsonicState.Generating)
  .on(SubsonicState.Idle, SubsonicEvent.ConfirmRevoke, () => SubsonicState.Revoking)
  .on(SubsonicState.Idle, SubsonicEvent.CancelConfirm, ({ state }) =>
    SubsonicState.Idle({ ...state, confirming: null }),
  )
  .task(
    SubsonicState.Generating,
    () =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const generated = yield* fetchFailure(() => api.subsonic.rotate()).pipe(
          Effect.flatMap(decodeInto(SubsonicPassword)),
        );
        yield* reactivity.invalidate([sonarKeys("auth")]);
        yield* showToast({ message: t("settings.subsonic.generated"), tone: "success" });
        return Redacted.make(generated.password);
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.subsonic.generateFailed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: (password) => SubsonicEvent.$Generated({ password }),
      onFailure: () => SubsonicEvent.$FailedGenerate,
    },
  )
  .on(SubsonicState.Generating, SubsonicEvent.$Generated, ({ event }) =>
    SubsonicState.Idle({ password: event.password, confirming: null }),
  )
  .on(SubsonicState.Generating, SubsonicEvent.$FailedGenerate, () =>
    SubsonicState.Idle({ password: null, confirming: null }),
  )
  .task(
    SubsonicState.Revoking,
    () =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() => api.subsonic.revoke());
        yield* reactivity.invalidate([sonarKeys("auth")]);
        yield* showToast({ message: t("settings.subsonic.revoked"), tone: "success" });
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.subsonic.revokeFailed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: () => SubsonicEvent.$Revoked,
      onFailure: () => SubsonicEvent.$FailedRevoke,
    },
  )
  .on(SubsonicState.Revoking, SubsonicEvent.$Revoked, () =>
    SubsonicState.Idle({ password: null, confirming: null }),
  )
  .on(SubsonicState.Revoking, SubsonicEvent.$FailedRevoke, () =>
    SubsonicState.Idle({ password: null, confirming: null }),
  );

const copyPasswordMachine = valueMachine({
  name: "settings-subsonic-copy",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Redacted(Schema.String),
    success: Schema.Void,
    error: Schema.Never,
    run: ({ input: password }) =>
      Effect.tryPromise(() => navigator.clipboard.writeText(Redacted.value(password))).pipe(
        Effect.flatMap(() =>
          showToast({ message: t("settings.subsonic.copied"), tone: "success" }).pipe(
            Effect.asVoid,
          ),
        ),
        Effect.catch(() =>
          showToast({ message: t("settings.subsonic.copyFailed"), tone: "danger" }).pipe(
            Effect.asVoid,
          ),
        ),
      ),
  },
});

export const SettingsSubsonic = component(() =>
  Effect.gen(function* () {
    const settings = yield* SubsonicSettingsQuery.use(() => ({
      userId: session.state().user?.id ?? "",
    }));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const machine = yield* useMachine(subsonicMachine);
    const copy = yield* useMachine(copyPasswordMachine);

    const serverAddress = absoluteApiBaseUrl({
      baseUrl: apiBaseUrl,
      pageOrigin: globalThis.location?.origin ?? "",
    });
    const busy = computed(() => machine.matches("Generating") || machine.matches("Revoking"));
    const password = computed(() => {
      const state = machine.state();
      return state._tag === "Idle" ? state.password : null;
    });
    const confirming = computed(() => {
      const state = machine.state();
      return state._tag === "Idle" ? state.confirming : null;
    });

    const retry = () => {
      void run(reactivity.invalidate([sonarKeys("auth")]));
    };

    const warningNotice = Show({
      when: () => password() !== null,
      children: () =>
        h.p(
          { class: `settings-subsonic-warning ${styles.warning}` },
          t("settings.subsonic.onceWarning"),
        ),
    });

    const passwordRows = Show({
      when: password,
      children: (secret) => [
        h.dt({ class: styles.dt }, t("settings.subsonic.newPassword")),
        h.dd(
          { class: `settings-subsonic-secret ${styles.dd} ${styles.secret}` },
          h.code({ class: `mono ${styles.mono}`, id: passwordId }, () => Redacted.value(secret())),
          h.button(
            {
              class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
              type: "button",
              disabled: copy.running,
              onClick: () => copy.run(secret()),
            },
            t("settings.subsonic.copy"),
          ),
        ),
      ],
    });

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": titleId,
      },
      h.h3({ id: titleId }, t("settings.subsonic.title")),
      h.p({ class: `muted ${ui.muted}` }, t("settings.subsonic.hint")),
      () =>
        AsyncResult.match(settings(), {
          onInitial: () => SkeletonRows(2),
          onFailure: (failure) =>
            LoadError({
              message: t("settings.subsonic.loadFailed"),
              cause: failure.cause,
              waiting: () => settings().waiting,
              onRetry: retry,
            }),
          onSuccess: ({ value: current }) => [
            h.dl(
              { class: `settings-subsonic-details ${styles.details}` },
              h.dt({ class: styles.dt }, t("settings.subsonic.server")),
              h.dd({ class: `mono ${styles.dd} ${styles.mono}` }, serverAddress),
              h.dt({ class: styles.dt }, t("settings.subsonic.username")),
              h.dd({ class: `mono ${styles.dd} ${styles.mono}` }, current.username),
              h.dt({ class: styles.dt }, t("settings.subsonic.password")),
              h.dd(
                { class: styles.dd },
                h.span(
                  { role: "status" },
                  current.configured && current.createdAt !== null
                    ? t("settings.subsonic.createdAt", {
                        date: formatCreatedAt(current.createdAt),
                      })
                    : t("settings.subsonic.notConfigured"),
                ),
              ),
              passwordRows,
            ),
            warningNotice,
            h.div(
              { class: `actions ${styles.actions}` },
              h.button(
                {
                  class: current.configured
                    ? `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`
                    : `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                  type: "button",
                  disabled: busy,
                  onClick: () => machine.send.ClickGenerate({ configured: current.configured }),
                },
                current.configured
                  ? t("settings.subsonic.regenerate")
                  : t("settings.subsonic.generate"),
              ),
              current.configured
                ? h.button(
                    {
                      class: `btn btn-danger btn-sm ${ui.btnDanger} ${ui.btnSm}`,
                      type: "button",
                      disabled: busy,
                      onClick: () => machine.send.ClickRevoke(),
                    },
                    t("settings.subsonic.revoke"),
                  )
                : null,
            ),
          ],
        }),
      Show({
        when: () => confirming() === "regenerate",
        children: () =>
          ConfirmDialog({
            open: true,
            title: t("settings.subsonic.regenerateTitle"),
            message: t("settings.subsonic.regenerateDescription"),
            confirmLabel: t("settings.subsonic.confirmRegenerate"),
            danger: true,
            onConfirm: () => machine.send.ConfirmRegenerate(),
            onCancel: () => machine.send.CancelConfirm(),
          }),
      }),
      Show({
        when: () => confirming() === "revoke",
        children: () =>
          ConfirmDialog({
            open: true,
            title: t("settings.subsonic.revokeTitle"),
            message: t("settings.subsonic.revokeDescription"),
            confirmLabel: t("settings.subsonic.confirmRevoke"),
            danger: true,
            onConfirm: () => machine.send.ConfirmRevoke(),
            onCancel: () => machine.send.CancelConfirm(),
          }),
      }),
    );
  }),
);
