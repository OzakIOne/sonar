import { Component, Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import { ShowToast } from "../lib/toast.ts";
import {
  CreateFolder,
  CreatePlaylist,
  DeleteFolder,
  MoveFolder,
  PlaylistsMessage,
  PlaylistsPage,
  RenameFolder,
} from "./playlists.ts";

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

const folder = (id: string, name: string, position: number, playlistCount = 0) => ({
  id,
  ownerId: "o1",
  name,
  position,
  playlistCount,
  createdAt: "",
  updatedAt: "",
});

const initialModel = {
  name: "",
  creating: false,
  failed: false,
  folderName: "",
  collapsedFolderIds: [],
  renamingFolderId: null,
  folderRenameDraft: "",
  deletingFolderId: null,
  folderBusy: false,
  folderAnnouncement: "",
};

test("playlists refuses blank names, trims on create, and navigates to the new playlist", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistsPage, {});
        s.loaded("playlists", [{ items: [], total: 0 }]);
        s.loaded("folders", noFolders);
        s.send(PlaylistsMessage.UpdatedName({ name: "   " }));
        s.send(PlaylistsMessage.SubmittedCreate());
        expect(s.pending).toHaveLength(0);
        s.send(PlaylistsMessage.UpdatedName({ name: "  E2E Auto  " }));
        s.send(PlaylistsMessage.SubmittedCreate()).expectExact(CreatePlaylist);
        expect(s.pending[0]?.command.args).toEqual({ name: "E2E Auto" });
        s.resolve(
          CreatePlaylist,
          PlaylistsMessage.SucceededCreatePlaylist({ playlistId: "pl-42" }),
        );
        s.expectExact(Router.Push);
        expect(s.pending[0]?.command.args).toMatchObject({
          route: AppRoute.Playlist({ params: { playlistId: "pl-42" } }),
        });
        s.resolve(Router.Push, "navigated");
        expect(s.model).toEqual(initialModel);
      }),
    ),
  );
});

test("playlists marks failure on create error and clears it on next input", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistsPage, {});
        s.loaded("playlists", [{ items: [], total: 0 }]);
        s.loaded("folders", noFolders);
        s.send(PlaylistsMessage.UpdatedName({ name: "Manual" }));
        s.send(PlaylistsMessage.SubmittedCreate()).expectExact(CreatePlaylist);
        s.resolve(CreatePlaylist, PlaylistsMessage.FailedCreatePlaylist());
        expect(s.model).toMatchObject({ name: "Manual", creating: false, failed: true });
        s.send(PlaylistsMessage.UpdatedName({ name: "Manual 2" }));
        expect(s.model.failed).toBe(false);
      }),
    ),
  );
});

test("scene: renders empty state CTA and playlist cards with formatted metadata", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const empty = yield* HtmlScene.make(PlaylistsPage, {});
        empty
          .loaded("playlists", [{ items: [], total: 0 }])
          .loaded("folders", noFolders)
          .expect(Locator.text("Aucune playlist pour l'instant"))
          .toHaveText("Aucune playlist pour l'instant");

        const filled = yield* HtmlScene.make(PlaylistsPage, {});
        filled
          .loaded("playlists", [{ items: [playlist], total: 1 }])
          .loaded("folders", noFolders)
          .expect(HtmlLocator.role("link", { name: /Soirée/ }))
          .toHaveAttribute("href", "/playlists/p1")
          .expect(Locator.text("12 pistes · 36 min · automatique"))
          .toHaveText("12 pistes · 36 min · automatique");
      }),
    ),
  );
});

