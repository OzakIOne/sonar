import { Command, Component, Router, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { AppRoute } from "./app-route.ts";
import { AlbumDetailPage } from "./effect-pages/album-detail.ts";
import { AlbumsPage } from "./effect-pages/albums.ts";
import { ArtistDetailPage } from "./effect-pages/artist-detail.ts";
import { ArtistsPage } from "./effect-pages/artists.ts";
import { CommandPalette } from "./effect-pages/command-palette.ts";
import { DiscoverPage } from "./effect-pages/discover.ts";
import { HomePage } from "./effect-pages/home.ts";
import { ImportsPage } from "./effect-pages/imports.ts";
import { LibraryPage } from "./effect-pages/library.ts";
import { LoginPage } from "./effect-pages/login.ts";
import { OfflinePage } from "./effect-pages/offline.ts";
import { PlayerBar } from "./effect-pages/player-bar.ts";
import { PlaylistDetailPage } from "./effect-pages/playlist-detail.ts";
import { PlaylistsPage } from "./effect-pages/playlists.ts";
import { PluginDetailPage } from "./effect-pages/plugin-detail.ts";
import { PluginsPage } from "./effect-pages/plugins.ts";
import { QueryPage } from "./effect-pages/query.ts";
import { QueuePage } from "./effect-pages/queue.ts";
import { RuleEditor } from "./effect-pages/rule-editor.ts";
import { SettingsPage } from "./effect-pages/settings.ts";
import { TagsPage } from "./effect-pages/tags.ts";
import { session, signOut } from "./lib/session.ts";

const t = createTranslator("fr");

const navigation = [
  { path: "/", label: t("nav.home"), mobile: true },
  { path: "/library", label: t("nav.library"), mobile: true },
  { path: "/albums", label: t("nav.albums") },
  { path: "/artists", label: t("nav.artists") },
  { path: "/tags", label: t("nav.tags") },
  { path: "/playlists", label: t("nav.playlists"), mobile: true },
  { path: "/discover", label: t("nav.discover"), mobile: true },
  { path: "/query", label: t("nav.query") },
  { path: "/queue", label: t("nav.queue") },
  { path: "/offline", label: t("nav.offline") },
  { path: "/imports", label: t("nav.imports") },
  { path: "/plugins", label: t("nav.plugins") },
  { path: "/settings", label: t("nav.settings"), mobile: true },
];

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ChangedSession: { username: Schema.NullOr(Schema.String) },
  ClickedSignOut: {},
  FailedSignOut: {},
});

const SignOut = Command.make("SignOut", {}, () =>
  Effect.tryPromise(signOut).pipe(
    Effect.tap(() => Effect.sync(() => window.location.replace("/login"))),
    Effect.match({
      onSuccess: () => Component.noop,
      onFailure: () => AppMessage.FailedSignOut(),
    }),
  ),
);

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({
    route: AppRoute,
    username: Schema.NullOr(Schema.String),
    signOutFailed: Schema.Boolean,
  }),
  message: AppMessage,
  restore: false,
}).make({
  init: ({ props }) => ({ route: props.route, username: null, signOutFailed: false }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }),
    ChangedSession: ($, { username }) => $.evolve({ username, signOutFailed: false }),
    ClickedSignOut: ($) => $.run(SignOut.make()),
    FailedSignOut: ($) => $.evolve({ signOutFailed: true }),
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    Subscription.make(
      "session",
      session.changes.pipe(
        Stream.map(({ user }) => AppMessage.ChangedSession({ username: user?.username ?? null })),
      ),
    ),
  ],
  view: (h, { route, username, signOutFailed }) => {
    const path = AppRoute.printPath(route);
    const link = (item: (typeof navigation)[number]) => {
      const active = path === item.path || path.startsWith(`${item.path}/`);
      return h.a
        .key(item.path)
        .class(active && "active")
        .attr("href", item.path)
        .attr("aria-current", active ? "page" : undefined)
        .children(item.label);
    };
    return h.div.children(
      h.div.class("console").children(
        h.aside
          .class("rail")
          .children(
            h.a.class("brand").attr("href", "/").children("sonar"),
            h.nav.class("rail-nav").children(navigation.map(link)),
            h.div
              .class("rail-footer")
              .children(
                username === null
                  ? h.a.attr("href", "/login").children(t("auth.signIn"))
                  : [
                      h.span.class("mono muted").children(username),
                      h.button
                        .attr("type", "button")
                        .class("link")
                        .disabled(h.isRunning(SignOut))
                        .on("click", AppMessage.ClickedSignOut())
                        .children(t("auth.signOut")),
                    ],
                signOutFailed && h.p.attr("role", "alert").children(t("auth.signOutFailed")),
              ),
          ),
        h.main.class("main").children(
          AppRoute.match(route, {
            Home: () => HomePage(h, {}),
            Library: (value) => LibraryPage(h, { key: AppRoute.print(value), props: value.search }),
            Albums: () => AlbumsPage(h, {}),
            Album: ({ params }) => AlbumDetailPage(h, { key: params.albumId, props: params }),
            Artists: () => ArtistsPage(h, {}),
            Artist: ({ params }) => ArtistDetailPage(h, { key: params.artistId, props: params }),
            Tags: () => TagsPage(h, {}),
            Playlists: () => PlaylistsPage(h, {}),
            Playlist: ({ params }) =>
              PlaylistDetailPage(h, { key: params.playlistId, props: params }),
            Discover: () => DiscoverPage(h, {}),
            Query: () => QueryPage(h, {}),
            Queue: () => QueuePage(h, {}),
            Offline: () => OfflinePage(h, {}),
            Imports: () => ImportsPage(h, {}),
            Plugins: () => PluginsPage(h, {}),
            Plugin: ({ params }) => PluginDetailPage(h, { key: params.pluginId, props: params }),
            Settings: () => SettingsPage(h, {}),
            Login: () => LoginPage(h, {}),
            NotFound: () => h.p.class("muted").children(t("nav.notFound")),
          }),
        ),
        h.aside.class("inspector").children(RuleEditor(h, {})),
      ),
      CommandPalette(h, {}),
      PlayerBar(h, {}),
      h.nav.class("tabs").children(navigation.filter((item) => item.mobile).map(link)),
    );
  },
});
