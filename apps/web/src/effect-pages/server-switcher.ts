import { Dialog } from "@sigil/kit";
import { Effect, Schema, Stream } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component, For, Show } from "sigil/render";
import { computed, watch } from "sigil/signal";
import { css } from "../design.ts";
import {
  activeServerId,
  addRemoteServer,
  listRemoteServers,
  LOCAL_SERVER_ID,
  normalizeServerUrl,
  removeRemoteServer,
  ServerEntrySchema,
  switchServer,
} from "../lib/servers.ts";
import { makeState } from "../lib/state.ts";
import { ui } from "./page-kit.ts";
import { t } from "../lib/locale.ts";

const switcherOpenRequests = makeState(0);

export const requestOpenServerSwitcher = (): void => {
  switcherOpenRequests.update((count) => count + 1);
};

const ServerSwitcherState = Schema.Struct({
  servers: Schema.Array(ServerEntrySchema),
  activeId: Schema.String,
  name: Schema.String,
  url: Schema.String,
  error: Schema.String,
});

const styles = {
  trigger: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: "2",
    width: "full",
  }),
  dot: css.class({
    width: "8px",
    height: "8px",
    borderRadius: "full",
    flexShrink: 0,
  }),
  dotLocal: css.class({
    backgroundColor: "success",
  }),
  dotRemote: css.class({
    backgroundColor: "accent",
  }),
  title: css.class({
    margin: "0",
    fontSize: "lg",
    fontWeight: "semibold",
  }),
  description: css.class({
    margin: "0",
    marginTop: "1",
    fontSize: "sm",
    color: "fgMuted",
  }),
  list: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    marginTop: "4",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    padding: "2.5",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    backgroundColor: "surface1",
    _current: {
      borderColor: "accent",
      backgroundColor: "accentSoft",
    },
  }),
  rowInfo: css.class({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1",
  }),
  rowActions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1.5",
  }),
  form: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    marginTop: "4",
    paddingTop: "4",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
  formTitle: css.class({
    margin: "0",
    fontSize: "sm",
    fontWeight: "semibold",
  }),
  fields: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  footer: css.class({
    display: "flex",
    justifyContent: "flex-end",
    marginTop: "4",
  }),
};

