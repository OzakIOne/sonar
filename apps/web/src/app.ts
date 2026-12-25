import { Dialog } from "@sigil/kit";
import { Effect, FiberSet, Stream } from "effect";
import { h } from "sigil/dom";
import { component, Show } from "sigil/render";
import { Link, Outlet, Router } from "sigil/router";
import { computed, fromStream } from "sigil/signal";
import {
  albumsRoute,
  artistsRoute,
  blendsRoute,
  discoverRoute,
  historyRoute,
  homeRoute,
  libraryRoute,
  loginRoute,
  offlineRoute,
  playlistsRoute,
  queryRoute,
  queueRoute,
  releasesRoute,
  roomsRoute,
  settingsRoute,
  tagsRoute,
  videosRoute,
} from "./app-route.ts";
import { css } from "./design.ts";
import { CommandPalette, requestOpenCommandPalette } from "./effect-pages/command-palette.ts";
import { ContextMenu } from "./effect-pages/context-menu.ts";
import { GlobalSearch } from "./effect-pages/global-search.ts";
import { useTitle } from "./effect-pages/head.ts";
import { NavigationGuard } from "./effect-pages/navigation-guard.ts";
import { SvgIcon, ui } from "./effect-pages/page-kit.ts";
import { PlayerBar } from "./effect-pages/player-bar.ts";
import { PluginSlot } from "./effect-pages/plugin-slots.ts";
import { RuleEditor } from "./effect-pages/rule-editor.ts";
import { ServerSwitcher } from "./effect-pages/server-switcher.ts";
import { ToastRegion } from "./effect-pages/toast-region.ts";
import { inspectorPanel, setInspectorCollapsed } from "./lib/inspector-panel.ts";
import { player } from "./lib/player.ts";
import { session, signOut } from "./lib/session.ts";
import { isApple } from "./lib/shortcuts.ts";
import { t } from "./lib/locale.ts";

const styles = {
  shell: css.class({
    minHeight: "100dvh",
    backgroundColor: "surface0",
    color: "fg",
  }),
  console: css.class({
    display: "grid",
    gridTemplateColumns: "196px minmax(0, 1fr) auto",
    gridTemplateRows: "auto minmax(0, 1fr) auto",
    height: "100dvh",
    overflow: "hidden",
    mobile: {
      gridTemplateColumns: "minmax(0, 1fr)",
    },
  }),
  rail: css.class({
    gridColumn: "1",
    gridRow: "1 / span 2",
    display: "flex",
    flexDirection: "column",
    gap: "3",
    padding: "4",
    minHeight: "0",
    backgroundColor: "surface1",
    borderRightWidth: "1px",
    borderRightStyle: "solid",
    borderRightColor: "borderSubtle",
    overflowY: "auto",
    mobile: { display: "none" },
  }),
  brand: css.class({
    fontSize: "lg",
    fontWeight: "bold",
    letterSpacing: "-0.025em",
    color: "fg",
  }),
  railSearch: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    width: "full",
    minHeight: "controlSm",
    paddingInline: "2.5",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface2",
    color: "fgMuted",
    fontSize: "xs",
    cursor: "pointer",
    _hover: { backgroundColor: "surface3", color: "fg" },
  }),
  kbd: css.class({
    marginLeft: "auto",
    fontFamily: "mono",
    fontSize: "2xs",
    color: "fgSubtle",
  }),
  railNav: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "4",
    flex: "1",
  }),
  railGroup: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
  railGroupFooter: css.class({
    marginTop: "auto",
    paddingTop: "3",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
  railLabel: css.class({
    paddingInline: "2",
    paddingBottom: "1",
    fontSize: "2xs",
    fontWeight: "semibold",
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    color: "fgSubtle",
  }),
  navLink: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    paddingInline: "2",
    paddingBlock: "1.5",
    borderRadius: "sm",
    fontSize: "sm",
    color: "fgMuted",
    coarse: { minHeight: "controlLg" },
    _hover: { backgroundColor: "surface2", color: "fg" },
    "&[data-status=active]": {
      backgroundColor: "accentSoft",
      color: "accent",
      fontWeight: "medium",
    },
  }),
  railUser: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    paddingTop: "3",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
    fontSize: "xs",
  }),
  topbar: css.class({
    gridColumn: "2 / -1",
    gridRow: "1",
    display: "flex",
    alignItems: "center",
    gap: "4",
    height: "calc(52px + var(--safe-top))",
    paddingTop: "var(--safe-top)",
    paddingInline: "6",
    backgroundColor: "surface1",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
    mobile: {
      gridColumn: "1 / -1",
      gap: "3",
      paddingLeft: "calc(16px + var(--safe-left))",
      paddingRight: "calc(16px + var(--safe-right))",
    },
  }),
  topbarBrand: css.class({
    display: "none",
    mobile: { display: "inline-flex" },
  }),
  main: css.class({
    gridColumn: "2",
    gridRow: "2",
    padding: "6",
    overflowY: "auto",
    overscrollBehaviorY: "contain",
    minWidth: "0",
    minHeight: "0",
    mobile: { gridColumn: "1", gridRow: "2", padding: "4" },
  }),
  loginMain: css.class({
    minHeight: "100dvh",
    display: "grid",
    placeItems: "center",
    padding: "4",
  }),
  inspector: css.class({
    gridColumn: "3",
    gridRow: "2",
    width: "inspector",
    minHeight: "0",
    backgroundColor: "surface1",
    borderLeftWidth: "1px",
    borderLeftStyle: "solid",
    borderLeftColor: "borderSubtle",
    display: "flex",
    flexDirection: "column",
    overflowY: "auto",
    tablet: { display: "none" },
  }),
  inspectorHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "3",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  inspectorTitle: css.class({
    fontSize: "xs",
    fontWeight: "semibold",
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    color: "fgMuted",
  }),
  inspectorContent: css.class({
    padding: "3",
    flex: "1",
  }),
  dock: css.class({
    gridColumn: "1 / -1",
    gridRow: "3",
    minWidth: "0",
    position: "sticky",
    bottom: "0",
    zIndex: 20,
    mobile: { zIndex: 30 },
  }),
  tabs: css.class({
    display: "none",
    alignItems: "center",
    justifyContent: "space-around",
    height: "calc(56px + var(--safe-bottom))",
    paddingBottom: "var(--safe-bottom)",
    paddingLeft: "var(--safe-left)",
    paddingRight: "var(--safe-right)",
    backgroundColor: "surface1",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
    mobile: { display: "flex" },
  }),
  tab: css.class({
    display: "flex",
    flex: "1",
    alignSelf: "stretch",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.5",
    backgroundColor: "transparent",
    borderWidth: "0",
    color: "fgMuted",
    fontSize: "2xs",
    cursor: "pointer",
    "&[data-status=active]": { color: "accent" },
  }),
  sheetHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: "3",
  }),
  sheetNav: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
  }),
};

