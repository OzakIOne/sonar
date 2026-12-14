import {
  Command,
  Component,
  Head,
  type Query,
  Router,
  Subscription,
  UiSchema,
  type View,
} from "effect/ui";
import { Html } from "effect/ui/html";
import { Drawer, type Toaster } from "effect/ui/kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { AppRoute } from "./app-route.ts";
import type { ShowToast, Toasts } from "./lib/toast.ts";
import { CommandPalette, requestOpenCommandPalette } from "./effect-pages/command-palette.ts";
import { ContextMenu } from "./effect-pages/context-menu.ts";
import { HomePage } from "./effect-pages/home.ts";
import { LibraryPage } from "./effect-pages/library.ts";
import { LoginPage } from "./effect-pages/login.ts";
import { NavigationGuard } from "./effect-pages/navigation-guard.ts";
import { PlayerBar } from "./effect-pages/player-bar.ts";
import { PlaylistsPage } from "./effect-pages/playlists.ts";
import { PluginSlot } from "./effect-pages/plugin-slots.ts";
import { ServerSwitcher } from "./effect-pages/server-switcher.ts";
import { recapYearOf } from "./lib/recap.ts";
import { ToastRegion } from "./effect-pages/toast-region.ts";
import { inspectorPanel, setInspectorCollapsed } from "./lib/inspector-panel.ts";
import { player } from "./lib/player.ts";
import { session, signOut } from "./lib/session.ts";
import { isApple } from "./lib/shortcuts.ts";

const AlbumsPage = Component.lazy("AlbumsPage", () =>
  import("./effect-pages/albums.ts").then((module) => module.AlbumsPage),
);
const AlbumDetailPage = Component.lazy("AlbumDetailPage", () =>
  import("./effect-pages/album-detail.ts").then((module) => module.AlbumDetailPage),
);
const ArtistsPage = Component.lazy("ArtistsPage", () =>
  import("./effect-pages/artists.ts").then((module) => module.ArtistsPage),
);
const ArtistDetailPage = Component.lazy("ArtistDetailPage", () =>
  import("./effect-pages/artist-detail.ts").then((module) => module.ArtistDetailPage),
);
const PlaylistDetailPage = Component.lazy("PlaylistDetailPage", () =>
  import("./effect-pages/playlist-detail.ts").then((module) => module.PlaylistDetailPage),
);
const TagsPage = Component.lazy("TagsPage", () =>
  import("./effect-pages/tags.ts").then((module) => module.TagsPage),
);

const DiscoverPage = Component.lazy("DiscoverPage", () =>
  import("./effect-pages/discover.ts").then((module) => module.DiscoverPage),
);
const ReleasesPage = Component.lazy("ReleasesPage", () =>
  import("./effect-pages/releases.ts").then((module) => module.ReleasesPage),
);
const HistoryPage = Component.lazy("HistoryPage", () =>
  import("./effect-pages/history.ts").then((module) => module.HistoryPage),
);
const QueuePage = Component.lazy("QueuePage", () =>
  import("./effect-pages/queue.ts").then((module) => module.QueuePage),
);
const RecapPage = Component.lazy("RecapPage", () =>
  import("./effect-pages/recap.ts").then((module) => module.RecapPage),
);
const RuleEditor = Component.lazy("RuleEditor", () =>
  import("./effect-pages/rule-editor.ts").then((module) => module.RuleEditor),
);
const ImportsPage = Component.lazy("ImportsPage", () =>
  import("./effect-pages/imports.ts").then((module) => module.ImportsPage),
);
const OfflinePage = Component.lazy("OfflinePage", () =>
  import("./effect-pages/offline.ts").then((module) => module.OfflinePage),
);
const PluginDetailPage = Component.lazy("PluginDetailPage", () =>
  import("./effect-pages/plugin-detail.ts").then((module) => module.PluginDetailPage),
);
const PluginsPage = Component.lazy("PluginsPage", () =>
  import("./effect-pages/plugins.ts").then((module) => module.PluginsPage),
);
const QueryPage = Component.lazy("QueryPage", () =>
  import("./effect-pages/query.ts").then((module) => module.QueryPage),
);
const RoomsPage = Component.lazy("RoomsPage", () =>
  import("./effect-pages/rooms.ts").then((module) => module.RoomsPage),
);
const RoomPage = Component.lazy("RoomPage", () =>
  import("./effect-pages/room-detail.ts").then((module) => module.RoomPage),
);
const RoomInvitationPage = Component.lazy("RoomInvitationPage", () =>
  import("./effect-pages/room-invitation.ts").then((module) => module.RoomInvitationPage),
);
const BlendsPage = Component.lazy("BlendsPage", () =>
  import("./effect-pages/blends.ts").then((module) => module.BlendsPage),
);
const BlendPage = Component.lazy("BlendPage", () =>
  import("./effect-pages/blend-detail.ts").then((module) => module.BlendPage),
);
const SettingsPage = Component.lazy("SettingsPage", () =>
  import("./effect-pages/settings.ts").then((module) => module.SettingsPage),
);

