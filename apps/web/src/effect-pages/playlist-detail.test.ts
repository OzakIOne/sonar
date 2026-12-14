import { Component, Query, Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { Menu } from "effect/ui/kit";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Schema } from "effect";
import { expect, test, vi } from "vitest";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { FocusPlaylist, inspector } from "../lib/inspector.ts";
import { ShowToast, toastsLayer } from "../lib/toast.ts";
import {
  ConfirmPlaylistOrder,
  DeletePlaylist,
  FreezePlaylist,
  MarkPlaylistItem,
  PlaylistDetailMessage,
  PlaylistDetailPage,
  PlayPlaylist,
  RemovePlaylistItem,
  LoadFolderChoices,
  MovePlaylistToFolder,
  RenamePlaylist,
  ShowUndoRemoveItem,
} from "./playlist-detail.ts";
import { ApiFailure } from "./queries.ts";
import { ToastRegion } from "./toast-region.ts";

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

test("freeze requires confirmation before calling FreezePlaylist and shows a toast", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", autoPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
        s.loaded("items", { items: [makeItem("t1")], total: 1 });

        s.send(PlaylistDetailMessage.PickedMenu({ value: "freeze" }));
        expect(s.model.confirm).toBe("freeze");
        expect(s.pending).toHaveLength(0);

        s.send(PlaylistDetailMessage.CancelledConfirm());
        expect(s.model.confirm).toBeNull();

        s.send(PlaylistDetailMessage.PickedMenu({ value: "freeze" }));
        s.send(PlaylistDetailMessage.ConfirmedFreeze()).expectExact(FreezePlaylist);
        expect(s.model.busy).toBe(true);
        expect(s.pending[0]?.command.args).toEqual({ playlistId: "p1" });

        s.resolve(FreezePlaylist, PlaylistDetailMessage.SucceededFreeze());
        s.expectExact(ShowToast);
        expect(s.pending[0]?.command.args).toEqual({
          message: "Playlist gelée",
          tone: "success",
        });
        s.resolve(ShowToast, Component.noop);
        expect(s.model).toMatchObject({ busy: false, confirm: null });
      }),
    ),
  );
});

test("delete requires confirmation, shows toast, and navigates back to /playlists", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", autoPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
        s.loaded("items", { items: [], total: 0 });

        s.send(PlaylistDetailMessage.PickedMenu({ value: "delete" }));
        expect(s.model.confirm).toBe("delete");
        s.send(PlaylistDetailMessage.ConfirmedDelete()).expectExact(DeletePlaylist);
        s.resolve(DeletePlaylist, PlaylistDetailMessage.SucceededDelete());
        s.expectExact(ShowToast, Router.Push);
        expect(s.pending[1]?.command.args).toMatchObject({ route: AppRoute.Playlists() });
        s.resolve(ShowToast, Component.noop);
        s.resolve(Router.Push, "navigated");
      }),
    ),
  );
});

test("removing an item surfaces API failure as a danger toast", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p2" });
        s.loaded("playlist", manualPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
        s.loaded("items", { items: [makeItem("t1")], total: 1 });
        s.send(PlaylistDetailMessage.ClickedRemoveItem({ trackId: "t1" })).expectExact(
          RemovePlaylistItem,
        );
        expect(s.pending[0]?.command.args).toEqual({ playlistId: "p2", trackId: "t1" });
        s.resolve(
          RemovePlaylistItem,
          PlaylistDetailMessage.FailedAction({ code: "conflicting_item" }),
        );
        s.expectExact(ShowToast);
        expect(s.pending[0]?.command.args).toEqual({
          message: "Ce morceau est déjà épinglé ou exclu.",
          tone: "danger",
        });
        s.resolve(ShowToast, Component.noop);
      }),
    ),
  );
});

