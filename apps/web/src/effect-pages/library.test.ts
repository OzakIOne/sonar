// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { AlbumDetailPage } from "./album-detail.ts";
import { ArtistDetailPage } from "./artist-detail.ts";
import { LibraryPage } from "./library.ts";
import { Track } from "./schemas.ts";
import { CollectionActions } from "./track-list.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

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
  vi.spyOn(api.tags, "list").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.library, "tracks").mockResolvedValue({
    items: [track],
    total: 1,
    limit: 50,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(LibraryPage({}), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(role("heading", { name: "Morceaux" })).toBeVisible;
        yield* scene.expect(text("1 morceau · 3 min")).toBeVisible;
        yield* scene.expect(role("combobox", { name: "Trier" })).toBeVisible;
        yield* scene.expect(role("combobox", { name: "Filtrer par tag" })).toBeVisible;
        yield* scene.expect(text("/ pour chercher")).toBeAbsent;
        yield* scene.expect(text("File d'attente")).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("library page initializes query from props.q and reloads when typing", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  const tracksSpy = vi.spyOn(api.library, "tracks").mockResolvedValue({
    items: [track],
    total: 1,
    limit: 50,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(LibraryPage({ q: "nuit" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(role("searchbox", { name: "Recherche" })).toHaveValue("nuit");
        expect(tracksSpy).toHaveBeenCalledWith(
          expect.objectContaining({ q: "nuit", sort: "-addedAt", tagId: undefined }),
        );

        yield* scene.type(role("searchbox", { name: "Recherche" }), "ambient");
        yield* scene.expect(role("searchbox", { name: "Recherche" })).toHaveValue("ambient");
        expect(tracksSpy).toHaveBeenLastCalledWith(
          expect.objectContaining({ q: "ambient", sort: "-addedAt", tagId: undefined }),
        );
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("collection actions renders Lire, Aléatoire and more menu trigger", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(CollectionActions({ tracks: [track], artistId: "ar1" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(role("button", { name: "Lire" })).toBeVisible;
        yield* scene.expect(role("button", { name: "Aléatoire" })).toBeVisible;
        yield* scene.expect(role("button", { name: "Plus d'actions" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("album detail shows detail header, album tags below, and sets document.title", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.tags, "forAlbum").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.library, "album").mockResolvedValue({ ...album, tracks: [track] });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(AlbumDetailPage({ albumId: "al1" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(role("heading", { name: "Late Night Drive" })).toBeVisible;
        yield* scene.expect(text(/2022 · 1 piste · 3 min/)).toBeVisible;
        yield* scene
          .expect(role("link", { name: "The Midnight" }))
          .toHaveTexts(["The Midnight", "The Midnight"]);
        yield* scene.expect(text("Tags de l'album")).toBeVisible;
        expect(globalThis.document.title).toBe("Late Night Drive — The Midnight · sonar");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("album detail renders empty state when album is missing", async () => {
  vi.spyOn(api.library, "album").mockRejectedValue(
    new SonarApiError({ status: 404, code: "not_found", detail: "Not found", problem: null }),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(AlbumDetailPage({ albumId: "missing" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Cet album est introuvable.")).toBeVisible;
        yield* scene.expect(role("link", { name: "Voir tous les albums" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("artist detail shows round header, tracks, AlbumTile with play button, tags, and document.title", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.tags, "forArtist").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.library, "artistOverview").mockResolvedValue({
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
  });
  vi.spyOn(api.library, "tracks").mockResolvedValue({
    items: [track],
    total: 1,
    limit: 200,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ArtistDetailPage({ artistId: "ar1" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(role("heading", { name: "The Midnight" })).toBeVisible;
        yield* scene.expect(text("1 album · 1 piste · 3 min")).toBeVisible;
        yield* scene.expect(text("2022 · 1 piste")).toBeVisible;
        yield* scene.expect(role("button", { name: "Lire l'album Late Night Drive" })).toBeVisible;
        yield* scene.expect(text("Tags de l'artiste")).toBeVisible;
        expect(globalThis.document.title).toBe("The Midnight · sonar");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