const searchIcon = ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"];
const moreIcon = ["M5 12h.01", "M12 12h.01", "M19 12h.01"];
const chevronIcon = ["m9 6 6 6-6 6"];
const homeIcon = ["M3 11.5 12 4l9 7.5", "M5.5 10v10h13V10"];
const libraryIcon = [
  "M9 18V5l11-2v13",
  "M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
];
const playlistsIcon = ["M3 6h13", "M3 12h13", "M3 18h8", "M15 15l6 3-6 3z"];

const shortcutLabel = isApple ? "⌘K" : "Ctrl K";

export const RootLayout = component(() =>
  Effect.gen(function* () {
    const router = yield* Router;
    const run = yield* FiberSet.makeRuntime();
    const moreDialog = yield* Dialog.use({ modal: true });

    const sessionState = yield* fromStream(session.changes, session.state());
    const inspectorCollapsed = yield* fromStream(
      inspectorPanel.changes,
      inspectorPanel.collapsed(),
    );
    const playingTitle = yield* fromStream(
      player.changes().pipe(
        Stream.map((state) => {
          if (!state.playing) return null;
          const track = state.queue[state.order[state.cursor] ?? -1];
          return track?.title ?? null;
        }),
        Stream.changes,
      ),
      null,
    );

    const isLogin = computed(() => router.location().pathname === "/login");
    const playlistId = computed(() => {
      const path = router.location().pathname;
      const match = /^\/playlists\/([^/]+)$/u.exec(path);
      return match?.[1] ?? null;
    });

    useTitle(() => {
      const playing = playingTitle();
      if (playing !== null) return t("player.pageTitle", { title: playing });
      if (router.notFound()) return `${t("nav.notFound")} · sonar`;
      const metas = router.meta();
      return metas.at(-1)?.title ?? "sonar";
    });

    const handleSignOut = (): void => {
      void run(
        Effect.tryPromise(signOut).pipe(Effect.andThen(router.navigate(loginRoute)), Effect.ignore),
      );
    };

    const railNav = h.aside(
      { class: `rail ${styles.rail}`, "aria-label": t("nav.sidebar") },
      Link({ to: homeRoute, class: `brand ${styles.brand}`, children: "sonar" }),
      h.button(
        {
          type: "button",
          class: `rail-search ${styles.railSearch}`,
          "aria-keyshortcuts": "Meta+K Control+K",
          onClick: () => requestOpenCommandPalette(),
        },
        SvgIcon(searchIcon),
        h.span(t("nav.searchAction")),
        h.kbd({ class: `kbd ${styles.kbd}`, "aria-hidden": "true" }, shortcutLabel),
      ),
      h.nav(
        { class: `rail-nav ${styles.railNav}`, "aria-label": t("nav.primary") },
        h.div(
          { class: `rail-group ${styles.railGroup}` },
          Link({ to: homeRoute, exact: true, class: styles.navLink, children: t("nav.home") }),
          Link({ to: queueRoute, class: styles.navLink, children: t("nav.queue") }),
          Link({ to: historyRoute, class: styles.navLink, children: t("nav.history") }),
        ),
        h.div(
          {
            class: `rail-group ${styles.railGroup}`,
            role: "group",
            "aria-labelledby": "rail-library",
          },
          h.span({ class: `rail-label ${styles.railLabel}`, id: "rail-library" }, t("nav.library")),
          Link({ to: libraryRoute, class: styles.navLink, children: t("nav.tracks") }),
          Link({ to: albumsRoute, class: styles.navLink, children: t("nav.albums") }),
          Link({ to: artistsRoute, class: styles.navLink, children: t("nav.artists") }),
          Link({ to: playlistsRoute, class: styles.navLink, children: t("nav.playlists") }),
          Link({ to: videosRoute, class: styles.navLink, children: t("nav.videos") }),
        ),
        h.div(
          {
            class: `rail-group ${styles.railGroup}`,
            role: "group",
            "aria-labelledby": "rail-organize",
          },
          h.span(
            { class: `rail-label ${styles.railLabel}`, id: "rail-organize" },
            t("nav.organize"),
          ),
          Link({ to: tagsRoute, class: styles.navLink, children: t("nav.tags") }),
          Link({ to: queryRoute, class: styles.navLink, children: t("nav.queries") }),
        ),
        h.div(
          {
            class: `rail-group ${styles.railGroup}`,
            role: "group",
            "aria-labelledby": "rail-social",
          },
          h.span({ class: `rail-label ${styles.railLabel}`, id: "rail-social" }, t("nav.social")),
          Link({ to: roomsRoute, class: styles.navLink, children: t("nav.rooms") }),
          Link({ to: blendsRoute, class: styles.navLink, children: t("nav.blends") }),
        ),
        h.div(
          { class: `rail-group rail-group--footer ${styles.railGroup} ${styles.railGroupFooter}` },
          Link({ to: discoverRoute, class: styles.navLink, children: t("nav.discover") }),
          Link({ to: releasesRoute, class: styles.navLink, children: t("nav.releases") }),
          Link({ to: offlineRoute, class: styles.navLink, children: t("nav.offline") }),
          Link({ to: settingsRoute, class: styles.navLink, children: t("nav.settings") }),
        ),
        PluginSlot({ slot: "sidebar.footer" }),
      ),
      ServerSwitcher(),
      h.div(
        { class: `rail-user ${styles.railUser}` },
        Show({
          when: () => sessionState().user,
          children: (user) =>
            h.div(
              { class: ui.stack },
              h.span({ class: `rail-username truncate ${ui.truncate}` }, () => user().username),
              h.button(
                { type: "button", class: `link ${ui.link}`, onClick: handleSignOut },
                t("auth.signOut"),
              ),
            ),
          fallback: () =>
            Link({ to: loginRoute, class: `link ${ui.link}`, children: t("auth.signIn") }),
        }),
      ),
    );

    const topbar = h.header(
      { class: `topbar ${styles.topbar}` },
      Link({
        to: homeRoute,
        class: `brand topbar-brand ${styles.brand} ${styles.topbarBrand}`,
        children: "sonar",
      }),
      GlobalSearch(),
    );

    const tabs = h.nav(
      { class: `tabs ${styles.tabs}`, "aria-label": t("nav.tabs") },
      Link({
        to: homeRoute,
        exact: true,
        class: `tab ${styles.tab}`,
        children: [SvgIcon(homeIcon), h.span(t("nav.home"))],
      }),
      Link({
        to: libraryRoute,
        class: `tab ${styles.tab}`,
        children: [SvgIcon(libraryIcon), h.span(t("nav.library"))],
      }),
      Link({
        to: playlistsRoute,
        class: `tab ${styles.tab}`,
        children: [SvgIcon(playlistsIcon), h.span(t("nav.playlists"))],
      }),
      h.button(
        {
          type: "button",
          class: `tab ${styles.tab}`,
          onClick: () => requestOpenCommandPalette(),
        },
        SvgIcon(searchIcon),
        h.span(t("nav.search")),
      ),
      h.button(
        { type: "button", class: `tab ${styles.tab}`, bind: moreDialog.trigger },
        SvgIcon(moreIcon),
        h.span(t("nav.more")),
      ),
      h.div({ class: ui.dialogBackdrop, bind: moreDialog.backdrop }),
      h.div(
        { class: ui.dialogContent, bind: moreDialog.content },
        h.div(
          { class: styles.sheetHead },
          h.h2({ bind: moreDialog.title }, t("nav.more")),
          h.button(
            {
              type: "button",
              class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
              bind: moreDialog.closeTrigger,
            },
            t("nav.close"),
          ),
        ),
        h.nav(
          { class: `sheet-nav ${styles.sheetNav}`, "aria-label": t("nav.more") },
          Link({ to: queueRoute, class: styles.navLink, children: t("nav.queue") }),
          Link({ to: historyRoute, class: styles.navLink, children: t("nav.history") }),
          Link({ to: albumsRoute, class: styles.navLink, children: t("nav.albums") }),
          Link({ to: artistsRoute, class: styles.navLink, children: t("nav.artists") }),
          Link({ to: videosRoute, class: styles.navLink, children: t("nav.videos") }),
          Link({ to: tagsRoute, class: styles.navLink, children: t("nav.tags") }),
          Link({ to: queryRoute, class: styles.navLink, children: t("nav.queries") }),
          Link({ to: roomsRoute, class: styles.navLink, children: t("nav.rooms") }),
          Link({ to: blendsRoute, class: styles.navLink, children: t("nav.blends") }),
          Link({ to: discoverRoute, class: styles.navLink, children: t("nav.discover") }),
          Link({ to: releasesRoute, class: styles.navLink, children: t("nav.releases") }),
          Link({ to: offlineRoute, class: styles.navLink, children: t("nav.offline") }),
          Link({ to: settingsRoute, class: styles.navLink, children: t("nav.settings") }),
        ),
      ),
    );

    return h.div(
      { class: `shell ${styles.shell}` },
      Show({
        when: isLogin,
        children: () =>
          h.div(
            h.main({ class: `main ${styles.loginMain}` }, Outlet()),
            ToastRegion(),
            NavigationGuard(),
          ),
        fallback: () =>
          h.div(
            CommandPalette(),
            h.div(
              {
                class: `console ${styles.console}`,
                "data-inspector": () =>
                  playlistId() === null ? "none" : inspectorCollapsed() ? "closed" : "open",
              },
              railNav,
              topbar,
              h.main({ class: `main ${styles.main}` }, Outlet()),
              Show({
                when: playlistId,
                children: (id) =>
                  h.aside(
                    { class: `inspector ${styles.inspector}`, "aria-label": t("nav.inspector") },
                    h.div(
                      { class: `inspector-head ${styles.inspectorHead}` },
                      h.span(
                        {
                          class: `inspector-title ${styles.inspectorTitle}`,
                          "aria-hidden": "true",
                        },
                        t("nav.inspector"),
                      ),
                      h.button(
                        {
                          type: "button",
                          class: `btn btn-ghost btn-icon btn-sm inspector-toggle ${ui.btnGhost} ${ui.btnIcon}`,
                          "aria-label": t("nav.inspector"),
                          "aria-expanded": () => (inspectorCollapsed() ? "false" : "true"),
                          "aria-controls": "inspector-content",
                          onClick: () => setInspectorCollapsed(!inspectorCollapsed()),
                        },
                        SvgIcon(chevronIcon),
                      ),
                    ),
                    h.div(
                      {
                        class: `inspector-content ${styles.inspectorContent}`,
                        id: "inspector-content",
                        hidden: inspectorCollapsed,
                      },
                      RuleEditor({ playlistId: id() }),
                    ),
                  ),
              }),
              h.div(
                { class: `dock ${styles.dock}` },
                PlayerBar({ userIdAccessor: () => sessionState().user?.id }),
                tabs,
              ),
            ),
            ToastRegion(),
            ContextMenu(),
            NavigationGuard(),
          ),
      }),
    );
  }),
);