test("play skips excluded rows and dispatches PlayPlaylist with start index", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", autoPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
        s.loaded("items", {
          total: 3,
          items: [makeItem("t1", "manual"), makeItem("t-excl", "exclusion"), makeItem("t2", "pin")],
        });
        s.send(PlaylistDetailMessage.ClickedPlay({ index: 1 })).expectExact(PlayPlaylist);
        expect(s.pending[0]?.command.args).toMatchObject({
          tracks: [{ id: "t1" }, { id: "t2" }],
          start: 1,
          shuffle: false,
        });
        s.resolve(PlayPlaylist, Component.noop);
      }),
    ),
  );
});

test("pin dispatches MarkPlaylistItem once, blocks rapid double-click, and emits feedback toast", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", autoPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
        s.loaded("items", { items: [makeItem("t1")], total: 1 });
        s.send(PlaylistDetailMessage.ClickedPin({ trackId: "t1" })).expectExact(MarkPlaylistItem);
        expect(s.model.pendingTrackId).toBe("t1");
        expect(s.pending[0]?.command.args).toEqual({
          playlistId: "p1",
          trackId: "t1",
          origin: "pin",
        });
        s.send(PlaylistDetailMessage.ClickedPin({ trackId: "t1" }));
        expect(s.pending).toHaveLength(1);
        s.resolve(MarkPlaylistItem, PlaylistDetailMessage.SucceededWriteItems({ action: "pin" }));
        expect(s.model.pendingTrackId).toBeNull();
        s.expectExact(FocusPlaylist, ShowToast);
        expect(s.pending[1]?.command.args).toEqual({
          message: "Morceau épinglé",
          tone: "success",
        });
        s.resolve(FocusPlaylist, Component.noop);
        s.resolve(ShowToast, Component.noop);
      }),
    ),
  );
});

test("exclude and remove emit dedicated feedback toasts", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", autoPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
        s.loaded("items", { items: [makeItem("t1")], total: 1 });

        s.send(PlaylistDetailMessage.ClickedExclude({ trackId: "t1" })).expectExact(
          MarkPlaylistItem,
        );
        s.resolve(
          MarkPlaylistItem,
          PlaylistDetailMessage.SucceededWriteItems({ action: "exclusion" }),
        );
        s.expectExact(FocusPlaylist, ShowToast);
        expect(s.pending[1]?.command.args).toEqual({
          message: "Morceau exclu",
          tone: "neutral",
        });
        s.resolve(FocusPlaylist, Component.noop);
        s.resolve(ShowToast, Component.noop);

        s.send(PlaylistDetailMessage.ClickedRemoveItem({ trackId: "t1" })).expectExact(
          RemovePlaylistItem,
        );
        s.resolve(
          RemovePlaylistItem,
          PlaylistDetailMessage.SucceededWriteItems({ action: "remove" }),
        );
        s.expectExact(FocusPlaylist, ShowUndoRemoveItem);
        expect(s.pending[1]?.command.args).toEqual({
          playlistId: "p1",
          trackId: "t1",
        });
        s.resolve(FocusPlaylist, Component.noop);
        s.resolve(ShowUndoRemoveItem, Component.noop);
      }),
    ),
  );
});

test("inline rename updates playlist name via RenamePlaylist and emits toast", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", autoPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
        s.loaded("items", { items: [], total: 0 });

        s.send(PlaylistDetailMessage.PickedMenu({ value: "rename" }));
        expect(s.model.renaming).toBe(true);
        expect(s.model.renameDraft).toBe("Soirée");

        s.send(PlaylistDetailMessage.UpdatedRenameDraft({ name: "   " }));
        s.send(PlaylistDetailMessage.SubmittedRename());
        expect(s.pending).toHaveLength(0);

        s.send(PlaylistDetailMessage.UpdatedRenameDraft({ name: "  Nuit calme  " }));
        s.send(PlaylistDetailMessage.SubmittedRename()).expectExact(RenamePlaylist);
        expect(s.pending[0]?.command.args).toEqual({ playlistId: "p1", name: "Nuit calme" });

        s.resolve(RenamePlaylist, PlaylistDetailMessage.SucceededRename());
        s.expectExact(ShowToast);
        expect(s.pending[0]?.command.args).toEqual({
          message: "Playlist renommée",
          tone: "success",
        });
        s.resolve(ShowToast, Component.noop);
        expect(s.model).toMatchObject({ busy: false, renaming: false, renameDraft: "" });
      }),
    ),
  );
});

