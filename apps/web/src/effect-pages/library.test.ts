import { Head } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { AlbumDetailPage } from "./album-detail.ts";
import { ArtistDetailPage } from "./artist-detail.ts";
import { LibraryPage } from "./library.ts";
import { ApiFailure } from "./queries.ts";
import { Track } from "./schemas.ts";
import { CollectionActions } from "./track-list.ts";

const artists = [{ id: "ar1", name: "The Midnight" }];

const track: typeof Track.Type = {
  id: "t1",
  title: "Sunset",
  albumId: "al1",
  albumTitle: "Late Night Drive",
  coverId: null,
  artists,
  trackNo: 1,
  discNo: 1,
  durationMs: 180000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/sunset.flac",
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1024,
  explicit: false,
  favorite: false,
  playCount: 2,
  lastPlayedAt: null,
  version: "original",
  tags: [],
};

const album = {
  id: "al1",
  title: "Late Night Drive",
  sortTitle: "Late Night Drive",
  year: 2022,
  releaseDate: null,
  releaseType: "album" as const,
  mbid: null,
  coverId: null,
  trackCount: 1,
  durationMs: 180000,
  addedAt: "",
  artists,
};

const artist = {
  id: "ar1",
  name: "The Midnight",
  sortName: "Midnight, The",
  mbid: null,
  imageId: null,
  trackCount: 1,
  albumCount: 1,
  addedAt: "",
};

test("library page shows Morceaux header, formatted meta, distinct filter labels, and play actions", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LibraryPage, {});
        s.loaded("tags", { items: [], total: 0, limit: 200, offset: 0 })
          .loaded("tracks", [{ items: [track], total: 1 }])
          .expect(HtmlLocator.role("heading", { name: "Morceaux" }))
          .toExist()
          .expect(Locator.text("1 morceau · 3 min"))
          .toExist()
          .expect(HtmlLocator.role("combobox", { name: "Trier" }))
          .toExist()
          .expect(HtmlLocator.role("combobox", { name: "Filtrer par tag" }))
          .toExist()
          .expect(Locator.text("/ pour chercher"))
          .toHaveCount(0)
          .expect(Locator.text("File d'attente"))
          .toHaveCount(0);
      }),
    ),
  );
});

test("library page updates input and query when props.q changes externally and guards '/' in modals", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LibraryPage, { q: "nuit" });
        s.loaded("tags", { items: [], total: 0, limit: 200, offset: 0 })
          .loaded("tracks", [{ items: [track], total: 1 }])
          .expect(HtmlLocator.role("searchbox", { name: "Recherche" }))
          .toHaveValue("nuit");
        expect(s.queryInfo.find((entry) => entry.name === "tracks")?.args).toStrictEqual({
          q: "nuit",
          sort: "-addedAt",
          tagId: undefined,
        });

        s.props({});
        s.expect(HtmlLocator.role("searchbox", { name: "Recherche" })).toHaveValue("");
        expect(s.queryInfo.find((entry) => entry.name === "tracks")?.args).toStrictEqual({
          q: undefined,
          sort: "-addedAt",
          tagId: undefined,
        });

        s.props({ q: "ambient" });
        s.loaded("tracks", [{ items: [track], total: 1 }]);
        s.expect(HtmlLocator.role("searchbox", { name: "Recherche" })).toHaveValue("ambient");
        expect(s.queryInfo.find((entry) => entry.name === "tracks")?.args).toStrictEqual({
          q: "ambient",
          sort: "-addedAt",
          tagId: undefined,
        });

        s.fireDocument("keydown", { key: "/", modal: true }).expectIgnored();
        s.fireDocument("keydown", { key: "/", defaultPrevented: true }).expectIgnored();
      }),
    ),
  );
});

test("collection actions renders Lire, Aléatoire and more menu trigger", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CollectionActions, { tracks: [track], artistId: "ar1" });
        s.expect(HtmlLocator.role("button", { name: "Lire" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Aléatoire" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Plus d'actions" }))
          .toExist();
      }),
    ),
  );
});

test("album detail shows detail header, album tags below, and sets Head.title", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AlbumDetailPage, { albumId: "al1" });
        s.expect(Locator.attr("aria-busy", "true")).toExist();

        s.loaded("album", { ...album, tracks: [track] })
          .expect(HtmlLocator.role("heading", { name: "Late Night Drive" }))
          .toExist()
          .expect(Locator.text("2022 · 1 piste · 3 min"))
          .toExist()
          .expect(HtmlLocator.role("link", { name: "The Midnight" }))
          .toExist()
          .expect(Locator.text("Tags de l'album"))
          .toExist();

        expect(Story.head(s.current)).toEqual([
          Head.title("Late Night Drive — The Midnight · sonar"),
        ]);
      }),
    ),
  );
});

test("album detail renders empty state when album is missing", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AlbumDetailPage, { albumId: "missing" });
        s.loadFailed(
          "album",
          new ApiFailure({ code: "not_found", detail: "Not found", status: 404 }),
        )
          .expect(Locator.text("Cet album est introuvable."))
          .toExist()
          .expect(HtmlLocator.role("link", { name: "Voir tous les albums" }))
          .toExist();
      }),
    ),
  );
});

test("artist detail shows round header, tracks, AlbumTile with play button, tags, and Head.title", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistDetailPage, { artistId: "ar1" });
        s.expect(Locator.attr("aria-busy", "true")).toExist();

        s.loaded("overview", {
          artist,
          followed: false,
          stats: {
            albumCount: 1,
            trackCount: 1,
            durationMs: track.durationMs,
            playCount: 0,
            lastPlayedAt: null,
          },
          topTracks: [],
          discography: { albums: [album], singlesAndEps: [], compilations: [], appearsOn: [] },
          relatedArtists: [],
        })
          .loaded("tracks", { items: [track] })
          .expect(HtmlLocator.role("heading", { name: "The Midnight" }))
          .toExist()
          .expect(Locator.text("1 album · 1 piste · 3 min"))
          .toExist()
          .expect(Locator.text("2022 · 1 piste"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Lire l'album Late Night Drive" }))
          .toExist()
          .expect(Locator.text("Tags de l'artiste"))
          .toExist();

        expect(Story.head(s.current)).toEqual([Head.title("The Midnight · sonar")]);
      }),
    ),
  );
});
