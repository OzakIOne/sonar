import { Effect } from "effect";
import { Route, Router } from "sigil/router";
import { fromStream } from "sigil/signal";
import {
  albumRoute,
  albumsRoute,
  artistRoute,
  artistsRoute,
  blendRoute,
  blendsRoute,
  discoverRoute,
  historyRoute,
  homeRoute,
  importsRoute,
  libraryRoute,
  loginRoute,
  offlineRoute,
  playlistRoute,
  playlistsRoute,
  pluginRoute,
  pluginsRoute,
  queryRoute,
  queueRoute,
  recapRoute,
  releasesRoute,
  roomInvitationRoute,
  roomRoute,
  roomsRoute,
  rootRoute,
  searchRoute,
  settingsRoute,
  tagsRoute,
  videosRoute,
} from "./app-route.ts";
import { HomePage } from "./effect-pages/home.ts";
import { LibraryPage } from "./effect-pages/library.ts";
import { recapYearOf } from "./lib/recap.ts";
import { session } from "./lib/session.ts";
import { RootLayout } from "./app.ts";

export const appPages = [
  Route.page(rootRoute, () => RootLayout()),
  Route.page(homeRoute, () => HomePage()),
  Route.page(libraryRoute, (match) =>
    Effect.gen(function* () {
      const current = yield* fromStream(session.changes, session.state());
      const search = match.search();
      return LibraryPage({
        q: search.q,
        sort: search.sort,
        tagId: search.tagId,
        session: current,
      });
    }),
  ),
  Route.page(
    videosRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/videos.ts");
      return { default: () => mod.VideosPage() };
    }),
  ),
  Route.page(
    albumsRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/albums.ts");
      return {
        default: (match: Route.MatchHandle<typeof albumsRoute>) =>
          mod.AlbumsPage({ search: match.search }),
      };
    }),
  ),
  Route.page(
    albumRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/album-detail.ts");
      return {
        default: (match: Route.MatchHandle<typeof albumRoute>) => mod.AlbumDetailPage(match.params),
      };
    }),
  ),
  Route.page(
    artistsRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/artists.ts");
      return {
        default: (match: Route.MatchHandle<typeof artistsRoute>) =>
          mod.ArtistsPage({ search: match.search }),
      };
    }),
  ),
  Route.page(
    artistRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/artist-detail.ts");
      return {
        default: (match: Route.MatchHandle<typeof artistRoute>) =>
          mod.ArtistDetailPage(match.params),
      };
    }),
  ),
  Route.page(
    tagsRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/tags.ts");
      return {
        default: (match: Route.MatchHandle<typeof tagsRoute>) => mod.TagsPage(match.search()),
      };
    }),
  ),
  Route.page(
    playlistsRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/playlists.ts");
      return { default: () => mod.PlaylistsPage() };
    }),
  ),
  Route.page(
    playlistRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/playlist-detail.ts");
      return {
        default: (match: Route.MatchHandle<typeof playlistRoute>) =>
          mod.PlaylistDetailPage(match.params),
      };
    }),
  ),
  Route.page(
    searchRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/search-page.ts");
      return {
        default: (match: Route.MatchHandle<typeof searchRoute>) => mod.SearchPage(match.search()),
      };
    }),
  ),
  Route.page(
    discoverRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/discover.ts");
      return {
        default: () =>
          Effect.gen(function* () {
            const current = yield* fromStream(session.changes, session.state());
            return () => {
              const state = current();
              const user = state.user;
              return mod.DiscoverPage({
                scope: user === null ? null : { userId: user.id, version: state.version },
              });
            };
          }),
      };
    }),
  ),
  Route.page(
    releasesRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/releases.ts");
      return { default: () => mod.ReleasesPage() };
    }),
  ),
  Route.page(
    queryRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/query.ts");
      return {
        default: (match: Route.MatchHandle<typeof queryRoute>) => mod.QueryPage(match.search()),
      };
    }),
  ),
  Route.page(
    queueRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/queue.ts");
      return { default: () => mod.QueuePage() };
    }),
  ),
  Route.page(
    historyRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/history.ts");
      return { default: () => mod.HistoryPage() };
    }),
  ),
  Route.page(
    roomsRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/rooms.ts");
      return {
        default: () =>
          Effect.gen(function* () {
            const current = yield* fromStream(session.changes, session.state());
            return () => mod.RoomsPage({ viewerId: current().user?.id ?? null });
          }),
      };
    }),
  ),
  Route.page(
    roomRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/room-detail.ts");
      return {
        default: (match: Route.MatchHandle<typeof roomRoute>) =>
          Effect.gen(function* () {
            const current = yield* fromStream(session.changes, session.state());
            return () =>
              mod.RoomPage({
                roomId: match.params.roomId,
                viewerId: current().user?.id ?? null,
              });
          }),
      };
    }),
  ),
  Route.page(
    roomInvitationRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/room-invitation.ts");
      return {
        default: (match: Route.MatchHandle<typeof roomInvitationRoute>) =>
          Effect.gen(function* () {
            const current = yield* fromStream(session.changes, session.state());
            return () =>
              mod.RoomInvitationPage({
                invitationId: match.params.invitationId,
                viewerId: current().user?.id ?? null,
              });
          }),
      };
    }),
  ),
  Route.page(
    blendsRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/blends.ts");
      return {
        default: () =>
          Effect.gen(function* () {
            const current = yield* fromStream(session.changes, session.state());
            return () => mod.BlendsPage({ viewerId: current().user?.id ?? null });
          }),
      };
    }),
  ),
  Route.page(
    blendRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/blend-detail.ts");
      return {
        default: (match: Route.MatchHandle<typeof blendRoute>) =>
          Effect.gen(function* () {
            const current = yield* fromStream(session.changes, session.state());
            return () =>
              mod.BlendPage({
                blendId: match.params.blendId,
                viewerId: current().user?.id ?? null,
              });
          }),
      };
    }),
  ),
  Route.page(
    recapRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/recap.ts");
      return {
        default: (match: Route.MatchHandle<typeof recapRoute>) => {
          const now = new Date();
          const year = recapYearOf({ requested: match.search().year, now });
          return mod.RecapPage({ year, currentYear: now.getFullYear() });
        },
      };
    }),
  ),
  Route.page(
    offlineRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/offline.ts");
      return { default: () => mod.OfflinePage() };
    }),
  ),
  Route.page(
    importsRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/imports.ts");
      return { default: () => mod.ImportsPage() };
    }),
  ),
  Route.page(
    pluginsRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/plugins.ts");
      return { default: () => mod.PluginsPage() };
    }),
  ),
  Route.page(
    pluginRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/plugin-detail.ts");
      return {
        default: (match: Route.MatchHandle<typeof pluginRoute>) =>
          mod.PluginDetailPage(match.params),
      };
    }),
  ),
  Route.page(
    settingsRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/settings-page.ts");
      return { default: () => mod.SettingsPage() };
    }),
  ),
  Route.page(
    loginRoute,
    Route.lazy(async () => {
      const mod = await import("./effect-pages/login.ts");
      return { default: () => mod.LoginPage() };
    }),
  ),
];

export const makeAppRouterLayer = () =>
  Router.layer({
    root: rootRoute,
    pages: appPages,
  });
