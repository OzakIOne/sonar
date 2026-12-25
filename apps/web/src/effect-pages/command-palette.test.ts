// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Outlet, Route, Router } from "sigil/router";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { albumRoute, libraryRoute, playlistsRoute, rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { clearQueue, playQueue, player } from "../lib/player.ts";
import { CommandPalette, requestOpenCommandPalette } from "./command-palette.ts";

const makeRouterLayer = () =>
  Router.layer({
    root: rootRoute,
    pages: [
      Route.page(rootRoute, () => Outlet()),
      Route.page(libraryRoute, () => h.div("Library")),
      Route.page(playlistsRoute, () => h.div("Playlists")),
      Route.page(albumRoute, () => h.div("Album")),
    ],
  });

const emptySearch = {
  query: "",
  topResult: null,
  tracks: { items: [], total: 0, limit: 8, offset: 0 },
  albums: { items: [], total: 0, limit: 8, offset: 0 },
  artists: { items: [], total: 0, limit: 8, offset: 0 },
  tags: { items: [], total: 0, limit: 8, offset: 0 },
};

beforeEach(() => {
  clearQueue();
  vi.spyOn(api.library, "search").mockResolvedValue(emptySearch);
});

afterEach(() => {
  clearQueue();
  vi.restoreAllMocks();
});

test("command palette: opens with Ctrl+K and lists Actions before Aller à", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(CommandPalette(), {
        url: "/",
        layers: [QueryClient.layer, makeRouterLayer()],
      });

      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "k",
              ctrlKey: true,
              bubbles: true,
              cancelable: true,
            }),
          );
        }),
      );

      yield* scene.expect(text("Actions")).toBeVisible;
      yield* scene.expect(text("Aller à")).toBeVisible;
      yield* scene.expect(role("option", { name: /Lecture \/ Pause/ })).toBeVisible;
      yield* scene.expect(role("option", { name: /Morceau suivant/ })).toBeVisible;
      yield* scene.expect(role("option", { name: /Lecture aléatoire/ })).toBeVisible;
      yield* scene.expect(role("option", { name: /Nouvelle playlist/ })).toBeVisible;
      yield* scene.expect(role("option", { name: /Bibliothèque/ })).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("command palette: picking a player action toggles playback and closes", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(CommandPalette(), {
        url: "/",
        layers: [QueryClient.layer, makeRouterLayer()],
      });

      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.expect(role("option", { name: /Lecture \/ Pause/ })).toBeVisible;

      yield* scene.click(role("option", { name: /Lecture \/ Pause/ }));
      yield* scene.expect(role("option", { name: /Lecture \/ Pause/ })).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("command palette: picking Bibliothèque navigates to /library and Nouvelle playlist to /playlists", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(CommandPalette(), {
        url: "/",
        layers: [QueryClient.layer, makeRouterLayer()],
      });

      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.type(label("Recherche"), "Bibliothèque");
      yield* scene.click(role("option", { name: /Bibliothèque/ }));
      yield* scene.expectUrl("/library");

      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.type(label("Recherche"), "Nouvelle playlist");
      yield* scene.click(role("option", { name: /Nouvelle playlist/ }));
      yield* scene.expectUrl("/playlists");
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("command palette: fuzzy matches initials, highlights them and shows icons", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(CommandPalette(), {
        url: "/",
        layers: [QueryClient.layer, makeRouterLayer()],
      });

      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.type(label("Recherche"), "nvpl");
      yield* scene.expect(role("option", { name: /Nouvelle playlist/ })).toBeVisible;
      const firstRow = document.querySelector(".palette-row");
      expect(firstRow?.querySelector("svg")).not.toBeNull();
      expect(
        Array.from(firstRow?.querySelectorAll(".palette-match") ?? []).map(
          (mark) => mark.textContent,
        ),
      ).toEqual(["N", "v", "pl"]);
      yield* scene.press("Enter");
      yield* scene.expectUrl("/playlists");
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("command palette: an exact hit hides scattered fuzzy matches", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(CommandPalette(), {
        url: "/",
        layers: [QueryClient.layer, makeRouterLayer()],
      });

      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.type(label("Recherche"), "lcps");
      yield* scene.expect(role("option", { name: /Lecture \/ Pause/ })).toBeVisible;
      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.type(label("Recherche"), "ta");
      yield* scene.expect(role("option", { name: /Tags/ })).toBeVisible;
      yield* scene.expect(role("option", { name: /Lecture \/ Pause/ })).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("command palette: shows empty message when nothing matches", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(CommandPalette(), {
        url: "/",
        layers: [QueryClient.layer, makeRouterLayer()],
      });

      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.type(label("Recherche"), "zzzz-introuvable");
      yield* scene.expect(text("Aucun résultat pour « zzzz-introuvable ».")).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("command palette: navigates to /library on global /", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(CommandPalette(), {
        url: "/",
        layers: [QueryClient.layer, makeRouterLayer()],
      });

      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }),
          );
        }),
      );
      yield* scene.expectUrl("/library");
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("command palette: lists current album action when a track is playing", async () => {
  playQueue({
    tracks: [
      {
        id: "t1",
        title: "Nuit Blanche",
        albumId: "album-42",
        albumTitle: "NB",
        coverId: null,
        artists: [{ id: "ar1", name: "QB9" }],
        durationMs: 180_000,
      },
    ],
    start: 0,
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(CommandPalette(), {
        url: "/",
        layers: [QueryClient.layer, makeRouterLayer()],
      });

      expect(player.current()?.albumId).toBe("album-42");
      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.expect(role("option", { name: /Aller à l'album en cours/ })).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("command palette: a failed search says so and closing returns focus", async () => {
  vi.spyOn(api.library, "search").mockRejectedValue(new Error("offline"));
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(
        h.div(h.button({ type: "button", class: "opener" }, "Ouvrir"), CommandPalette()),
        { url: "/", layers: [QueryClient.layer, makeRouterLayer()] },
      );
      const opener = document.querySelector<HTMLButtonElement>(".opener");
      opener?.focus();

      yield* scene.run(Effect.sync(() => requestOpenCommandPalette()));
      yield* scene.type(label("Recherche"), "zzzz-introuvable");
      yield* scene.expect(text("La recherche a échoué.")).toBeVisible;
      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          );
        }),
      );
      yield* scene.expect(label("Recherche")).toBeAbsent;
      expect(document.activeElement).toBe(opener);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("command palette: Ctrl+K focuses the search input", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(CommandPalette(), {
        url: "/",
        layers: [QueryClient.layer, makeRouterLayer()],
      });

      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "k",
              ctrlKey: true,
              bubbles: true,
              cancelable: true,
            }),
          );
        }),
      );

      yield* scene.expect(label("Recherche")).toBeVisible;
      expect(document.activeElement).toBe(document.querySelector('[role="combobox"]'));
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
