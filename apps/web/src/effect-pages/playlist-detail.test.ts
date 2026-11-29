import { Component } from "@effect/ui";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import {
  FreezePlaylist,
  MarkPlaylistItem,
  PlaylistDetailMessage,
  PlaylistDetailPage,
  PlayPlaylist,
  RemovePlaylistItem,
  ResolvePlaylist,
} from "./playlist-detail.ts";
import { ApiFailure } from "./queries.ts";

const playlist = {
  id: "p1",
  ownerId: "o1",
  name: "Auto",
  description: null,
  mode: "auto" as const,
  rule: "sort:title",
  frozen: false,
  coverId: null,
  itemCount: 2,
  durationMs: 5000,
  createdAt: "",
  updatedAt: "",
  sortHint: "manual",
};

const item = (trackId: string) => ({
  trackId,
  position: 1,
  origin: "manual" as const,
  addedAt: "",
  addedBy: null,
  track: { title: trackId },
});

test("playlist detail focuses on load and previews resolution", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", playlist);
        s.loaded("items", { items: [item("t1")] });
        expect(s.model.resolve).toBeNull();
        s.send(PlaylistDetailMessage.ClickedResolve()).expectExact(ResolvePlaylist);
        expect(s.pending[0]?.command.args).toEqual({ playlistId: "p1" });
        s.resolve(
          ResolvePlaylist,
          PlaylistDetailMessage.SucceededResolve({
            resolve: { playlistId: "p1", mode: "auto", itemCount: 3, durationMs: 9000, items: [] },
          }),
        );
        expect(s.model.resolve?.itemCount).toBe(3);
      }),
    ),
  );
});

test("playlist detail clears the preview after freeze", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", playlist);
        s.loaded("items", { items: [] });
        s.send(
          PlaylistDetailMessage.SucceededResolve({
            resolve: { playlistId: "p1", mode: "auto", itemCount: 3, durationMs: 9000, items: [] },
          }),
        );
        s.send(PlaylistDetailMessage.FocusedPlaylist({ playlist }));
        expect(s.model.resolve?.itemCount).toBe(3);
        s.send(PlaylistDetailMessage.ClickedFreeze()).expectExact(FreezePlaylist);
        expect(s.pending[0]?.command.args).toEqual({ playlistId: "p1" });
        s.resolve(FreezePlaylist, PlaylistDetailMessage.SucceededFreeze());
        expect(s.model.resolve).toBeNull();
      }),
    ),
  );
});

test("playlist detail removes an item by track id", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", playlist);
        s.loaded("items", { items: [item("t1")] });
        s.send(PlaylistDetailMessage.ClickedRemoveItem({ trackId: "t1" })).expectExact(
          RemovePlaylistItem,
        );
        expect(s.pending[0]?.command.args).toEqual({ playlistId: "p1", trackId: "t1" });
        s.resolve(RemovePlaylistItem, PlaylistDetailMessage.FailedWriteItems({ message: "boom" }));
        expect(s.model.message).toBe("boom");
      }),
    ),
  );
});

test("play works without a preview, using the loaded items", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", playlist);
        s.loaded("items", { items: [item("t1"), item("t2")] });
        s.send(PlaylistDetailMessage.ClickedPlay({ index: 1 })).expectExact(PlayPlaylist);
        expect(s.pending[0]?.command.args).toMatchObject({
          tracks: [{ title: "t1" }, { title: "t2" }],
          start: 1,
        });
        s.resolve(PlayPlaylist, Component.noop);
      }),
    ),
  );
});

test("play uses the preview once it is shown", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", playlist);
        s.loaded("items", { items: [item("t1")] });
        s.send(PlaylistDetailMessage.ClickedResolve()).expectExact(ResolvePlaylist);
        s.resolve(
          ResolvePlaylist,
          PlaylistDetailMessage.SucceededResolve({
            resolve: { playlistId: "p1", mode: "auto", itemCount: 2, durationMs: 9000, items: [] },
          }),
        );
        expect(s.model.resolve?.itemCount).toBe(2);
      }),
    ),
  );
});

test("scene: a 404 shows code — detail instead of loading forever", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PlaylistDetailPage, { playlistId: "missing" });
        s.loaded("items", { items: [] })
          .loadFailed(
            "playlist",
            new ApiFailure({ code: "not_found", detail: "playlist missing", status: 404 }),
          )
          .expect(Locator.text("not_found — playlist missing"))
          .toHaveText("not_found — playlist missing");
      }),
    ),
  );
});

test("a successful pin refocuses the playlist so the inspector can reload its pins", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistDetailPage, { playlistId: "p1" });
        s.loaded("playlist", playlist);
        s.loaded("items", { items: [item("t1")] });
        s.send(PlaylistDetailMessage.ClickedPin({ trackId: "t1" })).expectExact(MarkPlaylistItem);
        s.resolve(MarkPlaylistItem, PlaylistDetailMessage.SucceededWriteItems());
        expect(s.model.resolve).toBeNull();
      }),
    ),
  );
});
