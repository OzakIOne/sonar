import { Effect, FiberSet, Redacted, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { For, Show, component } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import { session } from "../lib/session.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, SkeletonRows, UnavailableNotice, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, isEndpointUnavailable, sonarKeys } from "./queries.ts";
import { ScrobblerList } from "./schemas.ts";
import {
  connectScrobblerMachine,
  disconnectScrobblerMachine,
} from "./settings-scrobblers-machines.ts";

type ScrobblerValue = (typeof ScrobblerList.Type)["items"][number];
type DraftField = "address" | ScrobblerValue["fields"][number];

const titleId = "scrobblers-title";

const styles = {
  list: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  item: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
    padding: "3",
    borderRadius: "sm",
    backgroundColor: "surface2",
  }),
  row: css.class({
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: "3",
    flexWrap: "wrap",
  }),
  info: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    minWidth: "0",
    flex: "1 1 180px",
  }),
  name: css.class({ fontWeight: "semibold", overflowWrap: "anywhere" }),
  mono: css.class({ fontFamily: "mono", fontSize: "xs", overflowWrap: "anywhere" }),
  meta: css.class({ color: "fgMuted", fontSize: "xs", overflowWrap: "anywhere" }),
  lastError: css.class({ color: "danger", fontSize: "xs", overflowWrap: "anywhere" }),
  status: css.class({ alignSelf: "flex-start" }),
  actions: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
  form: css.class({ display: "flex", flexDirection: "column", gap: "3" }),
  field: css.class({ display: "flex", flexDirection: "column", gap: "1.5" }),
};

const ScrobblersQuery = Query.make({
  name: "sonar/Scrobblers",
  arg: Schema.Struct({ userId: Schema.String }),
  lookup: () =>
    fetchFailure(() => api.scrobbles.services()).pipe(Effect.flatMap(decodeInto(ScrobblerList))),
  keys: () => [sonarKeys("scrobbles")],
  staleTime: 0,
});

const errorText = (input: { readonly code: string; readonly isOwner: boolean }): string => {
  const { code } = input;
  if (code === "scrobbler_refused") return t("settings.scrobblers.error.refused");
  if (code === "scrobbler_unreachable") return t("settings.scrobblers.error.unreachable");
  if (code === "invalid_address") return t("settings.scrobblers.error.address");
  if (code === "scrobbler_address_required") {
    return input.isOwner
      ? t("settings.scrobblers.error.addressRequired")
      : t("settings.scrobblers.needsOwner");
  }
  if (code === "invalid_body") return t("settings.scrobblers.error.invalid");
  return t("settings.scrobblers.error.generic");
};

const fieldLabel = (field: DraftField): string => {
  switch (field) {
    case "address":
      return t("settings.scrobblers.address");
    case "username":
      return t("settings.scrobblers.username");
    case "password":
      return t("settings.scrobblers.password");
    case "token":
      return t("settings.scrobblers.token");
  }
};

const errorConcerns = (input: { readonly code: string; readonly field: DraftField }): boolean => {
  if (input.code === "invalid_address" || input.code === "scrobbler_address_required") {
    return input.field === "address";
  }
  return input.code === "scrobbler_refused" && input.field !== "address";
};

const focusWhenIdle = (element: HTMLElement): void => {
  queueMicrotask(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) element.focus({ preventScroll: true });
  });
};

const serviceKey = (service: { readonly pluginId: string; readonly scrobblerId: string }) =>
  `${service.pluginId}/${service.scrobblerId}`;

const formIdOf = (service: ScrobblerValue): string =>
  `scrobbler-${service.pluginId}-${service.scrobblerId}`;

const serviceRef = (service: ScrobblerValue) => ({
  pluginId: service.pluginId,
  scrobblerId: service.scrobblerId,
  name: service.name,
});