const t = createTranslator("fr");

type NavItem = { readonly path: string; readonly label: string };

const destinations = {
  home: { path: "/", label: t("nav.home") },
  queue: { path: "/queue", label: t("nav.queue") },
  history: { path: "/history", label: t("nav.history") },
  library: { path: "/library", label: t("nav.library") },
  tracks: { path: "/library", label: t("nav.tracks") },
  albums: { path: "/albums", label: t("nav.albums") },
  artists: { path: "/artists", label: t("nav.artists") },
  playlists: { path: "/playlists", label: t("nav.playlists") },
  tags: { path: "/tags", label: t("nav.tags") },
  queries: { path: "/query", label: t("nav.queries") },
  rooms: { path: "/rooms", label: t("nav.rooms") },
  blends: { path: "/blends", label: t("nav.blends") },
  discover: { path: "/discover", label: t("nav.discover") },
  releases: { path: "/releases", label: t("nav.releases") },
  offline: { path: "/offline", label: t("nav.offline") },
  settings: { path: "/settings", label: t("nav.settings") },
} satisfies Record<string, NavItem>;

const railGroups: ReadonlyArray<{
  readonly id: string;
  readonly label: string | null;
  readonly items: ReadonlyArray<NavItem>;
}> = [
  {
    id: "start",
    label: null,
    items: [destinations.home, destinations.queue, destinations.history],
  },
  {
    id: "library",
    label: t("nav.library"),
    items: [destinations.tracks, destinations.albums, destinations.artists, destinations.playlists],
  },
  { id: "organize", label: t("nav.organize"), items: [destinations.tags, destinations.queries] },
  { id: "social", label: t("nav.social"), items: [destinations.rooms, destinations.blends] },
];

const railFooter: ReadonlyArray<NavItem> = [
  destinations.discover,
  destinations.releases,
  destinations.offline,
  destinations.settings,
];

const moreItems: ReadonlyArray<NavItem> = [
  destinations.queue,
  destinations.history,
  destinations.albums,
  destinations.artists,
  destinations.tags,
  destinations.queries,
  destinations.rooms,
  destinations.blends,
  destinations.discover,
  destinations.releases,
  destinations.offline,
  destinations.settings,
];

const tabItems = [
  { item: destinations.home, icon: ["M3 11.5 12 4l9 7.5", "M5.5 10v10h13V10"] },
  {
    item: destinations.library,
    icon: [
      "M9 18V5l11-2v13",
      "M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
      "M17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    ],
  },
  { item: destinations.playlists, icon: ["M3 6h13", "M3 12h13", "M3 18h8", "M15 15l6 3-6 3z"] },
];

const searchIcon = ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"];
const moreIcon = ["M5 12h.01", "M12 12h.01", "M19 12h.01"];
const chevronIcon = ["m9 6 6 6-6 6"];

const shortcutLabel = isApple ? "⌘K" : "Ctrl K";

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ChangedSession: {
    username: Schema.NullOr(Schema.String),
    userId: Schema.NullOr(Schema.String),
    sessionVersion: Schema.Number,
  },
  ChangedInspector: { collapsed: Schema.Boolean },
  ChangedPlayingTitle: { title: Schema.NullOr(Schema.String) },
  ClickedSearch: {},
  ClickedToggleInspector: {},
  RequestedOpenMore: {},
  RequestedCloseMore: {},
  ClickedSignOut: {},
  SignedOut: {},
  FailedSignOut: {},
});

