// @vitest-environment happy-dom
import { Effect, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Route, Router, RouterView } from "sigil/router";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { playlistRoute, playlistsRoute, rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { PlaylistsPage } from "./playlists.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const run = <E>(effect: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestClock.layer())));

const playlist = {
  id: "p1",
  ownerId: "o1",
  name: "Soirée",
  description: null,
  mode: "auto" as const,
  rule: "genre:chill",
  frozen: false,
  coverId: null,
  itemCount: 12,
  durationMs: 36 * 60 * 1000,
  createdAt: "",
  updatedAt: "",
  sortHint: "manual",
  folderId: null,
};

const noFolders = { items: [], total: 0, limit: 200, offset: 0 };

const makeFolder = (id: string, name: string, position: number, playlistCount = 0) => ({
  id,
  ownerId: "o1",
  name,
  position,
  playlistCount,
  createdAt: "",
  updatedAt: "",
});

const playlistsRouterLayer = Router.layer({
  root: rootRoute,
  pages: [
    Route.page(playlistsRoute, () => PlaylistsPage()),
    Route.page(playlistRoute, (match) => h.div(`Playlist ${match.params.playlistId}`)),
  ],
});

test("playlists refuses blank names, trims on create, and navigates to the new playlist", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "list").mockResolvedValue({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
      });
      vi.spyOn(api.playlistFolders, "list").mockResolvedValue(noFolders);
      const createSpy = vi.spyOn(api.playlists, "create").mockResolvedValue({
        ...playlist,
        id: "pl-42",
        name: "E2E Auto",
        mode: "manual",
        rule: null,
      });

      const scene = yield* Scene.make(RouterView(), {
        url: "/playlists",
        layers: [QueryClient.layer, toastsLayer, playlistsRouterLayer],
      });

      const input = role("textbox", { name: /Nom de la nouvelle playlist/ });
      const submit = role("button", { name: "Créer" });

      yield* scene.type(input, "   ");
      yield* scene.expect(submit).toBeDisabled;
      expect(createSpy).not.toHaveBeenCalled();

      yield* scene.type(input, "  E2E Auto  ");
      yield* scene.click(submit);
      expect(createSpy).toHaveBeenCalledWith({
        name: "E2E Auto",
        mode: "manual",
        rule: null,
        sortHint: "manual",
      });
      yield* scene.expectUrl("/playlists/pl-42");
    }),
  ));

test("playlists marks failure on create error and clears it on next input", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "list").mockResolvedValue({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
      });
      vi.spyOn(api.playlistFolders, "list").mockResolvedValue(noFolders);
      vi.spyOn(api.playlists, "create").mockRejectedValueOnce(new Error("boom"));

      const scene = yield* Scene.make(PlaylistsPage(), {
        layers: [QueryClient.layer, toastsLayer],
      });

      const input = role("textbox", { name: /Nom de la nouvelle playlist/ });
      yield* scene.type(input, "Manual");
      yield* scene.click(role("button", { name: "Créer" }));
      yield* scene.expect(role("alert")).toBeVisible;

      yield* scene.type(input, "Manual 2");
      yield* scene.expect(role("alert")).toBeAbsent;
    }),
  ));

test("renders empty state CTA and playlist cards with formatted metadata", async () => {
  await run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "list").mockResolvedValue({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
      });
      vi.spyOn(api.playlistFolders, "list").mockResolvedValue(noFolders);
      const empty = yield* Scene.make(PlaylistsPage(), {
        layers: [QueryClient.layer, toastsLayer],
      });
      yield* empty.expect(text("Aucune playlist pour l'instant")).toBeVisible;
    }),
  );

  await run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "list").mockResolvedValue({
        items: [playlist],
        total: 1,
        limit: 50,
        offset: 0,
      });
      vi.spyOn(api.playlistFolders, "list").mockResolvedValue(noFolders);
      const filled = yield* Scene.make(PlaylistsPage(), {
        layers: [QueryClient.layer, toastsLayer],
      });
      yield* filled
        .expect(role("link", { name: /Soirée/ }))
        .toHaveAttribute("href", "/playlists/p1");
      yield* filled.expect(text("12 pistes · 36 min · automatique")).toBeVisible;
    }),
  );
});

