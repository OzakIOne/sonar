// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Route, Router, RouterView } from "sigil/router";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { playlistRoute, playlistsRoute, rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { focusPlaylist, inspector } from "../lib/inspector.ts";
import { toastsLayer } from "../lib/toast.ts";
import { PlaylistDetailPage } from "./playlist-detail.ts";
import { ToastRegion } from "./toast-region.ts";

afterEach(() => {
  vi.restoreAllMocks();
  focusPlaylist(null);
});

const run = <E>(effect: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestClock.layer())));

const autoPlaylist = {
  id: "p1",
  ownerId: "o1",
  name: "Soirée",
  description: null,
  mode: "auto" as const,
  rule: "sort:title",
  frozen: false,
  coverId: null,
  itemCount: 2,
  durationMs: 365_000,
  createdAt: "",
  updatedAt: "",
  sortHint: "manual",
  folderId: null,
};

const manualPlaylist = {
  ...autoPlaylist,
  id: "p2",
  name: "Favoris",
  mode: "manual" as const,
  rule: null,
};

const makeTrack = (id: string, title: string, durationMs = 185_000) => ({
  id,
  title,
  albumId: "a1",
  albumTitle: "Album Test",
  coverId: null,
  artists: [{ id: "ar1", name: "Artiste" }],
  trackNo: 1,
  discNo: null,
  durationMs,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: `/${id}.flac`,
  format: "flac" as const,
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1024,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: [],
});

const makeItem = (
  trackId: string,
  origin: "manual" | "pin" | "exclusion" = "manual",
  durationMs = 185_000,
) => ({
  trackId,
  position: 1,
  origin,
  addedAt: "",
  addedBy: null,
  track: makeTrack(trackId, trackId, durationMs),
});

const harness = (playlistId: string) => h.div(PlaylistDetailPage({ playlistId }), ToastRegion());

const detailRouterLayer = Router.layer({
  root: rootRoute,
  pages: [
    Route.page(playlistRoute, (match) => harness(match.params.playlistId)),
    Route.page(playlistsRoute, () => h.div("Playlists Index")),
  ],
});

test("freeze requires confirmation before calling api.playlists.freeze and shows a toast", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "get").mockResolvedValue(autoPlaylist);
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        items: [makeItem("t1")],
        total: 1,
        limit: 200,
        offset: 0,
      });
      const freezeSpy = vi
        .spyOn(api.playlists, "freeze")
        .mockResolvedValue({ ...autoPlaylist, frozen: true, mode: "manual", rule: null });

      const scene = yield* Scene.make(harness("p1"), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.click(role("button", { name: "Plus d'actions" }));
      yield* scene.click(role("menuitem", { name: "Geler le contenu…" }));
      expect(freezeSpy).not.toHaveBeenCalled();

      yield* scene.click(role("button", { name: "Annuler" }));
      expect(freezeSpy).not.toHaveBeenCalled();

      yield* scene.click(role("button", { name: "Plus d'actions" }));
      yield* scene.click(role("menuitem", { name: "Geler le contenu…" }));
      yield* scene.click(role("button", { name: "Geler" }));
      expect(freezeSpy).toHaveBeenCalledWith("p1");
      yield* scene.expect(text("Playlist gelée")).toBeVisible;
    }),
  ));

test("delete requires confirmation, shows toast, and navigates back to /playlists", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "get").mockResolvedValue(autoPlaylist);
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        items: [],
        total: 0,
        limit: 200,
        offset: 0,
      });
      const removeSpy = vi.spyOn(api.playlists, "remove").mockResolvedValue(undefined);

      const scene = yield* Scene.make(RouterView(), {
        url: "/playlists/p1",
        layers: [QueryClient.layer, toastsLayer, detailRouterLayer],
      });

      yield* scene.click(role("button", { name: "Plus d'actions" }));
      yield* scene.click(role("menuitem", { name: "Supprimer la playlist…" }));
      expect(removeSpy).not.toHaveBeenCalled();

      yield* scene.click(role("button", { name: "Supprimer" }));
      expect(removeSpy).toHaveBeenCalledWith("p1");
      yield* scene.expectUrl("/playlists");
    }),
  ));