const PlaylistHarness = Html.component({
  name: "PlaylistDetailHarness",
  props: Schema.Struct({ playlistId: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div(
      PlaylistDetailPage(h, { key: h.props.playlistId, props: { playlistId: h.props.playlistId } }),
      ToastRegion(h, {}),
    ),
});

test("command layers surface SonarApiError codes and unmount clears inspector focus", async () => {
  const getSpy = vi.spyOn(api.playlists, "get").mockResolvedValue(autoPlaylist);
  const itemsSpy = vi.spyOn(api.playlists, "items").mockResolvedValue({
    items: [makeItem("t1")],
    total: 1,
    limit: 200,
    offset: 0,
  });
  const addSpy = vi.spyOn(api.playlists, "addItem").mockRejectedValueOnce(
    new SonarApiError({
      status: 409,
      code: "conflicting_item",
      detail: "already pinned",
      problem: { code: "conflicting_item" },
    }),
  );
  const freezeSpy = vi.spyOn(api.playlists, "freeze").mockRejectedValueOnce(
    new SonarApiError({
      status: 400,
      code: "invalid_playlist_mode",
      detail: "manual playlist cannot freeze",
      problem: { code: "invalid_playlist_mode" },
    }),
  );
  const provided = Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: "/playlists/p1" }),
    Query.layer(),
    toastsLayer,
    TestHost.layer(),
  );
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PlaylistHarness, { playlistId: "p1" });
        yield* TestHost.settle;
        expect(inspector.playlist()?.id).toBe("p1");

        yield* play.click(HtmlLocator.role("button", { name: "Épingler t1" }));
        yield* TestHost.settle;
        yield* play.expect(Locator.text("Ce morceau est déjà épinglé ou exclu.")).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "Plus d'actions" }));
        yield* play.click(Locator.text("Geler le contenu…"));
        yield* play.click(HtmlLocator.role("button", { name: "Geler" }));
        yield* TestHost.settle;
        yield* play
          .expect(Locator.text("Cette action n'est pas possible sur une playlist manuelle."))
          .toExist();
      }).pipe(Effect.scoped, Effect.provide(provided)),
    );
    expect(inspector.playlist()).toBeNull();
  } finally {
    getSpy.mockRestore();
    itemsSpy.mockRestore();
    addSpy.mockRestore();
    freezeSpy.mockRestore();
  }
});

test("scene: 404 clears inspector focus and shows friendly French message without raw error codes", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PlaylistDetailPage, { playlistId: "missing" });
        s.loaded("items", { items: [], total: 0 })
          .loadFailed(
            "playlist",
            new ApiFailure({ code: "not_found", detail: "playlist missing", status: 404 }),
          )
          .expectExact(FocusPlaylist);
        expect(s.pending[0]?.command.args).toEqual({ playlist: null });
        s.resolve(FocusPlaylist, Component.noop)
          .expect(Locator.text("Cette playlist n'existe pas ou plus."))
          .toHaveText("Cette playlist n'existe pas ou plus.");
      }),
    ),
  );
});

