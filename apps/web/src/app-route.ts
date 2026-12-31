import { Schema } from "effect";
import type { View } from "sigil/render";
import { Route } from "sigil/router";
import { EmptyState, LinkButton } from "./effect-pages/page-kit.ts";
import { t } from "./lib/locale.ts";

const OptionalString = Schema.optional(Schema.String);

export const rootRoute = Route.root({
  meta: () => ({ title: `${t("nav.home")} · sonar` }),
  notFoundComponent: (): View =>
    EmptyState({
      title: t("nav.notFound"),
      text: t("nav.notFoundHint"),
      action: LinkButton({ href: homeRoute.href(), label: t("nav.backHome") }),
    }),
});

export const homeRoute = Route.make(rootRoute, {
  path: "/",
  meta: () => ({ title: `${t("nav.home")} · sonar` }),
});

export const libraryRoute = Route.make(rootRoute, {
  path: "library",
  search: {
    q: OptionalString,
    sort: OptionalString,
    tagId: OptionalString,
  },
  meta: () => ({ title: `${t("nav.library")} · sonar` }),
});

export const videosRoute = Route.make(rootRoute, {
  path: "videos",
  meta: () => ({ title: `${t("nav.videos")} · sonar` }),
});

export const albumsRoute = Route.make(rootRoute, {
  path: "albums",
  search: {
    q: OptionalString,
    sort: OptionalString,
    favorite: Schema.optional(Schema.Boolean),
  },
  meta: () => ({ title: `${t("nav.albums")} · sonar` }),
});

export const albumRoute = Route.make(rootRoute, {
  path: "albums/:albumId",
  params: { albumId: Schema.String },
  meta: () => ({ title: `${t("nav.albums")} · sonar` }),
});

export const artistsRoute = Route.make(rootRoute, {
  path: "artists",
  search: {
    q: OptionalString,
    sort: OptionalString,
    favorite: Schema.optional(Schema.Boolean),
  },
  meta: () => ({ title: `${t("nav.artists")} · sonar` }),
});

export const artistRoute = Route.make(rootRoute, {
  path: "artists/:artistId",
  params: { artistId: Schema.String },
  meta: () => ({ title: `${t("nav.artists")} · sonar` }),
});

export const tagsRoute = Route.make(rootRoute, {
  path: "tags",
  search: {
    q: OptionalString,
    view: OptionalString,
    tag: OptionalString,
  },
  meta: () => ({ title: `${t("nav.tags")} · sonar` }),
});

export const playlistsRoute = Route.make(rootRoute, {
  path: "playlists",
  meta: () => ({ title: `${t("nav.playlists")} · sonar` }),
});

export const playlistRoute = Route.make(rootRoute, {
  path: "playlists/:playlistId",
  params: { playlistId: Schema.String },
  meta: () => ({ title: `${t("nav.playlists")} · sonar` }),
});

export const searchRoute = Route.make(rootRoute, {
  path: "search",
  search: {
    q: OptionalString,
  },
  meta: () => ({ title: `${t("search.title")} · sonar` }),
});

export const discoverRoute = Route.make(rootRoute, {
  path: "discover",
  meta: () => ({ title: `${t("nav.discover")} · sonar` }),
});

export const releasesRoute = Route.make(rootRoute, {
  path: "releases",
  meta: () => ({ title: `${t("nav.releases")} · sonar` }),
});

export const queryRoute = Route.make(rootRoute, {
  path: "query",
  search: {
    query: OptionalString,
  },
  meta: () => ({ title: `${t("nav.query")} · sonar` }),
});

export const queueRoute = Route.make(rootRoute, {
  path: "queue",
  meta: () => ({ title: `${t("nav.queue")} · sonar` }),
});

export const historyRoute = Route.make(rootRoute, {
  path: "history",
  meta: () => ({ title: `${t("nav.history")} · sonar` }),
});

export const roomsRoute = Route.make(rootRoute, {
  path: "rooms",
  meta: () => ({ title: `${t("nav.rooms")} · sonar` }),
});

export const roomInvitationRoute = Route.make(rootRoute, {
  path: "rooms/invitations/:invitationId",
  params: { invitationId: Schema.String },
  meta: () => ({ title: `${t("invitation.title")} · sonar` }),
});

export const roomRoute = Route.make(rootRoute, {
  path: "rooms/:roomId",
  params: { roomId: Schema.String },
  meta: () => ({ title: `${t("nav.rooms")} · sonar` }),
});

export const blendsRoute = Route.make(rootRoute, {
  path: "blends",
  meta: () => ({ title: `${t("nav.blends")} · sonar` }),
});

export const blendRoute = Route.make(rootRoute, {
  path: "blends/:blendId",
  params: { blendId: Schema.String },
  meta: () => ({ title: `${t("nav.blends")} · sonar` }),
});

export const recapRoute = Route.make(rootRoute, {
  path: "recap",
  search: {
    year: Schema.optional(Schema.Int),
  },
  meta: () => ({ title: `${t("recap.entry")} · sonar` }),
});

export const offlineRoute = Route.make(rootRoute, {
  path: "offline",
  meta: () => ({ title: `${t("nav.offline")} · sonar` }),
});

export const importsRoute = Route.make(rootRoute, {
  path: "imports",
  meta: () => ({ title: `${t("nav.imports")} · sonar` }),
});

export const pluginsRoute = Route.make(rootRoute, {
  path: "plugins",
  meta: () => ({ title: `${t("nav.plugins")} · sonar` }),
});

export const pluginRoute = Route.make(rootRoute, {
  path: "plugins/:pluginId",
  params: { pluginId: Schema.String },
  meta: () => ({ title: `${t("nav.plugins")} · sonar` }),
});

export const settingsRoute = Route.make(rootRoute, {
  path: "settings",
  meta: () => ({ title: `${t("nav.settings")} · sonar` }),
});

export const loginRoute = Route.make(rootRoute, {
  path: "login",
  meta: () => ({ title: `${t("auth.signIn")} · sonar` }),
});

export const AppRoutes = {
  root: rootRoute,
  home: homeRoute,
  library: libraryRoute,
  videos: videosRoute,
  albums: albumsRoute,
  album: albumRoute,
  artists: artistsRoute,
  artist: artistRoute,
  tags: tagsRoute,
  playlists: playlistsRoute,
  playlist: playlistRoute,
  search: searchRoute,
  discover: discoverRoute,
  releases: releasesRoute,
  query: queryRoute,
  queue: queueRoute,
  history: historyRoute,
  rooms: roomsRoute,
  roomInvitation: roomInvitationRoute,
  room: roomRoute,
  blends: blendsRoute,
  blend: blendRoute,
  recap: recapRoute,
  offline: offlineRoute,
  imports: importsRoute,
  plugins: pluginsRoute,
  plugin: pluginRoute,
  settings: settingsRoute,
  login: loginRoute,
} as const;
