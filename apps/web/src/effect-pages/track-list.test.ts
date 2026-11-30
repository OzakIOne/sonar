import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { Playlist, Track } from "./schemas.ts";
import {
  AddToPlaylist,
  CreatePlaylistWith,
  PlayTracks,
  QueueTrack,
  ToggleOfflineTrack,
  TrackList,
  TrackListMessage,
} from "./track-list.ts";

const makeTag = (id: string, name: string, facet: "genre" | "mood" | "contexte" = "genre") => ({
  id,
  facet,
  slug: id,
  name,
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: [],
  aliases: [],
  createdAt: "",
});

const trackOne: typeof Track.Type = {
  id: "tr1",
  title: "Pluie",
  albumId: "al1",
  albumTitle: "Late Night Drive",
  coverId: null,
  artists: [{ id: "ar1", name: "The Midnight" }],
  trackNo: 1,
  discNo: 1,
  durationMs: 183000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/pluie.flac",
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1024,
  explicit: false,
  playCount: 4,
  lastPlayedAt: null,
  version: "original",
  tags: [
    { tag: makeTag("tg1", "Chill"), value: null, source: "manual", inherited: false, via: null },
    {
      tag: makeTag("tg2", "Nuit", "contexte"),
      value: null,
      source: "manual",
      inherited: false,
      via: null,
    },
    { tag: makeTag("tg3", "Extra"), value: null, source: "manual", inherited: false, via: null },
  ],
};

const trackLive: typeof Track.Type = {
  ...trackOne,
  id: "tr2",
  title: "Sunset",
  durationMs: 245000,
  version: "live",
  tags: [],
};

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

test("track list renders max 2 tag chips, hides original version, formats duration, and shows equalizer", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(TrackList, {
          tracks: [trackOne, trackLive],
          label: "Morceaux",
          showAlbum: true,
        });
        s.loaded("playlists", { items: [manualPlaylist, autoPlaylist] })
          .expect(Locator.text("Pluie"))
          .toExist()
          .expect(Locator.text("3:03"))
          .toExist()
          .expect(Locator.text("4:05"))
          .toExist()
          .expect(Locator.text("Chill"))
          .toExist()
          .expect(Locator.text("Nuit"))
          .toExist()
          .expect(Locator.text("Extra"))
          .toHaveCount(0)
          .expect(Locator.text("original"))
          .toHaveCount(0)
          .expect(Locator.text("live"))
          .toExist()
          .expect(HtmlLocator.role("link", { name: "The Midnight" }))
          .toHaveCount(2)
          .expect(HtmlLocator.role("link", { name: "Late Night Drive" }))
          .toHaveCount(2);

        s.subscription(
          'trackList/now-playing:"player"',
          TrackListMessage.ChangedNowPlaying({ trackId: "tr1", playing: true }),
        )
          .expect(Locator.attr("class", "eq"))
          .toHaveAttribute("data-playing", "true")
          .expect(Locator.attr("aria-current", "true"))
          .toHaveCount(1);

        s.subscription(
          'trackList/now-playing:"player"',
          TrackListMessage.ChangedNowPlaying({ trackId: "tr1", playing: false }),
        )
          .expect(Locator.attr("class", "eq"))
          .toHaveAttribute("data-playing", "false");
      }),
    ),
  );
});

test("track list menu dispatches play next, enqueue, playlist add with right origin, tagger, offline, and new playlist", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TrackList, {
          tracks: [trackOne, trackLive],
          label: "Morceaux",
          showAlbum: true,
        });
        s.loaded("playlists", { items: [manualPlaylist, autoPlaylist] });

        s.send(TrackListMessage.ClickedPlay({ index: 1 })).expectExact(PlayTracks);
        expect(s.pending[0]?.command.args).toMatchObject({ start: 1, shuffle: false });
        s.resolve(PlayTracks, Component.noop);

        s.send(TrackListMessage.RequestedOpenMenu({ triggerId: "track-menu-tr1" }));
        expect(s.model.menuTrackId).toBe("tr1");
        s.send(TrackListMessage.PickedMenuItem({ value: "next" })).expectExact(QueueTrack);
        expect(s.model.menuTrackId).toBe("");
        expect(s.pending[0]?.command.args).toMatchObject({ next: true });
        s.resolve(
          QueueTrack,
          TrackListMessage.CompletedAction({ message: "Sera lu ensuite", tone: "neutral" }),
        ).expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);

        s.send(TrackListMessage.RequestedOpenMenu({ triggerId: "track-menu-tr1" }));
        s.send(TrackListMessage.PickedMenuItem({ value: "enqueue" })).expectExact(QueueTrack);
        expect(s.pending[0]?.command.args).toMatchObject({ next: false });
        s.resolve(
          QueueTrack,
          TrackListMessage.CompletedAction({ message: "Ajouté à la file", tone: "neutral" }),
        ).expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);

        s.send(TrackListMessage.RequestedOpenMenu({ triggerId: "track-menu-tr1" }));
        s.send(TrackListMessage.PickedMenuItem({ value: "playlist:pl-manual" })).expectExact(
          AddToPlaylist,
        );
        expect(s.pending[0]?.command.args).toEqual({
          playlistId: "pl-manual",
          name: "Trajet",
          trackId: "tr1",
          origin: "manual",
        });
        s.resolve(
          AddToPlaylist,
          TrackListMessage.CompletedAction({ message: "Ajouté à « Trajet »", tone: "success" }),
        ).expectExact(ShowToast);
        expect(s.pending[0]?.command.args).toEqual({
          message: "Ajouté à « Trajet »",
          tone: "success",
        });
        s.resolve(ShowToast, Component.noop);

        s.send(TrackListMessage.RequestedOpenMenu({ triggerId: "track-menu-tr1" }));
        s.send(TrackListMessage.PickedMenuItem({ value: "playlist:pl-auto" })).expectExact(
          AddToPlaylist,
        );
        expect(s.pending[0]?.command.args).toEqual({
          playlistId: "pl-auto",
          name: "Soirée",
          trackId: "tr1",
          origin: "pin",
        });
        s.resolve(
          AddToPlaylist,
          TrackListMessage.CompletedAction({ message: "Ajouté à « Soirée »", tone: "success" }),
        ).expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);

        s.send(TrackListMessage.RequestedOpenMenu({ triggerId: "track-menu-tr1" }));
        s.send(TrackListMessage.PickedMenuItem({ value: "new-playlist" })).expectExact(
          CreatePlaylistWith,
        );
        s.resolve(
          CreatePlaylistWith,
          TrackListMessage.CompletedAction({ message: "Playlist créée", tone: "success" }),
        ).expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);

        s.send(TrackListMessage.RequestedOpenMenu({ triggerId: "track-menu-tr1" }));
        s.send(TrackListMessage.PickedMenuItem({ value: "offline" })).expectExact(
          ToggleOfflineTrack,
        );
        s.resolve(
          ToggleOfflineTrack,
          TrackListMessage.CompletedAction({ message: "Gardé hors-ligne", tone: "neutral" }),
        ).expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);

        s.send(TrackListMessage.RequestedOpenMenu({ triggerId: "track-menu-tr1" }));
        s.send(TrackListMessage.PickedMenuItem({ value: "tag" }));
        expect(s.model.taggingTrackId).toBe("tr1");
        s.send(TrackListMessage.ClickedCloseTags());
        expect(s.model.taggingTrackId).toBe("");
      }),
    ),
  );
});
