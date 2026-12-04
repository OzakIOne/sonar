import { Component, Router } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import {
  AddToPlaylist,
  CreatePlaylistWith,
  PlaylistPicker,
  PlaylistPickerMessage,
} from "./playlist-picker.ts";
import { Playlist } from "./schemas.ts";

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

const autoPlaylist: typeof Playlist.Type = {
  ...manualPlaylist,
  id: "pl-auto",
  name: "Soirée",
  mode: "auto",
  rule: "genre:chill",
};

const openPicker = { trackId: "tr1", title: "Pluie", open: true };

test("playlist picker adds manually to a manual playlist and pins into a rule playlist", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistPicker, openPicker);
        s.loaded("playlists", { items: [manualPlaylist, autoPlaylist] });

        s.send(PlaylistPickerMessage.PickedPlaylist({ playlistId: "pl-manual" }))
          .emitted({ _tag: "Closed" })
          .expectExact(AddToPlaylist);
        expect(s.pending[0]?.command.args).toEqual({
          playlistId: "pl-manual",
          name: "Trajet",
          trackId: "tr1",
          origin: "manual",
        });
        s.resolve(
          AddToPlaylist,
          PlaylistPickerMessage.CompletedAction({
            message: "Ajouté à « Trajet »",
            tone: "success",
          }),
        ).expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);

        s.send(PlaylistPickerMessage.PickedPlaylist({ playlistId: "pl-auto" }))
          .emitted({ _tag: "Closed" })
          .expectExact(AddToPlaylist);
        expect(s.pending[0]?.command.args).toMatchObject({ playlistId: "pl-auto", origin: "pin" });
        s.resolve(
          AddToPlaylist,
          PlaylistPickerMessage.CompletedAction({ message: "Échec", tone: "danger" }),
        ).expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop).expectNone();
      }),
    ),
  );
});

test("playlist picker creates a playlist with the track and opens it", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistPicker, openPicker);
        s.loaded("playlists", { items: [] });

        s.send(PlaylistPickerMessage.UpdatedNewPlaylistName({ name: "  Route de nuit " }));
        s.send(PlaylistPickerMessage.SubmittedNewPlaylist())
          .emitted({ _tag: "Closed" })
          .expectExact(CreatePlaylistWith);
        expect(s.pending[0]?.command.args).toEqual({ name: "Route de nuit", trackId: "tr1" });
        expect(s.model.newPlaylistName).toBe("");
        s.resolve(
          CreatePlaylistWith,
          PlaylistPickerMessage.CreatedPlaylist({ playlistId: "pl-new", name: "Route de nuit" }),
        );
        s.expectExact(ShowToast, Router.Push);
        expect(s.pending[1]?.command.args).toMatchObject({
          route: { _tag: "Playlist", params: { playlistId: "pl-new" } },
        });
        s.resolve(ShowToast, Component.noop).resolve(Router.Push, "navigated").expectNone();
      }),
    ),
  );
});

test("playlist picker closes without side effect and ignores picks without a track", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistPicker, { trackId: "", title: "", open: true });
        s.loaded("playlists", { items: [manualPlaylist] });
        s.send(PlaylistPickerMessage.PickedPlaylist({ playlistId: "pl-manual" }))
          .emitted({ _tag: "Closed" })
          .expectNone();
        s.send(PlaylistPickerMessage.RequestedClose()).emitted({ _tag: "Closed" }).expectNone();
      }),
    ),
  );
});