const SignOut = Command.make("SignOut", {}, () =>
  Effect.tryPromise(signOut).pipe(
    Effect.match({
      onSuccess: () => AppMessage.SignedOut(),
      onFailure: () => AppMessage.FailedSignOut(),
    }),
  ),
);

const OpenPalette = Command.make("OpenPalette", {}, () =>
  Effect.sync(() => {
    requestOpenCommandPalette();
    return Component.noop;
  }),
);

const ToggleInspector = Command.make(
  "ToggleInspector",
  { args: { collapsed: Schema.Boolean } },
  ({ collapsed }) =>
    Effect.sync(() => {
      setInspectorCollapsed(collapsed);
      return Component.noop;
    }),
);

const titleOf = (route: (typeof AppRoute)["Type"]): string =>
  AppRoute.match(route, {
    Home: () => t("nav.home"),
    Library: () => t("nav.library"),
    Albums: () => t("nav.albums"),
    Album: () => t("nav.albums"),
    Artists: () => t("nav.artists"),
    Artist: () => t("nav.artists"),
    Tags: () => t("nav.tags"),
    Playlists: () => t("nav.playlists"),
    Playlist: () => t("nav.playlists"),
    Discover: () => t("nav.discover"),
    Releases: () => t("nav.releases"),
    Query: () => t("nav.query"),
    Queue: () => t("nav.queue"),
    History: () => t("nav.history"),
    Rooms: () => t("nav.rooms"),
    Room: () => t("nav.rooms"),
    RoomInvitation: () => t("invitation.title"),
    Blends: () => t("nav.blends"),
    Blend: () => t("nav.blends"),
    Recap: () => t("recap.entry"),
    Offline: () => t("nav.offline"),
    Imports: () => t("nav.imports"),
    Plugins: () => t("nav.plugins"),
    Plugin: () => t("nav.plugins"),
    Settings: () => t("nav.settings"),
    Login: () => t("auth.signIn"),
    NotFound: () => t("nav.notFound"),
  });