export const SettingsScrobblers = component(() =>
  Effect.gen(function* () {
    const services = yield* ScrobblersQuery.use(() => ({ userId: session.state().user?.id ?? "" }));
    const sessionState = yield* fromStream(session.changes, session.state());
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const connect = yield* useMachine(connectScrobblerMachine);
    const disconnect = yield* useMachine(disconnectScrobblerMachine);

    const isOwner = computed(() => sessionState().user?.role === "owner");
    const connecting = computed(() => connect.matches("Connecting"));
    const disconnecting = computed(() => disconnect.matches("Disconnecting"));
    const openService = computed(() => {
      const state = connect.state();
      return state._tag === "Closed" ? null : serviceKey(state.service);
    });
    const draftValue = (field: DraftField): string => {
      const state = connect.state();
      if (state._tag === "Closed") return "";
      if (field === "address") return state.draft.address ?? "";
      if (field === "username") return state.draft.username;
      return Redacted.value(state.draft[field]);
    };
    const isInvalid = (field: DraftField): boolean => {
      const state = connect.state();
      return (
        state._tag === "Editing" &&
        state.errorCode !== null &&
        errorConcerns({ code: state.errorCode, field })
      );
    };
    let lastOpened: string | null = null;
    const errorLabel = computed(() => {
      const state = connect.state();
      return state._tag === "Editing" && state.errorCode !== null
        ? errorText({ code: state.errorCode, isOwner: isOwner() })
        : null;
    });
    const confirming = computed(() => {
      const state = disconnect.state();
      return state._tag === "Idle" ? state.confirming : null;
    });

    const fieldRow = (input: {
      readonly service: ScrobblerValue;
      readonly field: DraftField;
      readonly isFirst: boolean;
    }) => {
      const formId = formIdOf(input.service);
      const id = `${formId}-${input.field}`;
      const hintId = input.field === "password" ? `${id}-hint` : null;
      const secret = input.field === "password" || input.field === "token";
      return h.div(
        { class: styles.field },
        h.label({ for: id }, fieldLabel(input.field)),
        h.input({
          class: `input ${ui.input}`,
          type: secret ? "password" : "text",
          id,
          autocomplete: "off",
          readonly: connecting,
          "aria-invalid": () => (isInvalid(input.field) ? "true" : "false"),
          "aria-describedby": () =>
            [hintId, errorLabel() === null ? null : `${formId}-error`]
              .filter((part) => part !== null)
              .join(" ") || undefined,
          ref: (element) => {
            if (input.isFirst) focusWhenIdle(element);
          },
          value: () => draftValue(input.field),
          onInput: (event) =>
            connect.send.Edit({ field: input.field, value: event.currentTarget.value }),
        }),
        hintId === null
          ? null
          : h.span({ id: hintId, class: styles.meta }, t("settings.scrobblers.passwordHint")),
      );
    };

    const connectForm = (service: ScrobblerValue) => {
      const fields: ReadonlyArray<DraftField> =
        service.selfHosted && isOwner() ? ["address", ...service.fields] : service.fields;
      return h.form(
        {
          class: `settings-scrobbler-form ${styles.form}`,
          novalidate: true,
          onSubmit: (event) => {
            event.preventDefault();
            connect.send.Submit();
          },
        },
        ...fields.map((field, index) => fieldRow({ service, field, isFirst: index === 0 })),
        Show({
          when: () => errorLabel() !== null,
          children: () =>
            h.p(
              {
                id: `${formIdOf(service)}-error`,
                class: `field-error ${ui.error}`,
                role: "alert",
              },
              () => errorLabel() ?? "",
            ),
        }),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "submit",
              class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
              disabled: connecting,
            },
            t("settings.scrobblers.submit"),
          ),
          h.button(
            {
              type: "button",
              class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
              disabled: connecting,
              onClick: () => connect.send.Close(),
            },
            t("settings.scrobblers.cancel"),
          ),
        ),
      );
    };

    const connectionStatus = (service: ScrobblerValue): string =>
      service.username === null
        ? t("settings.scrobblers.connected")
        : t("settings.scrobblers.connectedAs", { name: service.username });

    const serviceItem = (service: ScrobblerValue) => {
      const needsOwner = () => service.selfHosted && service.address === null && !isOwner();
      return h.li(
        { class: styles.item },
        h.div(
          { class: styles.row },
          h.div(
            { class: styles.info },
            h.span({ class: styles.name }, service.name),
            service.description === "" ? null : h.span({ class: styles.meta }, service.description),
            service.address === null ? null : h.code({ class: styles.mono }, service.address),
            service.connected
              ? h.span({ class: `chip ${ui.badge} ${styles.status}` }, connectionStatus(service))
              : null,
            service.pendingScrobbles === 0
              ? null
              : h.span(
                  { class: styles.meta },
                  t("settings.scrobblers.pending", { count: String(service.pendingScrobbles) }),
                ),
            service.lastError == null
              ? null
              : h.span(
                  { class: styles.lastError, role: "alert" },
                  t("settings.scrobblers.lastError", { detail: service.lastError }),
                ),
            service.available
              ? null
              : h.span({ class: styles.meta }, t("settings.scrobblers.unavailable")),
            Show({
              when: () => service.available && needsOwner(),
              children: () => h.span({ class: styles.meta }, t("settings.scrobblers.needsOwner")),
            }),
          ),
          h.div(
            { class: styles.actions },
            Show({
              when: () =>
                service.available && !needsOwner() && openService() !== serviceKey(service),
              children: () =>
                h.button(
                  {
                    type: "button",
                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                    disabled: () => connecting() || disconnecting(),
                    ref: (element) => {
                      if (lastOpened === serviceKey(service)) focusWhenIdle(element);
                    },
                    onClick: () => {
                      lastOpened = serviceKey(service);
                      connect.send.Open({
                        service: serviceRef(service),
                        address: service.selfHosted && isOwner() ? (service.address ?? "") : null,
                      });
                    },
                  },
                  service.connected
                    ? t("settings.scrobblers.reconnect", { name: service.name })
                    : t("settings.scrobblers.connect", { name: service.name }),
                ),
            }),
            Show({
              when: () => service.connected && openService() !== serviceKey(service),
              children: () =>
                h.button(
                  {
                    type: "button",
                    class: `btn btn-danger btn-sm ${ui.btnDanger} ${ui.btnSm}`,
                    disabled: () => connecting() || disconnecting(),
                    onClick: () => disconnect.send.Request({ service: serviceRef(service) }),
                  },
                  t("settings.scrobblers.disconnect", { name: service.name }),
                ),
            }),
          ),
        ),
        Show({
          when: () => openService() === serviceKey(service),
          children: () => connectForm(service),
        }),
      );
    };

    return h.section(
      {
        class: `panel settings-subpanel settings-scrobblers ${ui.card} ${ui.stack}`,
        "aria-labelledby": titleId,
      },
      h.h3({ id: titleId }, t("settings.scrobblers.title")),
      h.p({ class: `muted ${ui.muted}` }, t("settings.scrobblers.hint")),
      () =>
        AsyncResult.match(services(), {
          onInitial: () => SkeletonRows(3),
          onFailure: (failure) => {
            const onRetry = () => {
              void run(reactivity.invalidate([sonarKeys("scrobbles")]));
            };
            return isEndpointUnavailable(failure.cause)
              ? UnavailableNotice({
                  message: t("settings.unavailableOnServer"),
                  waiting: () => services().waiting,
                  onRetry,
                })
              : LoadError({
                  message: t("settings.scrobblers.loadFailed"),
                  cause: failure.cause,
                  waiting: () => services().waiting,
                  onRetry,
                });
          },
          onSuccess: ({ value }) =>
            value.items.length === 0
              ? h.p({ class: `muted ${ui.muted}` }, t("settings.scrobblers.empty"))
              : h.ul(
                  { class: styles.list, "aria-label": t("settings.scrobblers.title") },
                  For({ each: () => value.items, key: serviceKey, children: serviceItem }),
                ),
        }),
      Show({
        when: () => confirming() !== null,
        children: () => {
          const pending = confirming();
          if (pending === null) return null;
          return ConfirmDialog({
            open: true,
            title: t("settings.scrobblers.disconnectTitle", { name: pending.name }),
            message: t("settings.scrobblers.disconnectDescription"),
            confirmLabel: t("settings.scrobblers.disconnectConfirm"),
            danger: true,
            onConfirm: () => disconnect.send.Confirm(),
            onCancel: () => disconnect.send.Cancel(),
          });
        },
      }),
    );
  }),
);
