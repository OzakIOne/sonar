// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Outlet, Route, Router, RouterView } from "sigil/router";
import { label, role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { homeRoute, playlistRoute, rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { PlaylistPicker } from "./playlist-picker.ts";
import type { Playlist, Track } from "./schemas.ts";
import { ToastRegion } from "./toast-region.ts";

const manualPlaylist: typeof Playlist.Type = {
  id: "pl-manual",
  ownerId: "u1",
  name: "Trajet",
  description: null,
  mode: "manual",
  rule: null,
  frozen: false,
  coverId: null,
  itemCount: 0,
  durationMs: 0,
  createdAt: "",
  updatedAt: "",
  sortHint: "manual",
};

const pickedTrack: typeof Track.Type = {
  id: "tr1",
  title: "Pluie",
  albumId: "a1",
  albumTitle: "Album",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  trackNo: 1,
  discNo: null,
  durationMs: 180_000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/x",
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: [],
  version: null,
};

const autoPlaylist: typeof Playlist.Type = {
  ...manualPlaylist,
  id: "pl-auto",
  name: "Soirée",
  mode: "auto",
  rule: "genre:chill",
};

afterEach(() => {
  vi.restoreAllMocks();
});

const makeRouterLayer = (picker: ReturnType<typeof PlaylistPicker>) =>
  Router.layer({
    root: rootRoute,
    pages: [
      Route.page(rootRoute, () => h.div(Outlet(), ToastRegion())),
      Route.page(homeRoute, () => picker),
      Route.page(playlistRoute, (match) => h.p(() => `Playlist ${match.params.playlistId}`)),
    ],
  });

test("playlist picker adds manually to a manual playlist and pins into a rule playlist", async () => {
  vi.spyOn(api.playlists, "list").mockResolvedValue({
    items: [manualPlaylist, autoPlaylist],
    total: 2,
    limit: 50,
    offset: 0,
  });
  const addSpy = vi.spyOn(api.playlists, "addItem").mockResolvedValue({
    trackId: "tr1",
    position: 0,
    origin: "manual",
    addedAt: "",
    addedBy: null,
    track: pickedTrack,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        let closed = 0;
        const scene = yield* Scene.make(RouterView(), {
          url: "/",
          layers: [
            toastsLayer,
            QueryClient.layer,
            makeRouterLayer(
              PlaylistPicker({
                trackId: "tr1",
                title: "Pluie",
                open: true,
                onClose: () => {
                  closed += 1;
                },
              }),
            ),
          ],
        });

        yield* scene.click(role("button", { name: "Trajet" }));
        expect(addSpy).toHaveBeenCalledWith("pl-manual", { trackId: "tr1", origin: "manual" });
        yield* scene.expect(text("Ajouté à « Trajet »")).toBeVisible;
        expect(closed).toBe(1);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );

  addSpy.mockClear();
  addSpy.mockRejectedValueOnce(new Error("boom"));

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(RouterView(), {
          url: "/",
          layers: [
            toastsLayer,
            QueryClient.layer,
            makeRouterLayer(PlaylistPicker({ trackId: "tr1", title: "Pluie", open: true })),
          ],
        });

        yield* scene.click(role("button", { name: "Soirée" }));
        expect(addSpy).toHaveBeenCalledWith("pl-auto", { trackId: "tr1", origin: "pin" });
        yield* scene.expect(text("Impossible d'ajouter à « Soirée »")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("playlist picker creates a playlist with the track and opens it", async () => {
  vi.spyOn(api.playlists, "list").mockResolvedValue({
    items: [],
    total: 0,
    limit: 50,
    offset: 0,
  });
  const createSpy = vi.spyOn(api.playlists, "create").mockResolvedValue({
    ...manualPlaylist,
    id: "pl-new",
    name: "Route de nuit",
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(RouterView(), {
          url: "/",
          layers: [
            toastsLayer,
            QueryClient.layer,
            makeRouterLayer(PlaylistPicker({ trackId: "tr1", title: "Pluie", open: true })),
          ],
        });

        yield* scene.type(label("Nouvelle playlist"), "  Route de nuit ");
        yield* scene.click(role("button", { name: "Nouvelle playlist" }));

        expect(createSpy).toHaveBeenCalledWith({
          name: "Route de nuit",
          mode: "manual",
          items: [{ trackId: "tr1", origin: "manual" }],
        });
        yield* scene.expectUrl("/playlists/pl-new");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("playlist picker closes without side effect and ignores picks without a track", async () => {
  vi.spyOn(api.playlists, "list").mockResolvedValue({
    items: [manualPlaylist],
    total: 1,
    limit: 50,
    offset: 0,
  });
  const addSpy = vi.spyOn(api.playlists, "addItem");

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        let closed = 0;
        const scene = yield* Scene.make(RouterView(), {
          url: "/",
          layers: [
            toastsLayer,
            QueryClient.layer,
            makeRouterLayer(
              PlaylistPicker({
                trackId: "",
                title: "",
                open: true,
                onClose: () => {
                  closed += 1;
                },
              }),
            ),
          ],
        });

        yield* scene.click(role("button", { name: "Trajet" }));
        expect(closed).toBe(1);
        expect(addSpy).not.toHaveBeenCalled();
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
