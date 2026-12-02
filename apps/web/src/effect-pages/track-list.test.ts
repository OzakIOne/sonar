import { Component } from "@effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { expect, test } from "vitest";
import { clearQueue, enqueue, player } from "../lib/player.ts";
import { ShowToast, toastsLayer } from "../lib/toast.ts";
import { Playlist, Track } from "./schemas.ts";
import {
  AddToPlaylist,
  CollectionActions,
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
  favorite: false,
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

const trackThird: typeof Track.Type = {
  ...trackOne,
  id: "tr3",
  title: "Vampires",
  durationMs: 210000,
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

test("track list renders max 2 tag chips with title, hides original version, formats duration, and shows equalizer", async () => {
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
          .toHaveAttribute("title", "Chill")
          .expect(Locator.text("Nuit"))
          .toHaveAttribute("title", "Nuit")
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

test("track list omits orphan separator, encodes hrefs, plays on title click, and suppresses j/k in modals", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const orphanArtist: typeof Track.Type = {
          ...trackLive,
          id: "tr-no-artist",
          title: "Solo Album",
          albumId: "al/1?x",
          albumTitle: "No Artist Album",
          artists: [],
        };
        const orphanAlbum: typeof Track.Type = {
          ...trackLive,
          id: "tr-no-album",
          title: "Solo Artist",
          albumId: "al2",
          albumTitle: "",
          artists: [{ id: "ar/1?y", name: "Artist Only" }],
        };
        const s = yield* HtmlScene.make(TrackList, {
          tracks: [orphanArtist, orphanAlbum],
          label: "Morceaux",
          showAlbum: true,
        });
        s.loaded("playlists", { items: [] })
          .expect(Locator.attr("href", "/albums/al%2F1%3Fx"))
          .toExist()
          .expect(Locator.attr("href", "/artists/ar%2F1%3Fy"))
          .toExist()
          .expect(Locator.text(" — "))
          .toHaveCount(0);

        s.click(Locator.text("Solo Album")).expectExact(PlayTracks);
        s.resolve(PlayTracks, Component.noop);

        s.fireDocument("keydown", { key: "j", modal: true }).expectIgnored();
        s.fireDocument("keydown", { key: "k", defaultPrevented: true }).expectIgnored();
        s.fireDocument("keydown", { key: "j", repeat: true }).expectIgnored();
      }),
    ),
  );
});

test("track list menu dispatches play next, enqueue, playlist dialog add with right origin, tagger, offline, and new playlist", async () => {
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
        s.send(TrackListMessage.PickedMenuItem({ value: "playlist" })).expectNone();
        expect(s.model.playlistTrackId).toBe("tr1");
        s.send(TrackListMessage.PickedPlaylist({ playlistId: "pl-manual" })).expectExact(
          AddToPlaylist,
        );
        expect(s.model.playlistTrackId).toBe("");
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
        s.send(TrackListMessage.PickedMenuItem({ value: "playlist" })).expectNone();
        s.send(TrackListMessage.PickedPlaylist({ playlistId: "pl-auto" })).expectExact(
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
        s.send(TrackListMessage.PickedMenuItem({ value: "playlist" })).expectNone();
        s.send(TrackListMessage.UpdatedNewPlaylistName({ name: "Route de nuit" }));
        s.send(TrackListMessage.SubmittedNewPlaylist()).expectExact(CreatePlaylistWith);
        expect(s.pending[0]?.command.args).toEqual({
          name: "Route de nuit",
          trackId: "tr1",
        });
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

test("collection actions play next preserves [A, B, C] order on empty queue and inserts after current when non-empty", async () => {
  clearQueue();
  try {
    const queueIds = () =>
      player
        .state()
        .order.map((index) => player.state().queue[index]?.id)
        .filter((id): id is string => id !== undefined);

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(CollectionActions, {
          tracks: [trackOne, trackLive, trackThird],
        });
        yield* play.click(HtmlLocator.role("button", { name: "Plus d'actions" }));
        yield* play.click(HtmlLocator.role("menuitem", { name: "Lire ensuite" }));
        yield* TestHost.settle;
        expect(queueIds()).toEqual(["tr1", "tr2", "tr3"]);

        clearQueue();
        enqueue({ ...trackOne, id: "current" });
        yield* play.click(HtmlLocator.role("button", { name: "Plus d'actions" }));
        yield* play.click(HtmlLocator.role("menuitem", { name: "Lire ensuite" }));
        yield* TestHost.settle;
        expect(queueIds()).toEqual(["current", "tr1", "tr2", "tr3"]);
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(toastsLayer, TestHost.layer()))),
    );
  } finally {
    clearQueue();
  }
});