test("folders: create, rename, move between neighbours and delete after confirmation", () =>
  run(
    Effect.gen(function* () {
      const folderRows = [
        makeFolder("f1", "Soirées", 0),
        makeFolder("f2", "Sport", 1),
        makeFolder("f3", "Route", 2),
      ];
      vi.spyOn(api.playlists, "list").mockResolvedValue({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
      });
      vi.spyOn(api.playlistFolders, "list").mockImplementation(() =>
        Promise.resolve({
          items: [...folderRows],
          total: folderRows.length,
          limit: 200,
          offset: 0,
        }),
      );
      const createFolderSpy = vi
        .spyOn(api.playlistFolders, "create")
        .mockImplementation(({ name }) => {
          const created = makeFolder("f4", name, 3);
          folderRows.push(created);
          return Promise.resolve(created);
        });
      const updateFolderSpy = vi
        .spyOn(api.playlistFolders, "update")
        .mockImplementation((id, patch) => {
          const idx = folderRows.findIndex((f) => f.id === id);
          if (idx >= 0 && folderRows[idx] !== undefined) {
            folderRows[idx] = { ...folderRows[idx], ...patch };
          }
          return Promise.resolve(folderRows[idx] ?? makeFolder(id, "", 0));
        });
      const removeFolderSpy = vi.spyOn(api.playlistFolders, "remove").mockImplementation((id) => {
        const idx = folderRows.findIndex((f) => f.id === id);
        if (idx >= 0) folderRows.splice(idx, 1);
        return Promise.resolve(undefined);
      });

      const scene = yield* Scene.make(PlaylistsPage(), {
        layers: [QueryClient.layer, toastsLayer],
      });

      const folderInput = role("textbox", { name: "Nom du nouveau dossier" });
      yield* scene.type(folderInput, "   ");
      yield* scene.expect(role("button", { name: "Créer le dossier" })).toBeDisabled;
      yield* scene.type(folderInput, " Travail ");
      yield* scene.click(role("button", { name: "Créer le dossier" }));
      expect(createFolderSpy).toHaveBeenCalledWith({ name: "Travail" });

      yield* scene.click(role("button", { name: "Renommer Sport" }));
      yield* scene.type(role("textbox", { name: "Nouveau nom du dossier" }), "Course");
      yield* scene.click(role("button", { name: "Enregistrer" }));
      expect(updateFolderSpy).toHaveBeenCalledWith("f2", { name: "Course" });

      yield* scene.click(role("button", { name: "Monter Route" }));
      expect(updateFolderSpy).toHaveBeenCalledWith("f3", { position: 0.5 });

      yield* scene.click(role("button", { name: "Supprimer Soirées" }));
      expect(removeFolderSpy).not.toHaveBeenCalled();
      yield* scene.click(role("button", { name: "Supprimer le dossier" }));
      expect(removeFolderSpy).toHaveBeenCalledWith("f1");
    }),
  ));

test("folders group their playlists, collapse with aria-expanded and keep a root group", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "list").mockResolvedValue({
        items: [
          { ...playlist, id: "p1", name: "Soirée", folderId: "f1" },
          { ...playlist, id: "p2", name: "Libre", folderId: null },
        ],
        total: 2,
        limit: 50,
        offset: 0,
      });
      vi.spyOn(api.playlistFolders, "list").mockResolvedValue({
        items: [makeFolder("f1", "Fêtes", 0, 1)],
        total: 1,
        limit: 200,
        offset: 0,
      });

      const scene = yield* Scene.make(PlaylistsPage(), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene
        .expect(role("button", { name: /^Fêtes/ }))
        .toHaveAttribute("aria-expanded", "true");
      yield* scene.expect(text("Sans dossier")).toBeVisible;
      yield* scene.expect(role("link", { name: /Libre/ })).toHaveAttribute("href", "/playlists/p2");

      yield* scene.click(role("button", { name: /^Fêtes/ }));
      yield* scene
        .expect(role("button", { name: /^Fêtes/ }))
        .toHaveAttribute("aria-expanded", "false");
    }),
  ));