test("folders: create, rename, move between neighbours and delete after confirmation", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistsPage, {});
        s.loaded("playlists", [{ items: [], total: 0 }]);
        s.loaded("folders", {
          items: [folder("f1", "Soirées", 0), folder("f2", "Sport", 1), folder("f3", "Route", 2)],
          total: 3,
          limit: 200,
          offset: 0,
        });
        s.send(PlaylistsMessage.UpdatedFolderName({ name: "   " }));
        s.send(PlaylistsMessage.SubmittedCreateFolder());
        expect(s.pending).toHaveLength(0);
        s.send(PlaylistsMessage.UpdatedFolderName({ name: " Travail " }));
        s.send(PlaylistsMessage.SubmittedCreateFolder()).expectExact(CreateFolder);
        expect(s.pending[0]?.command.args).toEqual({ name: "Travail" });
        s.resolve(
          CreateFolder,
          PlaylistsMessage.CompletedFolderAction({ outcome: "created", announcement: "ok" }),
        );
        s.expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);
        expect(s.model).toMatchObject({ folderName: "", folderBusy: false });

        s.send(PlaylistsMessage.StartedRenameFolder({ folderId: "f2" }));
        expect(s.model).toMatchObject({ renamingFolderId: "f2", folderRenameDraft: "Sport" });
        s.send(PlaylistsMessage.UpdatedFolderRename({ name: "Course" }));
        s.send(PlaylistsMessage.SubmittedRenameFolder()).expectExact(RenameFolder);
        expect(s.pending[0]?.command.args).toEqual({ folderId: "f2", name: "Course" });
        s.resolve(
          RenameFolder,
          PlaylistsMessage.CompletedFolderAction({ outcome: "renamed", announcement: "ok" }),
        );
        s.expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);
        expect(s.model.renamingFolderId).toBeNull();

        s.send(PlaylistsMessage.RequestedMoveFolder({ folderId: "f1", direction: "up" }));
        expect(s.pending).toHaveLength(0);
        s.send(
          PlaylistsMessage.RequestedMoveFolder({ folderId: "f3", direction: "up" }),
        ).expectExact(MoveFolder);
        expect(s.pending[0]?.command.args).toMatchObject({ folderId: "f3", position: 0.5 });
        s.resolve(
          MoveFolder,
          PlaylistsMessage.CompletedFolderAction({ outcome: "moved", announcement: "Route 2" }),
        );
        expect(s.model.folderAnnouncement).toBe("Route 2");

        s.send(PlaylistsMessage.RequestedDeleteFolder({ folderId: "f1" }));
        expect(s.pending).toHaveLength(0);
        expect(s.model.deletingFolderId).toBe("f1");
        s.send(PlaylistsMessage.ConfirmedDeleteFolder()).expectExact(DeleteFolder);
        expect(s.pending[0]?.command.args).toEqual({ folderId: "f1" });
        s.resolve(
          DeleteFolder,
          PlaylistsMessage.CompletedFolderAction({ outcome: "deleted", announcement: "ok" }),
        );
        s.expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);
        expect(s.model.deletingFolderId).toBeNull();
      }),
    ),
  );
});

test("scene: folders group their playlists, collapse with aria-expanded and keep a root group", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(PlaylistsPage, {});
        scene
          .loaded("playlists", [
            {
              items: [
                { ...playlist, id: "p1", name: "Soirée", folderId: "f1" },
                { ...playlist, id: "p2", name: "Libre", folderId: null },
              ],
              total: 2,
            },
          ])
          .loaded("folders", {
            items: [folder("f1", "Fêtes", 0, 1)],
            total: 1,
            limit: 200,
            offset: 0,
          })
          .expect(HtmlLocator.role("button", { name: /^Fêtes/ }))
          .toHaveAttribute("aria-expanded", "true")
          .expect(Locator.text("Sans dossier"))
          .toHaveText("Sans dossier")
          .expect(HtmlLocator.role("link", { name: /Libre/ }))
          .toHaveAttribute("href", "/playlists/p2");
        scene
          .click(HtmlLocator.role("button", { name: /^Fêtes/ }))
          .expect(HtmlLocator.role("button", { name: /^Fêtes/ }))
          .toHaveAttribute("aria-expanded", "false");
      }),
    ),
  );
});