test("inline rename updates playlist name via api.playlists.update and emits toast", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "get").mockResolvedValue(autoPlaylist);
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        items: [],
        total: 0,
        limit: 200,
        offset: 0,
      });
      const updateSpy = vi
        .spyOn(api.playlists, "update")
        .mockResolvedValue({ ...autoPlaylist, name: "Nuit calme" });

      const scene = yield* Scene.make(harness("p1"), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.click(role("button", { name: "Plus d'actions" }));
      yield* scene.click(role("menuitem", { name: "Renommer" }));

      const input = role("textbox", { name: "Renommer" });
      const initialElement = scene.root.querySelector("#playlist-rename-input");
      expect(initialElement).not.toBeNull();
      if (initialElement instanceof HTMLElement) initialElement.focus();

      yield* scene.type(input, "   ");
      expect(scene.root.querySelector("#playlist-rename-input")).toBe(initialElement);
      expect(document.activeElement).toBe(initialElement);
      yield* scene.expect(role("button", { name: "Enregistrer" })).toBeDisabled;

      yield* scene.type(input, "  Nuit calme  ");
      expect(scene.root.querySelector("#playlist-rename-input")).toBe(initialElement);
      expect(document.activeElement).toBe(initialElement);
      yield* scene.click(role("button", { name: "Enregistrer" }));
      expect(updateSpy).toHaveBeenCalledWith("p1", { name: "Nuit calme" });
      yield* scene.expect(text("Playlist renommée")).toBeVisible;
    }),
  ));

test("SonarApiError codes surface localized toasts and unmount clears inspector focus", async () => {
  vi.spyOn(api.playlists, "get").mockResolvedValue(autoPlaylist);
  vi.spyOn(api.playlists, "items").mockResolvedValue({
    items: [makeItem("t1")],
    total: 1,
    limit: 200,
    offset: 0,
  });
  vi.spyOn(api.playlists, "addItem").mockRejectedValueOnce(
    new SonarApiError({
      status: 409,
      code: "conflicting_item",
      detail: "already pinned",
      problem: { code: "conflicting_item" },
    }),
  );
  vi.spyOn(api.playlists, "freeze").mockRejectedValueOnce(
    new SonarApiError({
      status: 400,
      code: "invalid_playlist_mode",
      detail: "manual playlist cannot freeze",
      problem: { code: "invalid_playlist_mode" },
    }),
  );

  await run(
    Effect.gen(function* () {
      const scene = yield* Scene.make(harness("p1"), {
        layers: [QueryClient.layer, toastsLayer],
      });
      expect(inspector.playlist()?.id).toBe("p1");

      yield* scene.click(role("button", { name: "Épingler t1" }));
      yield* scene.expect(text("Ce morceau est déjà épinglé ou exclu.")).toBeVisible;

      yield* scene.click(role("button", { name: "Plus d'actions" }));
      yield* scene.click(role("menuitem", { name: "Geler le contenu…" }));
      yield* scene.click(role("button", { name: "Geler" }));
      yield* scene.expect(text("Cette action n'est pas possible sur une playlist manuelle."))
        .toBeVisible;
    }),
  );

  expect(inspector.playlist()).toBeNull();
});

test("404 clears inspector focus and shows friendly French message", () =>
  run(
    Effect.gen(function* () {
      focusPlaylist(autoPlaylist);
      vi.spyOn(api.playlists, "get").mockRejectedValue(
        new SonarApiError({
          status: 404,
          code: "not_found",
          detail: "playlist missing",
          problem: {},
        }),
      );
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        items: [],
        total: 0,
        limit: 200,
        offset: 0,
      });

      const scene = yield* Scene.make(PlaylistDetailPage({ playlistId: "missing" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      expect(inspector.playlist()).toBeNull();
      yield* scene.expect(text("Cette playlist n'existe pas ou plus.")).toBeVisible;
    }),
  ));

test("freeze confirm dialog uses playlist.itemCount and omits orphan separators", () =>
  run(
    Effect.gen(function* () {
      const itemWithoutArtist = {
        ...makeItem("t1", "manual", 185_000),
        track: {
          ...makeTrack("t1", "Solo Track", 185_000),
          artists: [],
          albumTitle: "Solo Album",
        },
      };
      vi.spyOn(api.playlists, "get").mockResolvedValue({ ...autoPlaylist, itemCount: 350 });
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        items: [itemWithoutArtist],
        total: 1,
        limit: 200,
        offset: 0,
      });

      const scene = yield* Scene.make(PlaylistDetailPage({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(text("Solo Album")).toBeVisible;
      yield* scene.expect(text("Solo Track")).toHaveAttribute("title", "Solo Track");

      yield* scene.click(role("button", { name: "Plus d'actions" }));
      yield* scene.click(role("menuitem", { name: "Geler le contenu…" }));
      yield* scene.expect(
        text(
          "Figer le contenu actuel (350 pistes) ? La règle sera supprimée. Action irréversible.",
        ),
      ).toBeVisible;
    }),
  ));

test("rule rows offer Pin/Exclude while pinned rows offer Unpin and manual empty links to /library", async () => {
  await run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "get").mockResolvedValue(autoPlaylist);
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        total: 2,
        limit: 200,
        offset: 0,
        items: [makeItem("t1", "manual", 185_000), makeItem("t2", "pin", 65_000)],
      });

      const scene = yield* Scene.make(PlaylistDetailPage({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(role("button", { name: "Épingler t1" })).toBeVisible;
      yield* scene.expect(role("button", { name: "Exclure t1" })).toBeVisible;
      yield* scene.expect(role("button", { name: "Désépingler t2" })).toBeVisible;
      yield* scene.expect(text("3:05")).toBeVisible;
    }),
  );

  await run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "get").mockResolvedValue({
        ...manualPlaylist,
        itemCount: 0,
        durationMs: 0,
      });
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        items: [],
        total: 0,
        limit: 200,
        offset: 0,
      });

      const scene = yield* Scene.make(PlaylistDetailPage({ playlistId: "p2" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene
        .expect(role("link", { name: "Aller à la bibliothèque" }))
        .toHaveAttribute("href", "/library");
    }),
  );
});

