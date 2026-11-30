import { Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import type { Steps as StorySteps } from "@effect/ui/testing/Steps";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { AlbumDetailPage } from "./album-detail.ts";
import { AlbumsPage } from "./albums.ts";
import { ArtistsPage } from "./artists.ts";
import { ArtistDetailPage } from "./artist-detail.ts";
import { DiscoverPage } from "./discover.ts";
import { FocusLibrarySearch } from "./library.ts";
import { LibraryPage, LibraryPageMessage } from "./library.ts";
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
  releaseType: "album",
  mbid: null,
  coverId: null,
  trackCount: 1,
  durationMs: 183000,
  addedAt: "",
  artists,
};

const albumDetail = { ...album, tracks: [track] };

const assertion = {
  tag: { id: "tg1", facet: "genre", name: "Rap FR" },
  source: "manual",
  inherited: false,
  via: null,
};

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
        s.loaded("version", { version: "1.0.0" });
        s.loaded("tags", { items: [] });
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
        expect(s.model.selected).toBe(-1);
        expect(s.model.query).toBe("  nuit blanche ");
        expect(s.current.model).toStrictEqual({
          query: "  nuit blanche ",
          selected: -1,
          message: "",
          tagPanelTrackId: "",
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
        s.loaded("version", { version: "1.0.0" });
        s.loaded("tags", { items: [] });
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

test("library scene: a loaded page renders rows, the total and the load-more button", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LibraryPage, { q: "nuit" });
        s.loaded("version", { version: "1.2.3" })
          .loaded("tags", { items: [] })
          .loaded("tracks", [{ items: [track], total: 12 }])
          .expect(Locator.text("sonar v1.2.3 · 12 pistes · / pour chercher"))
          .toExist()
          .expect(Locator.attr("class", "filters"))
          .toExist()
          .expect(HtmlLocator.role("searchbox", { name: "Recherche" }))
          .toExist()
          .expect(Locator.text("Nuit Blanche"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Lire Nuit Blanche" }))
          .toExist()
          .expect(Locator.text("Charger la suite (1/12)"))
          .toExist()
          .expect(Locator.attr("href", "/queue"))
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
        s.loaded("version", { version: "1.0.0" })
          .loaded("tags", { items: [] })
          .loadFailed("tracks", "network_error" as never)
          .expect(Locator.attr("class", "error"))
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
        s.loaded("version", { version: "1.0.0" });
        s.loaded("tags", { items: [] });
        s.loaded("tracks", [{ items: [track], total: 1 }]);
        s.fireDocument("keydown", { key: "x", editable: true }).expectIgnored();
        s.fireDocument("keydown", { key: "/" }).expectDefaultPrevented();
        s.expectMount(FocusLibrarySearch({ query: "" }));
        s.fireDocument("keydown", { key: "j" });
        s.loaded("tracks", [{ items: [track], total: 1 }]);
      }),
    ),
  );
});

test("albums scene: cards keep the card/grid classes and hrefs", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AlbumsPage, {});
        s.loaded("albums", { items: [album] })
          .expect(Locator.attr("class", "grid"))
          .toExist()
          .expect(Locator.attr("class", "card"))
          .toHaveCount(1)
          .expect(Locator.attr("class", "card"))
          .toHaveAttribute("href", "/albums/a1")
          .expect(Locator.text("Nuit"))
          .toExist()
          .expect(Locator.text("QB9 · 2020 · 1 pistes"))
          .toExist()
          .expect(Locator.attr("class", "cover placeholder"))
          .toExist();
      }),
    ),
  );
});

test("album detail scene: album tags panel first, then tracks, then per-track panel", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AlbumDetailPage, { albumId: "a1" });
        s.loaded("album", albumDetail)
          .loaded("tags", { items: [assertion] })
          .expect(Locator.attr("class", "panel tag-panel"))
          .toHaveCount(1)
          .expect(Locator.text("Tags de l'album"))
          .toExist()
          .expect(Locator.text("Rap FR"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Lire Nuit Blanche" }))
          .toExist()
          .click(HtmlLocator.role("button", { name: "Tags" }))
          .expect(Locator.text("Tags de la piste"))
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
        s.loadFailed("album", "404" as never)
          .loaded("tags", { items: [] })
          .expect(Locator.text("Album introuvable ou session expirée."))
          .toExist();
      }),
    ),
  );
});

test("artists scene: placeholder cover and counters", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistsPage, {});
        s.loaded("artists", { items: [artistRow] })
          .expect(Locator.attr("class", "card"))
          .toHaveAttribute("href", "/artists/ar1")
          .expect(Locator.text("1 albums · 3 pistes"))
          .toExist()
          .expect(Locator.attr("class", "cover placeholder"))
          .toExist();
      }),
    ),
  );
});

test("artist detail scene: artist tag panel and album cards", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistDetailPage, { artistId: "ar1" });
        s.loaded("artist", artistRow)
          .loaded("albums", { items: [album] })
          .expect(Locator.text("Tags de l'artiste"))
          .toExist()
          .expect(Locator.attr("class", "card"))
          .toHaveAttribute("href", "/albums/a1");
      }),
    ),
  );
});

test("discover scene: form, acquire buttons and request rows", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DiscoverPage, {});
        s.loaded("results", {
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
          .loaded("requests", { items: [] })
          .expect(HtmlLocator.role("button", { name: "Chercher" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Acquérir" }))
          .toExist()
          .expect(Locator.text("Demandes récentes"))
          .toExist()
          .expect(Locator.text("Aucune demande."))
          .toExist();
      }),
    ),
  );
});
