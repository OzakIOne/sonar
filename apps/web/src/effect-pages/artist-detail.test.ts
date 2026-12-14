import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { Component } from "effect/ui";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { ArtistDetailPage, ArtistDetailPageMessage, ToggleFollow } from "./artist-detail.ts";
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
  playCount: 4,
  lastPlayedAt: null,
  version: null,
  tags: [],
};

const album = (id: string, title: string, releaseType: "album" | "single" | "compilation") => ({
  id,
  title,
  sortTitle: title,
  year: 2020,
  releaseDate: null,
  releaseType,
  mbid: null,
  coverId: null,
  trackCount: 1,
  durationMs: 183000,
  addedAt: "",
  artists,
});

const overview = (input: { readonly followed: boolean; readonly topTracks: boolean }) => ({
  artist: {
    id: "ar1",
    name: "QB9",
    sortName: "QB9",
    mbid: null,
    imageId: null,
    trackCount: 3,
    albumCount: 2,
    addedAt: "",
  },
  followed: input.followed,
  stats: {
    albumCount: 2,
    trackCount: 3,
    durationMs: 549000,
    playCount: 4,
    lastPlayedAt: "2026-10-01T08:00:00Z",
  },
  topTracks: input.topTracks ? [track] : [],
  discography: {
    albums: [album("a1", "Nuit", "album")],
    singlesAndEps: [album("a2", "Un Single", "single")],
    compilations: [],
    appearsOn: [album("a3", "Invité", "compilation")],
  },
  relatedArtists: [
    { id: "ar2", name: "Voisin", imageId: null, sharedTagCount: 2, coListenDays: 1 },
  ],
});

test("artist detail: header stats, most played, grouped discography and related artists", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistDetailPage, { artistId: "ar1" });
        s.loaded("overview", overview({ followed: false, topTracks: true }))
          .loaded("tracks", { items: [track] })
          .expect(HtmlLocator.role("heading", { name: "QB9" }))
          .toExist()
          .expect(Locator.text("2 albums · 3 pistes · 9 min · 4 écoutes"))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Les plus écoutés" }))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Singles et EP" }))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Apparaît sur" }))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Compilations" }))
          .toBeAbsent()
          .expect(Locator.attr("href", "/artists/ar2"))
          .toExist()
          .expect(Locator.text("2 tags en commun · écoutés le même jour une fois"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Suivre" }))
          .toHaveAttribute("aria-pressed", "false");
      }),
    ),
  );
});

test("artist detail: a followed artist without history shows its tracks", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistDetailPage, { artistId: "ar1" });
        s.loaded("overview", overview({ followed: true, topTracks: false }))
          .loaded("tracks", { items: [track] })
          .expect(HtmlLocator.role("heading", { name: "Morceaux" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Suivre" }))
          .toHaveAttribute("aria-pressed", "true");
      }),
    ),
  );
});

test("artist detail: a missing artist shows the not-found state", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistDetailPage, { artistId: "ar1" });
        s.loaded("tracks", { items: [] })
          .loadFailed(
            "overview",
            new ApiFailure({ code: "artist_not_found", detail: "", status: 404 }),
          )
          .expect(Locator.text("Cet artiste est introuvable."))
          .toExist();
      }),
    ),
  );
});

test("artist detail: a network failure offers a retry", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ArtistDetailPage, { artistId: "ar1" });
        s.loaded("tracks", { items: [] })
          .loadFailed("overview", new ApiFailure({ code: "network_error", detail: "", status: 0 }))
          .expect(Locator.text("Impossible de charger cet artiste."))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Réessayer" }))
          .toExist();
      }),
    ),
  );
});

test("artist detail: an ambiguous Lidarr follow explains that nothing was added", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(ArtistDetailPage, { artistId: "ar1" });
        s.loaded("overview", overview({ followed: false, topTracks: true })).loaded("tracks", {
          items: [track],
        });
        s.send(ArtistDetailPageMessage.ClickedFollow({ follow: true, name: "QB9" })).expectExact(
          ToggleFollow,
        );
        s.resolve(
          ToggleFollow,
          ArtistDetailPageMessage.SettledFollow({ name: "QB9", notice: "lidarrAmbiguous" }),
        );
        s.expectExact(ShowToast);
        expect(s.pending[0]?.command.args).toMatchObject({
          message:
            "Tu suis QB9, mais plusieurs artistes Lidarr portent ce nom : aucun n'a été ajouté.",
        });
        s.resolve(ShowToast, Component.noop);
        expect(s.model.followBusy).toBe(false);
      }),
    ),
  );
});