test("scene: freeze confirm dialog uses playlist.itemCount and omits orphan separators", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const itemWithoutArtist = {
          ...makeItem("t1", "manual", 185_000),
          track: {
            ...makeTrack("t1", "Solo Track", 185_000),
            artists: [],
            albumTitle: "Solo Album",
          },
        };
        const s = yield* HtmlScene.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", { ...autoPlaylist, itemCount: 350 })
          .resolve(FocusPlaylist, Component.noop)
          .loaded("items", { items: [itemWithoutArtist], total: 1 })
          .expect(Locator.text("Solo Album"))
          .toHaveText("Solo Album")
          .expect(Locator.text("Solo Track"))
          .toHaveAttribute("title", "Solo Track");

        s.childEmit(Menu, { _tag: "Picked", value: "freeze" })
          .expect(
            Locator.text(
              "Figer le contenu actuel (350 pistes) ? La règle sera supprimée. Action irréversible.",
            ),
          )
          .toExist();

        s.childEmit(Menu, { _tag: "Picked", value: "rename" })
          .expect(HtmlLocator.role("textbox", { name: "Renommer" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Enregistrer" }))
          .toExist();
      }),
    ),
  );
});

test("scene: rule rows only offer Pin/Exclude while pinned rows offer Unpin and manual empty links to /library", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const autoScene = yield* HtmlScene.make(PlaylistDetailPage, { playlistId: "p1" });
        autoScene
          .loaded("playlist", autoPlaylist)
          .resolve(FocusPlaylist, Component.noop)
          .loaded("items", {
            total: 2,
            items: [makeItem("t1", "manual", 185_000), makeItem("t2", "pin", 65_000)],
          })
          .expect(HtmlLocator.role("button", { name: "Épingler t1" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Exclure t1" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Désépingler t2" }))
          .toExist()
          .expect(Locator.text("3:05"))
          .toHaveText("3:05");

        const manualEmpty = yield* HtmlScene.make(PlaylistDetailPage, { playlistId: "p2" });
        manualEmpty
          .loaded("playlist", { ...manualPlaylist, itemCount: 0, durationMs: 0 })
          .resolve(FocusPlaylist, Component.noop)
          .loaded("items", { items: [], total: 0 })
          .expect(HtmlLocator.role("link", { name: "Aller à la bibliothèque" }))
          .toHaveAttribute("href", "/library");
      }),
    ),
  );
});

test("reorder guards manual mode, row boundaries and a second move before confirmation", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p2" });
        const first = { ...makeItem("A"), position: 0 };
        const second = makeItem("B");
        s.loaded("items", { items: [first, second], total: 2 });
        for (const mode of ["auto", "hybrid"] as const) {
          s.loaded("playlist", { ...autoPlaylist, mode });
          s.resolve(FocusPlaylist, Component.noop);
          s.send(PlaylistDetailMessage.RequestedMoveItem({ trackId: "B", direction: "up" }));
          expect(s.pending).toHaveLength(0);
        }
        s.loaded("playlist", manualPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
        s.send(PlaylistDetailMessage.RequestedMoveItem({ trackId: "A", direction: "up" }));
        expect(s.pending).toHaveLength(0);
        s.send(PlaylistDetailMessage.RequestedMoveItem({ trackId: "B", direction: "up" }));
        s.send(PlaylistDetailMessage.RequestedMoveItem({ trackId: "A", direction: "down" }));
        expect(s.pending).toHaveLength(1);
        s.resolve(ConfirmPlaylistOrder, PlaylistDetailMessage.FailedMoveItem({ reason: "write" }));
        s.send(PlaylistDetailMessage.RequestedMoveItem({ trackId: "B", direction: "up" }));
        expect(s.pending).toHaveLength(1);
        s.resolve(ConfirmPlaylistOrder, PlaylistDetailMessage.FailedMoveItem({ reason: "gap" }));
      }),
    ),
  );
});

