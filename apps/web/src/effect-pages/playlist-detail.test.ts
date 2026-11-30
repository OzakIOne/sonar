import { Component, Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import { FocusPlaylist } from "../lib/inspector.ts";
import { ShowToast } from "../lib/toast.ts";
import {
  DeletePlaylist,
  FreezePlaylist,
  MarkPlaylistItem,
  PlaylistDetailMessage,
  PlaylistDetailPage,
  PlayPlaylist,
  RemovePlaylistItem,
} from "./playlist-detail.ts";
import { ApiFailure } from "./queries.ts";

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
        s.loaded("items", { items: [makeItem("t1")] });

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
        s.loaded("items", { items: [] });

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
        s.loaded("items", { items: [makeItem("t1")] });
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

test("pin dispatches MarkPlaylistItem with origin pin", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", autoPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
        s.loaded("items", { items: [makeItem("t1")] });
        s.send(PlaylistDetailMessage.ClickedPin({ trackId: "t1" })).expectExact(MarkPlaylistItem);
        expect(s.pending[0]?.command.args).toEqual({
          playlistId: "p1",
          trackId: "t1",
          origin: "pin",
        });
        s.resolve(MarkPlaylistItem, PlaylistDetailMessage.SucceededWriteItems());
        s.expectExact(FocusPlaylist);
        s.resolve(FocusPlaylist, Component.noop);
      }),
    ),
  );
});

test("scene: 404 shows friendly French message without raw error codes", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PlaylistDetailPage, { playlistId: "missing" });
        s.loaded("items", { items: [] })
          .loadFailed(
            "playlist",
            new ApiFailure({ code: "not_found", detail: "playlist missing", status: 404 }),
          )
          .expect(Locator.text("Cette playlist n'existe pas ou plus."))
          .toHaveText("Cette playlist n'existe pas ou plus.");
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
          .loaded("items", { items: [] })
          .expect(HtmlLocator.role("link", { name: "Aller à la bibliothèque" }))
          .toHaveAttribute("href", "/library");
      }),
    ),
  );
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