const isActive = (path: string, item: NavItem): boolean =>
  item.path === "/" ? path === "/" : path === item.path || path.startsWith(`${item.path}/`);

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({
    route: AppRoute,
    username: Schema.NullOr(Schema.String),
    userId: Schema.NullOr(Schema.String),
    sessionVersion: Schema.Number,
    signOutFailed: Schema.Boolean,
    inspectorCollapsed: Schema.Boolean,
    moreOpen: Schema.Boolean,
    playingTitle: Schema.NullOr(Schema.String),
  }),
  message: AppMessage,
  restore: false,
}).make({
  init: ({ props }) => ({
    route: props.route,
    username: null,
    userId: null,
    sessionVersion: 0,
    signOutFailed: false,
    inspectorCollapsed: inspectorPanel.collapsed(),
    moreOpen: false,
    playingTitle: null,
  }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route, moreOpen: false }),
    ChangedSession: ($, { username, userId, sessionVersion }) =>
      $.evolve({ username, userId, sessionVersion, signOutFailed: false }),
    ChangedInspector: ($, { collapsed }) => $.evolve({ inspectorCollapsed: collapsed }),
    ChangedPlayingTitle: ($, { title }) => $.evolve({ playingTitle: title }),
    ClickedSearch: ($) => $.evolve({ moreOpen: false }).run(OpenPalette.make()),
    ClickedToggleInspector: ($) =>
      $.run(ToggleInspector.make({ collapsed: !$.model.inspectorCollapsed })),
    RequestedOpenMore: ($) => $.evolve({ moreOpen: true }),
    RequestedCloseMore: ($) => $.evolve({ moreOpen: false }),
    ClickedSignOut: ($) => $.run(SignOut.make()),
    SignedOut: ($) =>
      $.evolve({ moreOpen: false }).run(
        Router.push(AppRoute, AppRoute.Login()).pipe(Command.asNoop),
      ),
    FailedSignOut: ($) => $.evolve({ signOutFailed: true }),
  },
  head: ({ model }) =>
    model.playingTitle !== null
      ? [
          Head.title(`${titleOf(model.route)} · sonar`),
          Head.reduce((below) => ({
            ...below,
            title: t("player.pageTitle", { title: model.playingTitle ?? "" }),
          })),
        ]
      : [Head.title(`${titleOf(model.route)} · sonar`)],
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    Subscription.make(
      "session",
      session.changes.pipe(
        Stream.map(({ user, version }) =>
          AppMessage.ChangedSession({
            username: user?.username ?? null,
            userId: user?.id ?? null,
            sessionVersion: version,
          }),
        ),
      ),
    ),
    Subscription.make(
      "inspector-panel",
      inspectorPanel.changes.pipe(
        Stream.map((collapsed) => AppMessage.ChangedInspector({ collapsed })),
      ),
    ),
    Subscription.make(
      "playing-title",
      player.changes().pipe(
        Stream.map((state) => {
          if (!state.playing) return null;
          const track = state.queue[state.order[state.cursor] ?? -1];
          return track?.title ?? null;
        }),
        Stream.changes,
        Stream.map((title) => AppMessage.ChangedPlayingTitle({ title })),
      ),
    ),
  ],
  view: (h, model) => {
    const { route, username, signOutFailed, inspectorCollapsed, moreOpen } = model;
    if (route._tag === "Login") {
      return h.div
        .class("shell")
        .children(
          h.main
            .class("main")
            .style({ minHeight: "100dvh", display: "grid" })
            .children(LoginPage(h, {})),
          ToastRegion(h, {}),
          NavigationGuard(h, {}),
        );
    }
    const path = AppRoute.printPath(route);
    const inspectorPlaylistId = route._tag === "Playlist" ? route.params.playlistId : null;
    const hasInspector = inspectorPlaylistId !== null;
    const icon = (paths: ReadonlyArray<string>) =>
      h.svg
        .class("icon")
        .attr("aria-hidden", "true")
        .attrs({
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(paths.map((d) => h.path.attr("d", d)));
    const navLink = (item: NavItem) => {
      const active = isActive(path, item);
      return h.a
        .key(item.path)
        .class(active && "active")
        .attr("href", item.path)
        .attr("aria-current", active ? "page" : undefined)
        .children(item.label);
    };
    const signOutFailure =
      signOutFailed && h.p.class("error").attr("role", "alert").children(t("auth.signOutFailed"));
    const signOutButton = (className: string) =>
      h.button
        .attr("type", "button")
        .class(className)
        .disabled(h.isRunning(SignOut))
        .on("click", AppMessage.ClickedSignOut())
        .children(t("auth.signOut"));

    const rail = h.aside
      .class("rail")
      .attr("aria-label", t("nav.sidebar"))
      .children(
        h.a.class("brand").attr("href", "/").children("sonar"),
        h.button
          .attr("type", "button")
          .class("rail-search")
          .attr("aria-keyshortcuts", "Meta+K Control+K")
          .on("click", AppMessage.ClickedSearch())
          .children(
            icon(searchIcon),
            h.span.children(t("nav.searchAction")),
            h.kbd.class("kbd").attr("aria-hidden", "true").children(shortcutLabel),
          ),
        h.nav
          .class("rail-nav")
          .attr("aria-label", t("nav.primary"))
          .children(
            railGroups.map((group) =>
              h.div
                .key(group.id)
                .class("rail-group")
                .attr("role", group.label === null ? undefined : "group")
                .attr("aria-labelledby", group.label === null ? undefined : `rail-${group.id}`)
                .children(
                  group.label !== null &&
                    h.span.class("rail-label").attr("id", `rail-${group.id}`).children(group.label),
                  group.items.map(navLink),
                ),
            ),
            h.div
              .key("footer")
              .class("rail-group rail-group--footer")
              .children(railFooter.map(navLink)),
            PluginSlot(h, { props: { slot: "sidebar.footer" } }),
          ),
        ServerSwitcher(h, { key: "rail-server-switcher" }),
        h.div
          .class("rail-user")
          .children(
            username === null
              ? h.a.class("link").attr("href", "/login").children(t("auth.signIn"))
              : [h.span.class("rail-username truncate").children(username), signOutButton("link")],
            signOutFailure,
          ),
      );

    const mobileHeader = h.header
      .class("mobile-header")
      .children(
        h.a.class("brand").attr("href", "/").children("sonar"),
        h.button
          .attr("type", "button")
          .class("btn btn-ghost btn-icon")
          .attr("aria-label", t("nav.searchAction"))
          .on("click", AppMessage.ClickedSearch())
          .children(icon(searchIcon)),
      );

    const lazyFallback = (result: { readonly _tag: string }) =>
      h.p
        .class("muted")
        .children(result._tag === "Failure" ? t("nav.loadFailed") : t("nav.loading"));
    type PageView = View.Content<
      typeof AppMessage.Type,
      Router.Services | Query.Cache | Toasts | Toaster | ShowToast
    >;
    const page: PageView = AppRoute.match(route, {
      Home: () => HomePage(h, {}),
      Library: (value) =>
        LibraryPage(h, {
          props: {
            ...value.search,
            sessionPending: model.sessionVersion === 0,
            scope:
              model.userId === null
                ? undefined
                : { userId: model.userId, version: model.sessionVersion },
          },
        }),
      Albums: (value) => AlbumsPage(h, { props: value.search, fallback: lazyFallback }),
      Album: ({ params }) =>
        AlbumDetailPage(h, { key: params.albumId, props: params, fallback: lazyFallback }),
      Artists: (value) => ArtistsPage(h, { props: value.search, fallback: lazyFallback }),
      Artist: ({ params }) =>
        ArtistDetailPage(h, { key: params.artistId, props: params, fallback: lazyFallback }),
      Tags: (value) => TagsPage(h, { props: value.search, fallback: lazyFallback }),
      Playlists: () => PlaylistsPage(h, {}),
      Playlist: ({ params }) =>
        PlaylistDetailPage(h, { key: params.playlistId, props: params, fallback: lazyFallback }),
      Discover: () =>
        DiscoverPage(h, {
          props: {
            scope:
              model.userId === null
                ? null
                : { userId: model.userId, version: model.sessionVersion },
          },
          fallback: lazyFallback,
        }),
      Query: (value) =>
        QueryPage(h, {
          key: "query",
          props: value.search,
          fallback: lazyFallback,
        }),
      Releases: () => ReleasesPage(h, { fallback: lazyFallback }),
      Queue: () => QueuePage(h, { fallback: lazyFallback }),
      History: () => HistoryPage(h, { fallback: lazyFallback }),
      Rooms: () => RoomsPage(h, { props: { viewerId: model.userId }, fallback: lazyFallback }),
      Room: ({ params }) =>
        RoomPage(h, {
          key: `${model.userId ?? ""}:${params.roomId}`,
          props: { roomId: params.roomId, viewerId: model.userId },
          fallback: lazyFallback,
        }),
      RoomInvitation: ({ params }) =>
        RoomInvitationPage(h, {
          key: `${model.userId ?? ""}:${params.invitationId}`,
          props: { invitationId: params.invitationId, viewerId: model.userId },
          fallback: lazyFallback,
        }),
      Blends: () => BlendsPage(h, { props: { viewerId: model.userId }, fallback: lazyFallback }),
      Blend: ({ params }) =>
        BlendPage(h, {
          key: `${model.userId ?? ""}:${params.blendId}`,
          props: { blendId: params.blendId, viewerId: model.userId },
          fallback: lazyFallback,
        }),
      Recap: (value) => {
        const now = new Date();
        const year = recapYearOf({ requested: value.search.year, now });
        return RecapPage(h, {
          key: `recap-${year}`,
          props: { year, currentYear: now.getFullYear() },
          fallback: lazyFallback,
        });
      },
      Offline: () => OfflinePage(h, { fallback: lazyFallback }),
      Imports: () => ImportsPage(h, { fallback: lazyFallback }),
      Plugins: () => PluginsPage(h, { fallback: lazyFallback }),
      Plugin: ({ params }) =>
        PluginDetailPage(h, {
          key: params.pluginId,
          props: params,
          fallback: lazyFallback,
        }),
      Settings: () => SettingsPage(h, { fallback: lazyFallback }),
      Login: () => LoginPage(h, {}),
      NotFound: () => h.p.class("muted").children(t("nav.notFound")),
    });

    const inspector =
      inspectorPlaylistId !== null &&
      h.aside
        .class("inspector")
        .attr("aria-label", t("nav.inspector"))
        .children(
          h.div.class("inspector-head").children(
            h.span
              .class("inspector-title")
              .attr("aria-hidden", "true")
              .children(t("nav.inspector")),
            h.button
              .attr("type", "button")
              .class("btn btn-ghost btn-icon btn-sm inspector-toggle")
              .attr("aria-label", t("nav.inspector"))
              .attr("aria-expanded", inspectorCollapsed ? "false" : "true")
              .attr("aria-controls", "inspector-content")
              .on("click", AppMessage.ClickedToggleInspector())
              .children(icon(chevronIcon)),
          ),
          h.div
            .class("inspector-content")
            .attr("id", "inspector-content")
            .attr("hidden", inspectorCollapsed ? "" : undefined)
            .children(
              RuleEditor(h, {
                key: inspectorPlaylistId,
                props: { playlistId: inspectorPlaylistId },
                fallback: lazyFallback,
              }),
            ),
        );

    const moreActive = moreItems.some((item) => isActive(path, item));
    const moreSheet = Drawer(h, {
      props: { open: moreOpen, swipeDirection: "down" },
      onEmit: {
        RequestedOpen: () => AppMessage.RequestedOpenMore(),
        RequestedClose: () => AppMessage.RequestedCloseMore(),
        Settled: () => undefined,
        Snapped: () => undefined,
      },
      view: (sheet) =>
        h.div
          .class("tab-more")
          .children(
            sheet
              .trigger(h.button.attr("type", "button").class("tab", moreActive && "active"))
              .children(icon(moreIcon), h.span.children(t("nav.more"))),
            sheet
              .portal(h.div.class("portal-dialog"))
              ?.children(
                sheet.backdrop(h.div.class("sheet-backdrop")),
                sheet
                  .viewport(h.div.class("sheet-viewport"))
                  .children(
                    sheet
                      .popup(h.div.class("sheet"))
                      .children(
                        h.div.class("player-sheet-grabber").attr("aria-hidden", "true"),
                        h.div
                          .class("sheet-head")
                          .children(
                            sheet.title(h.h2.class("sheet-title")).children(t("nav.more")),
                            sheet
                              .close(h.button.attr("type", "button").class("btn btn-ghost btn-sm"))
                              .children(t("nav.close")),
                          ),
                        h.nav
                          .class("sheet-nav")
                          .attr("aria-label", t("nav.more"))
                          .children(moreItems.map(navLink)),
                        username !== null &&
                          h.div
                            .class("sheet-user")
                            .children(
                              h.span.class("rail-username truncate").children(username),
                              signOutButton("btn btn-danger"),
                            ),
                        signOutFailure,
                      ),
                  ),
              ),
          ),
    });

    const tabs = h.nav
      .class("tabs")
      .attr("aria-label", t("nav.tabs"))
      .children(
        tabItems.map(({ item, icon: paths }) => {
          const active = isActive(path, item);
          return h.a
            .key(item.path)
            .class("tab", active && "active")
            .attr("href", item.path)
            .attr("aria-current", active ? "page" : undefined)
            .children(icon(paths), h.span.children(item.label));
        }),
        h.button
          .attr("type", "button")
          .class("tab")
          .on("click", AppMessage.ClickedSearch())
          .children(icon(searchIcon), h.span.children(t("nav.search"))),
        moreSheet,
      );

    return h.div.class("shell").children(
      CommandPalette(h, {}),
      h.div
        .class("console")
        .attr("data-inspector", hasInspector ? (inspectorCollapsed ? "closed" : "open") : "none")
        .children(
          mobileHeader,
          rail,
          h.main.class("main").children(page),
          inspector,
          h.div
            .class("dock")
            .children(
              PlayerBar(h, { props: model.userId === null ? {} : { userId: model.userId } }),
              tabs,
            ),
        ),
      ToastRegion(h, {}),
      ContextMenu(h, {}),
      NavigationGuard(h, {}),
    );
  },
});