test("a page-edge move reads the next bound rather than appending to the visible page", async () => {
  const first = { ...makeItem("A"), position: 0 };
  const moved = makeItem("B");
  const last = { ...makeItem("C"), position: 2 };
  const hidden = { ...makeItem("D"), position: 2.5 };
  const changed = { ...moved, position: 2.25 };
  const getSpy = vi.spyOn(api.playlists, "get").mockResolvedValue(manualPlaylist);
  const itemsSpy = vi
    .spyOn(api.playlists, "items")
    .mockResolvedValueOnce({ items: [first, moved, last], total: 4, limit: 3, offset: 0 })
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValueOnce({ items: [last, hidden], total: 4, limit: 2, offset: 2 })
    .mockResolvedValue({ items: [first, last, changed], total: 4, limit: 3, offset: 0 });
  const updateSpy = vi.spyOn(api.playlists, "updateItem").mockResolvedValue(changed);
  const provided = Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: "/playlists/p2" }),
    Query.layer(),
    toastsLayer,
    TestHost.layer(),
  );
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PlaylistHarness, { playlistId: "p2" });
        yield* TestHost.settle;
        const moveDown = HtmlLocator.role("button", { name: "Descendre B" });
        yield* play.click(moveDown);
        yield* TestHost.settle;
        yield* play
          .expect(Locator.text("Impossible de lire la position du morceau suivant. Réessaie."))
          .toExist();
        expect(updateSpy).not.toHaveBeenCalled();
        yield* play.click(moveDown);
        yield* TestHost.settle;
        expect(itemsSpy.mock.calls).toEqual([
          ["p2", { limit: 200 }],
          ["p2", { offset: 2, limit: 2 }],
          ["p2", { offset: 2, limit: 2 }],
          ["p2", { limit: 200 }],
        ]);
        expect(updateSpy).toHaveBeenCalledExactlyOnceWith({
          playlistId: "p2",
          trackId: "B",
          body: { position: 2.25 },
        });
        yield* play.expect(Locator.text("B déplacé en position 3.")).toExist();
      }).pipe(Effect.scoped, Effect.provide(provided)),
    );
  } finally {
    getSpy.mockRestore();
    itemsSpy.mockRestore();
    updateSpy.mockRestore();
  }
});

test("scene: failed playlist items renders load error with retry action", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", autoPlaylist)
          .resolve(FocusPlaylist, Component.noop)
          .loadFailed(
            "items",
            new ApiFailure({ code: "network_error", detail: "offline", status: 0 }),
          )
          .expect(Locator.text("Impossible de charger cette playlist."))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Réessayer" }))
          .toExist();
      }),
    ),
  );
});

test("move to a folder loads the choices and patches folderId, root included", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", { ...autoPlaylist, folderId: null });
        s.resolve(FocusPlaylist, Component.noop);
        s.loaded("items", { items: [], total: 0 });

        s.send(PlaylistDetailMessage.PickedMenu({ value: "folder" })).expectExact(
          LoadFolderChoices,
        );
        s.resolve(
          LoadFolderChoices,
          PlaylistDetailMessage.LoadedFolderChoices({ folders: [{ id: "f1", name: "Fêtes" }] }),
        );
        expect(s.model).toMatchObject({ movingToFolder: true, folderDraft: "" });

        s.send(PlaylistDetailMessage.SubmittedMoveToFolder());
        expect(s.pending).toHaveLength(0);
        expect(s.model.movingToFolder).toBe(false);

        s.send(PlaylistDetailMessage.PickedMenu({ value: "folder" }));
        s.resolve(LoadFolderChoices, PlaylistDetailMessage.LoadedFolderChoices({ folders: [] }));
        s.send(PlaylistDetailMessage.UpdatedFolderDraft({ folderId: "f1" }));
        s.send(PlaylistDetailMessage.SubmittedMoveToFolder()).expectExact(MovePlaylistToFolder);
        expect(s.pending[0]?.command.args).toEqual({ playlistId: "p1", folderId: "f1" });
        s.resolve(MovePlaylistToFolder, PlaylistDetailMessage.SucceededMoveToFolder());
        s.expectExact(ShowToast);
        expect(s.pending[0]?.command.args).toEqual({
          message: "Playlist déplacée",
          tone: "success",
        });
        s.resolve(ShowToast, Component.noop);
        expect(s.model).toMatchObject({ busy: false, movingToFolder: false });
      }),
    ),
  );
});
