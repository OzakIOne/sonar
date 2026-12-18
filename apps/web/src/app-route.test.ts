import { Effect, Layer, Option } from "effect";
import { Reactivity } from "effect/reactivity";
import { History, Route, Router } from "sigil/router";
import { describe, expect, it } from "vitest";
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
  settingsRoute,
  tagsRoute,
  videosRoute,
} from "./app-route.ts";

const makeRouterLayer = () =>
  Router.layer({
    root: rootRoute,
    pages: [
      Route.page(rootRoute, () => null),
      Route.page(homeRoute, () => null),
      Route.page(libraryRoute, () => null),
      Route.page(videosRoute, () => null),
      Route.page(albumsRoute, () => null),
      Route.page(albumRoute, () => null),
      Route.page(artistsRoute, () => null),
      Route.page(artistRoute, () => null),
      Route.page(tagsRoute, () => null),
      Route.page(playlistsRoute, () => null),
      Route.page(playlistRoute, () => null),
      Route.page(discoverRoute, () => null),
      Route.page(releasesRoute, () => null),
      Route.page(queryRoute, () => null),
      Route.page(queueRoute, () => null),
      Route.page(historyRoute, () => null),
      Route.page(roomsRoute, () => null),
      Route.page(roomInvitationRoute, () => null),
      Route.page(roomRoute, () => null),
      Route.page(blendsRoute, () => null),
      Route.page(blendRoute, () => null),
      Route.page(recapRoute, () => null),
      Route.page(offlineRoute, () => null),
      Route.page(importsRoute, () => null),
      Route.page(pluginsRoute, () => null),
      Route.page(pluginRoute, () => null),
      Route.page(settingsRoute, () => null),
      Route.page(loginRoute, () => null),
    ],
  }).pipe(Layer.provide(History.layerMemory("/")), Layer.provide(Reactivity.layer));

const routes = [
  ["/", homeRoute],
  ["/library", libraryRoute],
  ["/videos", videosRoute],
  ["/albums", albumsRoute],
  ["/albums/album-1", albumRoute],
  ["/artists", artistsRoute],
  ["/artists/artist-1", artistRoute],
  ["/tags", tagsRoute],
  ["/playlists", playlistsRoute],
  ["/playlists/playlist-1", playlistRoute],
  ["/discover", discoverRoute],
  ["/releases", releasesRoute],
  ["/query", queryRoute],
  ["/queue", queueRoute],
  ["/history", historyRoute],
  ["/rooms", roomsRoute],
  ["/rooms/invitations/inv-1", roomInvitationRoute],
  ["/rooms/room-1", roomRoute],
  ["/blends", blendsRoute],
  ["/blends/blend-1", blendRoute],
  ["/recap", recapRoute],
  ["/offline", offlineRoute],
  ["/imports", importsRoute],
  ["/plugins", pluginsRoute],
  ["/plugins/listening-stats", pluginRoute],
  ["/settings", settingsRoute],
  ["/login", loginRoute],
] as const;

describe("Sonar navigation (sigil/router)", () => {
  it.each(routes)("matches %s", async (url, expectedRoute) => {
    const parsed = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* Router;
        return router.parse(url);
      }).pipe(Effect.provide(makeRouterLayer())),
    );
    const match = Option.getOrThrow(parsed);
    expect(match.route).toBe(expectedRoute);
  });

  it("preserves a deep link to a filtered library", async () => {
    const parsed = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* Router;
        return router.parse("/library?q=%C3%A9t%C3%A9&sort=title&tagId=nuit");
      }).pipe(Effect.provide(makeRouterLayer())),
    );
    const match = Option.getOrThrow(parsed);
    expect(match.route).toBe(libraryRoute);
    expect(match.search).toEqual({ q: "été", sort: "title", tagId: "nuit" });
  });

  it("round-trips a recap year as a plain number", async () => {
    const href = recapRoute.href({ search: { year: 2024 } });
    expect(href).toBe("/recap?year=2024");
    const parsed = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* Router;
        return [router.parse(href), router.parse("/recap?year=2024.5")] as const;
      }).pipe(Effect.provide(makeRouterLayer())),
    );
    expect(Option.getOrThrow(parsed[0]).search).toEqual({ year: 2024 });
    expect(Option.getOrThrow(parsed[1]).search).toEqual({});
  });

  it("returns None for unknown paths", async () => {
    const parsed = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* Router;
        return router.parse("/missing");
      }).pipe(Effect.provide(makeRouterLayer())),
    );
    expect(Option.isNone(parsed)).toBe(true);
  });
});