const ServerSwitcherView = component((props: { readonly headless: boolean }) =>
  Effect.gen(function* () {
    const dialog = yield* Dialog.use({ modal: true });
    yield* Effect.forkScoped(
      switcherOpenRequests.changes().pipe(
        Stream.drop(1),
        Stream.runForEach(() => Effect.sync(() => dialog.setOpen(true))),
      ),
    );

    const switcherMachine = valueMachine({
      name: "server-switcher",
      schema: ServerSwitcherState,
      initial: {
        servers: [...listRemoteServers()],
        activeId: activeServerId(),
        name: "",
        url: "",
        error: "",
      },
      events: {
        Refresh: {},
        SetName: { name: Schema.String },
        SetUrl: { url: Schema.String },
        SetError: { error: Schema.String },
        Added: { servers: Schema.Array(ServerEntrySchema) },
        Switched: { id: Schema.String },
        Removed: { id: Schema.String, activeId: Schema.String },
      },
      on: {
        Refresh: (state) => ({
          ...state,
          servers: [...listRemoteServers()],
          activeId: activeServerId(),
          error: "",
        }),
        SetName: (state, { name }) => ({ ...state, name, error: "" }),
        SetUrl: (state, { url }) => ({ ...state, url, error: "" }),
        SetError: (state, { error }) => ({ ...state, error }),
        Added: (state, { servers }) => ({ ...state, servers, name: "", url: "", error: "" }),
        Switched: (state, { id }) => ({ ...state, activeId: id }),
        Removed: (state, { id, activeId }) => ({
          ...state,
          servers: state.servers.filter((entry) => entry.id !== id),
          activeId,
        }),
      },
    });

    const handle = yield* useMachine(switcherMachine);

    watch(() => {
      if (dialog.open()) handle.send.Refresh();
    });

    const activeRemote = computed(() => {
      const state = handle.value();
      return state.servers.find((entry) => entry.id === state.activeId);
    });
    const activeLabel = computed(() => {
      const remote = activeRemote();
      return remote === undefined ? t("servers.local") : remote.label;
    });

    const onSwitch = (id: string) => {
      dialog.setOpen(false);
      if (id === handle.value().activeId) return;
      handle.send.Switched({ id });
      switchServer(id);
    };

    const onRemove = (id: string) => {
      const wasActive = handle.value().activeId === id;
      removeRemoteServer(id);
      if (wasActive) {
        handle.send.Removed({ id, activeId: LOCAL_SERVER_ID });
        dialog.setOpen(false);
        switchServer(LOCAL_SERVER_ID);
      } else {
        handle.send.Removed({ id, activeId: handle.value().activeId });
      }
    };

    const onSubmit = (event: SubmitEvent) => {
      event.preventDefault();
      const state = handle.value();
      const normalized = normalizeServerUrl(state.url);
      if (normalized === null) {
        handle.send.SetError({ error: t("servers.invalidUrl") });
        return;
      }
      addRemoteServer({ label: state.name.trim(), url: normalized });
      handle.send.Added({ servers: [...listRemoteServers()] });
    };

    return h.div(
      { class: "server-switcher" },
      props.headless
        ? null
        : h.button(
            {
              type: "button",
              bind: () => ({
                ...dialog.trigger(),
                label: `${t("servers.button")} (${activeLabel()})`,
              }),
              class: `btn btn-ghost btn-sm server-switcher-trigger ${ui.btnGhost} ${ui.btnSm} ${styles.trigger}`,
            },
            h.span({
              class: [
                "server-dot",
                styles.dot,
                () =>
                  activeRemote() === undefined
                    ? styles.dotLocal
                    : `server-dot--remote ${styles.dotRemote}`,
              ],
              "aria-hidden": "true",
            }),
            h.span({ class: `truncate ${ui.truncate}` }, activeLabel),
          ),
      h.div({
        bind: dialog.backdrop,
        class: `confirm-backdrop ${ui.dialogBackdrop}`,
      }),
      h.div(
        {
          bind: dialog.content,
          class: `confirm-popup server-switcher-popup ${ui.dialogContent}`,
        },
        h.h2({ bind: dialog.title, class: `confirm-title ${styles.title}` }, t("servers.title")),
        h.p(
          { bind: dialog.description, class: `confirm-description ${styles.description}` },
          t("servers.hint"),
        ),
        h.div(
          { class: `server-list ${styles.list}` },
          h.div(
            {
              class: [
                "server-row",
                styles.row,
                () => handle.value().activeId === LOCAL_SERVER_ID && "server-row--active",
              ],
              "aria-current": () =>
                handle.value().activeId === LOCAL_SERVER_ID ? "true" : undefined,
            },
            h.div(
              { class: `server-row-info ${styles.rowInfo}` },
              h.span({ class: "server-row-name" }, t("servers.local")),
            ),
            Show({
              when: () => handle.value().activeId === LOCAL_SERVER_ID,
              fallback: h.button(
                {
                  type: "button",
                  class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                  onClick: () => onSwitch(LOCAL_SERVER_ID),
                },
                t("servers.switch"),
              ),
              children: h.span({ class: `chip ${ui.badge}` }, t("servers.active")),
            }),
          ),
          For({
            each: () => handle.value().servers,
            key: (entry) => entry.id,
            children: (entry) =>
              h.div(
                {
                  class: [
                    "server-row",
                    styles.row,
                    () => handle.value().activeId === entry.id && "server-row--active",
                  ],
                  "aria-current": () => (handle.value().activeId === entry.id ? "true" : undefined),
                },
                h.div(
                  { class: `server-row-info ${styles.rowInfo}` },
                  h.span({ class: "server-row-name" }, entry.label),
                  h.small({ class: `muted truncate ${ui.muted} ${ui.truncate}` }, entry.url),
                ),
                h.div(
                  { class: `server-row-actions ${styles.rowActions}` },
                  Show({
                    when: () => handle.value().activeId === entry.id,
                    fallback: h.button(
                      {
                        type: "button",
                        class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                        onClick: () => onSwitch(entry.id),
                      },
                      t("servers.switch"),
                    ),
                    children: h.span({ class: `chip ${ui.badge}` }, t("servers.active")),
                  }),
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                      "aria-label": t("servers.remove", { name: entry.label }),
                      onClick: () => onRemove(entry.id),
                    },
                    "×",
                  ),
                ),
              ),
          }),
        ),
        h.form(
          { class: `server-add-form ${styles.form}`, onSubmit },
          h.h3({ class: styles.formTitle }, t("servers.addTitle")),
          h.div(
            { class: `server-add-fields ${styles.fields}` },
            h.input({
              class: `input ${ui.input}`,
              type: "text",
              placeholder: t("servers.namePlaceholder"),
              "aria-label": t("servers.nameLabel"),
              value: () => handle.value().name,
              onInput: (event) => handle.send.SetName({ name: event.currentTarget.value }),
            }),
            h.input({
              class: `input ${ui.input}`,
              type: "url",
              placeholder: t("servers.urlPlaceholder"),
              "aria-label": t("servers.urlLabel"),
              "aria-invalid": () => (handle.value().error.length > 0 ? "true" : undefined),
              value: () => handle.value().url,
              onInput: (event) => handle.send.SetUrl({ url: event.currentTarget.value }),
            }),
            h.button(
              {
                type: "submit",
                class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                disabled: () => handle.value().url.trim().length === 0,
              },
              t("servers.addSubmit"),
            ),
          ),
          Show({
            when: () => handle.value().error.length > 0,
            children: h.p(
              { class: `field-error ${ui.error}`, role: "alert" },
              () => handle.value().error,
            ),
          }),
        ),
        h.div(
          { class: `confirm-actions ${styles.footer}` },
          h.button(
            {
              type: "button",
              bind: () => ({ ...dialog.closeTrigger(), label: t("nav.close") }),
              class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
            },
            t("nav.close"),
          ),
        ),
      ),
    );
  }),
);

export const ServerSwitcher = (props?: { readonly headless?: boolean }) =>
  ServerSwitcherView({ headless: props?.headless === true });
