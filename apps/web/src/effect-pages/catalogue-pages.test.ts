import { Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import type { Steps as StorySteps } from "@effect/ui/testing/Steps";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { AlbumDetailPage } from "./album-detail.ts";
import { FocusTile } from "./album-tile.ts";
import { AlbumsPage } from "./albums.ts";
import { ArtistsPage } from "./artists.ts";
import { ArtistDetailPage } from "./artist-detail.ts";
import { DiscoverPage } from "./discover.ts";
import { FocusLibrarySearch } from "./library.ts";
import { LibraryPage, LibraryPageMessage } from "./library.ts";
import { ApiFailure } from "./queries.ts";
import { Track } from "./schemas.ts";

const artists = [{ id: "ar1", name: "QB9" }];

const track: typeof Track.Type = {
  id: "t1",
  title: "Nuit Blanche",
  albumId: "a1",
  albumTitle: "NB",
  coverId: null,
  artists,
  trackNo: 1,
  discNo: null,
  durationMs: 183000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/x",
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  version: null,
  tags: [],
};

const album = {
  id: "a1",
  title: "Nuit",
  sortTitle: "Nuit",
  year: 2020,
  releaseDate: null,
  releaseType: "album" as const,
  mbid: null,
  coverId: null,
  trackCount: 1,
  durationMs: 183000,
  addedAt: "",
  artists,
};

const emptyTagList = { items: [], total: 0, limit: 200, offset: 0 };

const albumDetail = { ...album, tracks: [track] };

const artistRow = {
  id: "ar1",
  name: "QB9",
  sortName: "QB9",
  mbid: null,
  imageId: null,
  trackCount: 3,
  albumCount: 1,
  addedAt: "",
};

const fullPage = {
  items: Array.from({ length: 50 }, (_, index) => ({ ...track, id: `t${index}` })),
  total: 120,
};

const settlePatches = (s: StorySteps<typeof LibraryPage>) => {
  for (const entry of s.pending) {
    if (entry.command.name === "@effect/ui/Router/PatchSearch")
      s.resolve(Router.PatchSearch, "navigated");
  }
};

const trackArgs = (s: StorySteps<typeof LibraryPage>) => {
  const info = s.queryInfo.find((entry) => entry.name === "tracks");
  if (info === undefined) throw new Error("the library page declares no tracks query");
  return info.args;
};

test("library story: a filter change patches the URL and the model keeps only the typed query", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(LibraryPage, { q: "nuit" });
        s.loaded("tags", emptyTagList);
        s.loaded("tracks", [{ items: [track], total: 120 }]);
        expect(trackArgs(s)).toStrictEqual({ q: "nuit", sort: "-addedAt", tagId: undefined });
        settlePatches(s);
        s.send(LibraryPageMessage.SelectedSort({ sort: "title" }));
        settlePatches(s);
        s.send(LibraryPageMessage.SelectedTagFilter({ tagId: "tg1" }));
        settlePatches(s);
        s.send(LibraryPageMessage.UpdatedQuery({ query: "  nuit blanche " }));
        settlePatches(s);
        s.loaded("tracks", [{ items: [track], total: 120 }]);
        expect(s.model.query).toBe("  nuit blanche ");
        expect(s.current.model).toStrictEqual({
          query: "  nuit blanche ",
          lastPropQuery: "nuit",
          focusSearch: false,
        });
        expect(trackArgs(s)).toStrictEqual({
          q: "nuit blanche",
          sort: "-addedAt",
          tagId: undefined,
        });
      }),
    ),
  );
});

test("library story: load more loads the next page while the list holds more", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(LibraryPage, {});
        s.loaded("tags", emptyTagList);
        s.loaded("tracks", [fullPage]);
        expect(s.loadingMore).toStrictEqual([]);
        s.send(LibraryPageMessage.ClickedLoadMore());
        expect(s.loadingMore).toStrictEqual(["tracks"]);
        s.loadedMore("tracks", { items: [{ ...track, id: "t2" }], total: 120 });
        expect(s.loadingMore).toStrictEqual([]);
      }),
    ),
  );
});

test("library scene: a loaded page renders filters, total and load-more button", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LibraryPage, { q: "nuit" });
        s.loaded("tags", emptyTagList)
          .loaded("tracks", [{ items: [track], total: 12 }])
          .expect(Locator.text("12 morceaux"))
          .toExist()
          .expect(Locator.attr("class", "library-filters"))
          .toExist()
          .expect(HtmlLocator.role("searchbox", { name: "Recherche" }))
          .toExist()
          .expect(Locator.text("Charger la suite (1 sur 12)"))
          .toExist();
      }),
    ),
  );
});

