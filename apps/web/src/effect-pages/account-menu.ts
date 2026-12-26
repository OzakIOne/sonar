import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { type Accessor, onCleanup } from "sigil/signal";
import { loginRoute, settingsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { t } from "../lib/locale.ts";
import { activeRemoteServer } from "../lib/servers.ts";
import { settingsIcon } from "./menu-icons.ts";
import { SvgIcon, ui } from "./page-kit.ts";
import { requestOpenServerSwitcher } from "./server-switcher.ts";

const burgerIcon = ["M4 6h16", "M4 12h16", "M4 18h16"];
const signOutIcon = ["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "m16 17 5-5-5-5", "M21 12H9"];
const signInIcon = ["M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4", "m10 17 5-5-5-5", "M15 12H3"];

const MENU_ID = "account-menu-popover";

const styles = {
  root: css.class({
    position: "relative",
    marginLeft: "auto",
    flexShrink: 0,
  }),
  trigger: css.class({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "controlMd",
    height: "controlMd",
    padding: "0",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: "transparent",
    color: "fgMuted",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2", color: "fg" },
    '&[aria-expanded="true"]': {
      backgroundColor: "surface2",
      borderColor: "borderSubtle",
      color: "fg",
    },
  }),
  menu: css.class({
    position: "absolute",
    top: "calc(100% + 6px)",
    right: "0",
    zIndex: 45,
    minWidth: "200px",
    padding: "1.5",
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    borderRadius: "md",
    boxShadow: "pop",
  }),
  accountHead: css.class({
    paddingInline: "2.5",
    paddingBlock: "2",
    marginBottom: "1",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
    fontSize: "xs",
    fontWeight: "semibold",
    color: "fgMuted",
  }),
  item: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2.5",
    width: "full",
    paddingInline: "2.5",
    paddingBlock: "2",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
    coarse: { minHeight: "controlLg" },
  }),
  itemDanger: css.class({
    color: "danger",
    _hover: { backgroundColor: "dangerSoft", color: "danger" },
  }),
  itemIcon: css.class({
    display: "inline-flex",
    width: "iconMd",
    height: "iconMd",
    flexShrink: 0,
    color: "fgMuted",
  }),
  itemIconDanger: css.class({
    color: "danger",
  }),
  serverDotWrap: css.class({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "iconMd",
    height: "iconMd",
    flexShrink: 0,
  }),
  serverDot: css.class({
    width: "8px",
    height: "8px",
    borderRadius: "full",
  }),
  serverDotLocal: css.class({
    backgroundColor: "success",
  }),
  serverDotRemote: css.class({
    backgroundColor: "accent",
  }),
};

const menuMachine = valueMachine({
  name: "account-menu",
  schema: Schema.Struct({ open: Schema.Boolean }),
  initial: { open: false },
  events: {
    Toggle: {},
    Close: {},
  },
  on: {
    Toggle: (state) => ({ open: !state.open }),
    Close: () => ({ open: false }),
  },
});

export interface AccountMenuUser {
  readonly username: string;
}

export const AccountMenu = component(
  (props: { readonly user: Accessor<AccountMenuUser | null>; readonly onSignOut: () => void }) =>
    Effect.gen(function* () {
      const state = yield* useMachine(menuMachine);
      const isOpen = () => state.value().open;
      let rootEl: HTMLDivElement | null = null;
      let triggerEl: HTMLButtonElement | null = null;

      const close = () => {
        if (isOpen()) state.send.Close();
      };

      const doc = globalThis.document;
      if (doc !== undefined) {
        const onPointerDown = (event: PointerEvent) => {
          if (!isOpen()) return;
          const target = event.target;
          if (target instanceof Node && rootEl?.contains(target)) return;
          state.send.Close();
        };
        const onKeyDown = (event: KeyboardEvent) => {
          if (!isOpen() || event.key !== "Escape") return;
          event.preventDefault();
          state.send.Close();
          triggerEl?.focus();
        };
        doc.addEventListener("pointerdown", onPointerDown);
        doc.addEventListener("keydown", onKeyDown);
        onCleanup(() => {
          doc.removeEventListener("pointerdown", onPointerDown);
          doc.removeEventListener("keydown", onKeyDown);
        });
      }

      return h.div(
        {
          class: `account-menu ${styles.root}`,
          ref: (el) => {
            rootEl = el;
          },
        },
        h.button(
          {
            type: "button",
            class: `account-menu-trigger ${styles.trigger}`,
            "aria-label": t("nav.accountMenu"),
            "aria-haspopup": "menu",
            "aria-expanded": () => (isOpen() ? "true" : "false"),
            "aria-controls": MENU_ID,
            ref: (el) => {
              triggerEl = el;
            },
            onClick: () => state.send.Toggle(),
          },
          SvgIcon(burgerIcon),
        ),
        Show({
          when: isOpen,
          children: () =>
            h.div(
              {
                id: MENU_ID,
                role: "menu",
                class: `account-menu-popover ${styles.menu}`,
                "aria-label": t("nav.accountMenu"),
              },
              Show({
                when: props.user,
                children: (user) =>
                  h.div(
                    { class: `account-menu-user truncate ${styles.accountHead} ${ui.truncate}` },
                    () => user().username,
                  ),
              }),
              h.a(
                {
                  href: settingsRoute.href(),
                  role: "menuitem",
                  class: styles.item,
                  onClick: close,
                },
                h.span({ class: styles.itemIcon }, SvgIcon(settingsIcon)),
                h.span(t("nav.settings")),
              ),
              h.button(
                {
                  type: "button",
                  role: "menuitem",
                  class: styles.item,
                  "aria-label": () => {
                    const remote = activeRemoteServer();
                    const label = remote === null ? t("servers.local") : remote.label;
                    return `${t("servers.button")} (${label})`;
                  },
                  onClick: () => {
                    close();
                    requestOpenServerSwitcher();
                  },
                },
                h.span(
                  { class: styles.serverDotWrap, "aria-hidden": "true" },
                  h.span({
                    class: [
                      "server-dot",
                      styles.serverDot,
                      () =>
                        activeRemoteServer() === null
                          ? styles.serverDotLocal
                          : `server-dot--remote ${styles.serverDotRemote}`,
                    ],
                  }),
                ),
                h.span({ class: `truncate ${ui.truncate}` }, () => {
                  const remote = activeRemoteServer();
                  return remote === null ? t("servers.local") : remote.label;
                }),
              ),
              Show({
                when: props.user,
                children: () =>
                  h.button(
                    {
                      type: "button",
                      role: "menuitem",
                      class: `${styles.item} ${styles.itemDanger}`,
                      onClick: () => {
                        close();
                        props.onSignOut();
                      },
                    },
                    h.span(
                      { class: `${styles.itemIcon} ${styles.itemIconDanger}` },
                      SvgIcon(signOutIcon),
                    ),
                    h.span(t("auth.signOut")),
                  ),
                fallback: () =>
                  h.a(
                    {
                      href: loginRoute.href(),
                      role: "menuitem",
                      class: styles.item,
                      onClick: close,
                    },
                    h.span({ class: styles.itemIcon }, SvgIcon(signInIcon)),
                    h.span(t("auth.signIn")),
                  ),
              }),
            ),
        }),
      );
    }),
);
