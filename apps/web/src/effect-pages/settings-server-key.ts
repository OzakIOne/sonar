import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { Show, component } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { session } from "../lib/session.ts";
import { showToast } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { ServerKey, ServerKeyAccess } from "./schemas.ts";
import { accessText } from "./settings-security-format.ts";
import { securityRefresh } from "./settings-security-refresh.ts";
import { t } from "../lib/locale.ts";

type ServerKeyAccessValue = typeof ServerKeyAccess.Type;

const titleId = "server-key-title";
const selectId = "server-key-access";

const ACCESS_ORDER: ReadonlyArray<ServerKeyAccessValue> = ["off", "read", "write", "full"];
const isAccess = Schema.is(ServerKeyAccess);
const accessRank = (access: ServerKeyAccessValue): number => ACCESS_ORDER.indexOf(access);

const styles = {
  details: css.class({ margin: "0", fontSize: "sm", color: "fgMuted" }),
  form: css.class({ display: "flex", flexDirection: "column", gap: "3" }),
  field: css.class({ display: "flex", flexDirection: "column", gap: "1.5" }),
  actions: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
};

export const ServerKeyQuery = Query.make({
  name: "sonar/ServerKey",
  arg: Schema.Struct({ userId: Schema.String }),
  lookup: () =>
    fetchFailure(() => api.security.serverKey()).pipe(Effect.flatMap(decodeInto(ServerKey))),
  keys: () => [sonarKeys("auth")],
  staleTime: 0,
});

const ServerKeyState = State({
  Idle: {
    draft: Schema.NullOr(ServerKeyAccess),
    confirming: Schema.NullOr(ServerKeyAccess),
  },
  Saving: { access: ServerKeyAccess },
});

const ServerKeyEvent = Event({
  Select: { access: Schema.String },
  Apply: { current: ServerKeyAccess },
  Confirm: {},
  Cancel: {},
  $Saved: {},
  $Failed: {},
});

const serverKeyMachine = Machine.make({
  name: "settings-server-key",
  state: ServerKeyState,
  event: ServerKeyEvent,
  initial: () => ServerKeyState.Idle({ draft: null, confirming: null }),
})
  .on(ServerKeyState.Idle, ServerKeyEvent.Select, ({ state, event }) =>
    ServerKeyState.Idle({
      draft: isAccess(event.access) ? event.access : state.draft,
      confirming: null,
    }),
  )
  .on(ServerKeyState.Idle, ServerKeyEvent.Apply, ({ state, event }) => {
    if (state.draft === null || state.draft === event.current) return state;
    return accessRank(state.draft) < accessRank(event.current)
      ? ServerKeyState.Idle({ draft: state.draft, confirming: state.draft })
      : ServerKeyState.Saving({ access: state.draft });
  })
  .on(ServerKeyState.Idle, ServerKeyEvent.Cancel, ({ state }) =>
    ServerKeyState.Idle({ draft: state.draft, confirming: null }),
  )
  .on(ServerKeyState.Idle, ServerKeyEvent.Confirm, ({ state }) =>
    state.confirming === null ? state : ServerKeyState.Saving({ access: state.confirming }),
  )
  .task(
    ServerKeyState.Saving,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() => api.security.setServerKey({ access: state.access })).pipe(
          Effect.flatMap(decodeInto(ServerKey)),
        );
        yield* reactivity.invalidate([sonarKeys("auth")]);
        securityRefresh.bump();
        yield* showToast({ message: t("settings.serverKey.saved"), tone: "success" });
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.serverKey.saveFailed"), tone: "danger" }),
        ),
      ),
    { onSuccess: () => ServerKeyEvent.$Saved, onFailure: () => ServerKeyEvent.$Failed },
  )
  .on(ServerKeyState.Saving, ServerKeyEvent.$Saved, () =>
    ServerKeyState.Idle({ draft: null, confirming: null }),
  )
  .on(ServerKeyState.Saving, ServerKeyEvent.$Failed, ({ state }) =>
    ServerKeyState.Idle({ draft: state.access, confirming: null }),
  );

export const SettingsServerKey = component(() =>
  Effect.gen(function* () {
    const key = yield* ServerKeyQuery.use(() => ({ userId: session.state().user?.id ?? "" }));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const machine = yield* useMachine(serverKeyMachine);

    const currentAccess = computed(() => {
      const current = key();
      return AsyncResult.isSuccess(current) ? current.value.access : "off";
    });
    const selected = computed(() => {
      const state = machine.state();
      if (state._tag === "Idle" && state.draft !== null) return state.draft;
      return currentAccess();
    });
    const saving = computed(() => machine.matches("Saving"));
    const cannotApply = computed(() => saving() || selected() === currentAccess());
    const confirming = computed(() => {
      const state = machine.state();
      return state._tag === "Idle" ? state.confirming : null;
    });

    const retry = () => {
      void run(reactivity.invalidate([sonarKeys("auth")]));
    };

    const showSection = computed(() => {
      const current = key();
      return !AsyncResult.isSuccess(current) || current.value.configured;
    });

    return Show({
      when: showSection,
      children: () =>
        h.section(
          {
            class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
            "aria-labelledby": titleId,
          },
          h.h3({ id: titleId }, t("settings.serverKey.title")),
          h.p({ class: `muted ${ui.muted}` }, t("settings.serverKey.hint")),
          () =>
            AsyncResult.match(key(), {
              onInitial: () => SkeletonRows(2),
              onFailure: () =>
                LoadError({ message: t("settings.serverKey.loadFailed"), onRetry: retry }),
              onSuccess: ({ value }) => {
                if (!value.configured) return null;
                const options = ACCESS_ORDER.filter(
                  (access) => accessRank(access) <= accessRank(value.maxAccess),
                );
                return h.div(
                  { class: styles.form },
                  h.p(
                    { class: styles.details },
                    t("settings.serverKey.current", { access: accessText(value.access) }),
                  ),
                  h.div(
                    { class: styles.field },
                    h.label({ for: selectId }, t("settings.serverKey.choice")),
                    h.select(
                      {
                        class: `select ${ui.select}`,
                        id: selectId,
                        value: selected,
                        onChange: (event) =>
                          machine.send.Select({ access: event.currentTarget.value }),
                      },
                      ...options.map((access) => h.option({ value: access }, accessText(access))),
                    ),
                  ),
                  h.div(
                    { class: styles.actions },
                    h.button(
                      {
                        type: "button",
                        class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                        disabled: cannotApply,
                        onClick: () => machine.send.Apply({ current: value.access }),
                      },
                      t("settings.serverKey.change"),
                    ),
                  ),
                );
              },
            }),
          Show({
            when: () => confirming() !== null,
            children: () =>
              ConfirmDialog({
                open: true,
                title: t("settings.serverKey.confirmTitle"),
                message: t("settings.serverKey.confirmDescription", {
                  access: accessText(confirming() ?? "off"),
                }),
                confirmLabel: t("settings.serverKey.confirmChange"),
                danger: true,
                onConfirm: () => machine.send.Confirm(),
                onCancel: () => machine.send.Cancel(),
              }),
          }),
        ),
    });
  }),
);