test("a page-edge move reads the next bound rather than appending to the visible page", () =>
  run(
    Effect.gen(function* () {
      const first = { ...makeItem("A"), position: 0 };
      const moved = makeItem("B");
      const last = { ...makeItem("C"), position: 2 };
      const hidden = { ...makeItem("D"), position: 2.5 };
      const changed = { ...moved, position: 2.25 };
      vi.spyOn(api.playlists, "get").mockResolvedValue(manualPlaylist);
      const itemsSpy = vi
        .spyOn(api.playlists, "items")
        .mockResolvedValueOnce({ items: [first, moved, last], total: 4, limit: 3, offset: 0 })
        .mockRejectedValueOnce(new Error("unavailable"))
        .mockResolvedValueOnce({ items: [last, hidden], total: 4, limit: 2, offset: 2 })
        .mockResolvedValue({ items: [first, last, changed], total: 4, limit: 3, offset: 0 });
      const updateSpy = vi.spyOn(api.playlists, "updateItem").mockResolvedValue(changed);

      const scene = yield* Scene.make(harness("p2"), {
        layers: [QueryClient.layer, toastsLayer],
      });

      const moveDown = role("button", { name: "Descendre B" });
      yield* scene.click(moveDown);
      yield* scene.expect(text("Impossible de lire la position du morceau suivant. Réessaie."))
        .toBeVisible;
      expect(updateSpy).not.toHaveBeenCalled();

      yield* scene.click(moveDown);
      expect(updateSpy).toHaveBeenCalledWith({
        playlistId: "p2",
        trackId: "B",
        body: { position: 2.25 },
      });
      expect(itemsSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
      yield* scene.expect(text("B déplacé en position 3.")).toBeVisible;
    }),
  ));

test("failed playlist items renders load error with retry action", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "get").mockResolvedValue(autoPlaylist);
      vi.spyOn(api.playlists, "items").mockRejectedValue(new Error("offline"));

      const scene = yield* Scene.make(PlaylistDetailPage({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(text("Impossible de charger cette playlist.")).toBeVisible;
      yield* scene.expect(role("button", { name: "Réessayer" })).toBeVisible;
    }),
  ));

test("move to a folder loads the choices and patches folderId", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "get").mockResolvedValue(autoPlaylist);
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        items: [],
        total: 0,
        limit: 200,
        offset: 0,
      });
      vi.spyOn(api.playlistFolders, "list").mockResolvedValue({
        items: [
          {
            id: "f1",
            ownerId: "o1",
            name: "Fêtes",
            position: 0,
            playlistCount: 0,
            createdAt: "",
            updatedAt: "",
          },
        ],
        total: 1,
        limit: 200,
        offset: 0,
      });
      const updateSpy = vi
        .spyOn(api.playlists, "update")
        .mockResolvedValue({ ...autoPlaylist, folderId: "f1" });

      const scene = yield* Scene.make(harness("p1"), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.click(role("button", { name: "Plus d'actions" }));
      yield* scene.click(role("menuitem", { name: "Déplacer vers un dossier" }));
      yield* scene.select(role("combobox", { name: "Dossier de destination" }), "f1");
      yield* scene.click(role("button", { name: "Déplacer" }));
      expect(updateSpy).toHaveBeenCalledWith("p1", { folderId: "f1" });
      yield* scene.expect(text("Playlist déplacée")).toBeVisible;
    }),
  ));
