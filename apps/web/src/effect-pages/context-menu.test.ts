// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Outlet, Route, Router, RouterView } from "sigil/router";
import { role, Scene, text } from "sigil/test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { albumRoute, artistRoute, homeRoute, rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { closeContextMenu, openContextMenu } from "../lib/context-menu.ts";
import * as player from "../lib/player.ts";
import { toastsLayer } from "../lib/toast.ts";
import { ContextMenu } from "./context-menu.ts";
import { ToastRegion } from "./toast-region.ts";

const sampleTrack = {
  id: "tr1",
  title: "Nuit Blanche",
  albumId: "al1",
  albumTitle: "Nocturne",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  durationMs: 180_000,
};

const routerLayer = Router.layer({
  root: rootRoute,
  pages: [
    Route.page(rootRoute, () => h.div(Outlet(), ContextMenu(), ToastRegion())),
    Route.page(homeRoute, () => h.p("Accueil")),
    Route.page(albumRoute, (match) => h.p(() => `Album ${match.params.albumId}`)),
    Route.page(artistRoute, (match) => h.p(() => `Artiste ${match.params.artistId}`)),
  ],
});

afterEach(() => {
  closeContextMenu();
  vi.restoreAllMocks();
});

describe("ContextMenu", () => {
  test("renders custom track menu and opens TagEditor directly, closing on Escape", async () => {
    vi.spyOn(api.tags, "forTrack").mockResolvedValue({
      items: [],
      total: 0,
      limit: 200,
      offset: 0,
    });
    vi.spyOn(api.tags, "list").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
    openContextMenu({
      x: 120,
      y: 200,
      target: { kind: "track", track: sampleTrack, artistId: "ar1" },
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* Scene.make(RouterView(), {
            url: "/",
            layers: [toastsLayer, QueryClient.layer, routerLayer],
          });

          yield* scene.expect(role("menu", { name: "Actions rapides" })).toBeVisible;
          yield* scene.click(role("menuitem", { name: "Taguer…" }));
          yield* scene.expect(role("dialog", { name: "Tags de « Nuit Blanche »" })).toBeVisible;

          yield* scene.press("Escape");
          yield* scene.expect(role("dialog", { name: "Tags de « Nuit Blanche »" })).toBeAbsent;
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("the menu takes focus, arrow keys walk its items and Tab closes it", async () => {
    openContextMenu({
      x: 40,
      y: 40,
      target: { kind: "track", track: sampleTrack, artistId: "ar1" },
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* Scene.make(RouterView(), {
            url: "/",
            layers: [toastsLayer, QueryClient.layer, routerLayer],
          });

          yield* scene.expect(role("menu", { name: "Actions rapides" })).toBeVisible;
          yield* scene.expect(text("QB9")).toBeVisible;
          const items = Array.from(document.querySelectorAll("[role='menuitem']"));
          expect(items.length).toBe(8);
          expect(items.every((item) => item.querySelector("svg") !== null)).toBe(true);

          expect(document.activeElement?.textContent).toBe("Lire maintenant");
          yield* scene.press("ArrowUp");
          expect(document.activeElement?.textContent).toBe("Aller à l'artiste");
          yield* scene.press("ArrowDown");
          yield* scene.press("ArrowDown");
          expect(document.activeElement?.textContent).toBe("Lire ensuite");
          yield* scene.press("Tab");
          yield* scene.expect(role("menu", { name: "Actions rapides" })).toBeAbsent;
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("track actions play, queue next, and share with toast feedback", async () => {
    const playSpy = vi.spyOn(player, "playQueue").mockImplementation(() => undefined);
    const nextSpy = vi.spyOn(player, "enqueueNext").mockImplementation(() => undefined);
    const shareSpy = vi.spyOn(api.library.shares, "create").mockResolvedValue({
      id: "sh1",
      token: "tok",
      targetType: "track",
      targetId: "tr1",
      path: "/s/tok",
      createdAt: "",
      expiresAt: null,
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* Scene.make(RouterView(), {
            url: "/",
            layers: [toastsLayer, QueryClient.layer, routerLayer],
          });

          yield* scene.run(
            Effect.sync(() =>
              openContextMenu({
                x: 80,
                y: 90,
                target: { kind: "track", track: sampleTrack, artistId: "ar1" },
              }),
            ),
          );
          yield* scene.click(role("menuitem", { name: "Lire maintenant" }));
          expect(playSpy).toHaveBeenCalledWith({ tracks: [sampleTrack], start: 0 });

          yield* scene.run(
            Effect.sync(() =>
              openContextMenu({
                x: 80,
                y: 90,
                target: { kind: "track", track: sampleTrack, artistId: "ar1" },
              }),
            ),
          );
          yield* scene.click(role("menuitem", { name: "Lire ensuite" }));
          expect(nextSpy).toHaveBeenCalledWith(sampleTrack);
          yield* scene.expect(text("Sera lu ensuite")).toBeVisible;

          yield* scene.run(
            Effect.sync(() =>
              openContextMenu({
                x: 80,
                y: 90,
                target: { kind: "track", track: sampleTrack, artistId: "ar1" },
              }),
            ),
          );
          yield* scene.click(role("menuitem", { name: "Partager le lien public" }));
          expect(shareSpy).toHaveBeenCalledWith({ targetType: "track", targetId: "tr1" });
          yield* scene.expect(text(/\/s\/tok/)).toBeVisible;
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("renders album context menu and plays album", async () => {
    const albumSpy = vi.spyOn(api.library, "album").mockResolvedValue({
      id: "al1",
      title: "Nocturne",
      sortTitle: "Nocturne",
      year: 2024,
      releaseDate: null,
      releaseType: "album",
      mbid: null,
      coverId: null,
      artists: [{ id: "ar1", name: "QB9" }],
      trackCount: 1,
      durationMs: 180_000,
      addedAt: "",
      tracks: [
        {
          ...sampleTrack,
          trackNo: 1,
          discNo: null,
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
          version: null,
          tags: [],
        },
      ],
    });
    const playSpy = vi.spyOn(player, "playQueue").mockImplementation(() => undefined);

    openContextMenu({
      x: 50,
      y: 60,
      target: { kind: "album", albumId: "al1", title: "Nocturne" },
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* Scene.make(RouterView(), {
            url: "/",
            layers: [toastsLayer, QueryClient.layer, routerLayer],
          });

          yield* scene.expect(role("menuitem", { name: "Taguer l'album…" })).toBeVisible;
          yield* scene.click(role("menuitem", { name: "Lire l'album" }));
          expect(albumSpy).toHaveBeenCalledWith("al1");
          expect(playSpy).toHaveBeenCalled();
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });
});