test("library scene: a failed page shows the error, not an endless spinner", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LibraryPage, {});
        s.loaded("tags", emptyTagList)
          .loadFailed("tracks", new ApiFailure({ code: "network_error", detail: "", status: 0 }))
          .expect(Locator.attr("class", "empty-state"))
          .toExist()
          .expect(Locator.text("Chargement du flux…"))
          .toBeAbsent();
      }),
    ),
  );
});

test("library scene: '/' focuses the search box, and a key typed in a field is left alone", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LibraryPage, {});
        s.loaded("tags", emptyTagList);
        s.loaded("tracks", [{ items: [track], total: 1 }]);
        s.fireDocument("keydown", { key: "x", editable: true }).expectIgnored();
        s.fireDocument("keydown", { key: "/" }).expectDefaultPrevented();
        s.expectMount(FocusLibrarySearch({ query: "" }));
        s.fireDocument("keydown", { key: "j" }).expectIgnored();
      }),
    ),
  );
});

test("albums scene: album tiles render CoverArt, link and metadata", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AlbumsPage, {});
        s.loaded("albums", { items: [album] })
          .expect(Locator.attr("class", "grid album-grid"))
          .toExist()
          .expect(Locator.attr("class", "tile album-tile"))
          .toHaveCount(1)
          .expect(Locator.attr("href", "/albums/a1"))
          .toExist()
          .expect(Locator.text("Nuit"))
          .toExist()
          .expect(Locator.text("QB9 · 2020"))
          .toExist()
          .expect(Locator.attr("class", "cover cover--md cover--generated"))
          .toExist();
        s.fireDocument("keydown", { key: "Enter" }).expectIgnored();
        s.fireDocument("keydown", { key: "j", modal: true }).expectIgnored();
        s.fireDocument("keydown", { key: "ArrowDown" }).expectDefaultPrevented();
        s.expectMount(FocusTile({ index: 0 }));
      }),
    ),
  );
});

test("album detail scene: renders header meta and album tag panel", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AlbumDetailPage, { albumId: "a1" });
        s.loaded("album", albumDetail)
          .expect(Locator.attr("class", "panel tag-panel"))
          .toHaveCount(1)
          .expect(Locator.text("Tags de l'album"))
          .toExist()
          .expect(Locator.text("QB9 · 2020 · 1 piste · 3 min"))
          .toExist();
      }),
    ),
  );
});

test("album detail scene: a missing album shows the French error", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AlbumDetailPage, { albumId: "nope" });
        s.loadFailed("album", new ApiFailure({ code: "not_found", detail: "", status: 404 }))
          .expect(Locator.text("Cet album est introuvable."))
          .toExist();
      }),
    ),
  );
});

test("artists scene: round generated cover and singular/plural counters", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistsPage, {});
        s.loaded("artists", { items: [artistRow] })
          .expect(Locator.attr("class", "tile artist-tile"))
          .toHaveAttribute("href", "/artists/ar1")
          .expect(Locator.text("1 album · 3 pistes"))
          .toExist()
          .expect(Locator.attr("class", "cover cover--md cover--circle cover--generated"))
          .toExist();
        s.fireDocument("keydown", { key: "ArrowDown" }).expectDefaultPrevented();
        s.expectMount(FocusTile({ index: 0 }));
      }),
    ),
  );
});

test("artist detail scene: artist tag panel, tracks and album cards", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistDetailPage, { artistId: "ar1" });
        s.loaded("artist", artistRow)
          .loaded("tracks", { items: [track] })
          .loaded("albums", { items: [album] })
          .expect(Locator.text("Tags de l'artiste"))
          .toExist()
          .expect(Locator.attr("href", "/albums/a1"))
          .toExist();
      }),
    ),
  );
});

test("artist detail scene: failed tracks renders load error with retry", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistDetailPage, { artistId: "ar1" });
        s.loaded("artist", artistRow)
          .loaded("albums", { items: [] })
          .loadFailed(
            "tracks",
            new ApiFailure({ code: "network_error", detail: "offline", status: 0 }),
          )
          .expect(Locator.text("Impossible de charger les morceaux."))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Réessayer" }))
          .toExist();
      }),
    ),
  );
});

test("discover scene: form, acquire buttons and request rows", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DiscoverPage, { scope: null });
        s.loaded("results", { items: [] })
          .loaded("requests", { items: [] })
          .type(HtmlLocator.label("Rechercher chez un fournisseur"), "nuit")
          .click(HtmlLocator.role("button", { name: "Chercher" }))
          .loaded("results", {
            items: [
              {
                provider: "youtube",
                providerId: "p1",
                title: "Nuit",
                artist: "QB9",
                album: null,
                durationMs: 1000,
                isrc: null,
                year: null,
                coverUrl: null,
                qualityHint: null,
              },
            ],
          })
          .expect(HtmlLocator.role("button", { name: "Chercher" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Ajouter Nuit à ta bibliothèque" }))
          .toExist()
          .expect(Locator.text("Demandes récentes"))
          .toBeAbsent();
      }),
    ),
  );
});
