// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Route, Router, RouterView } from "sigil/router";
import { label, role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { albumsRoute, artistsRoute, rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { AlbumDetailPage } from "./album-detail.ts";
import { AlbumsPage } from "./albums.ts";
import { ArtistsPage } from "./artists.ts";
import { DiscoverPage } from "./discover.ts";
import { LibraryPage } from "./library.ts";
import { Track } from "./schemas.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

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
  limit: 50,
  offset: 0,
};

test("library: load-more appends the next page and keeps the rows already shown", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue(emptyTagList);
  const tracksSpy = vi
    .spyOn(api.library, "tracks")
    .mockResolvedValueOnce(fullPage)
    .mockResolvedValueOnce({
      items: [{ ...track, id: "t50" }],
      total: 120,
      limit: 50,
      offset: 50,
    });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(LibraryPage({}), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(role("button", { name: "Charger la suite (50 sur 120)" })).toBeVisible;
        const firstRow = scene.root.querySelector('[role="listitem"]');
        yield* scene.click(role("button", { name: "Charger la suite (50 sur 120)" }));
        expect(tracksSpy).toHaveBeenCalledWith(expect.objectContaining({ offset: 50 }));
        yield* scene.expect(role("button", { name: "Charger la suite (51 sur 120)" })).toBeVisible;
        expect(scene.root.querySelectorAll('[role="listitem"]')).toHaveLength(51);
        expect(scene.root.querySelector('[role="listitem"]')).toBe(firstRow);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("library scene: a loaded page renders filters, total and load-more button", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue(emptyTagList);
  vi.spyOn(api.library, "tracks").mockResolvedValue({
    items: [track],
    total: 12,
    limit: 50,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(LibraryPage({ q: "nuit" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("12 morceaux")).toBeVisible;
        expect(scene.root.querySelector(".library-filters")).not.toBeNull();
        yield* scene.expect(role("searchbox", { name: "Recherche" })).toBeVisible;
        yield* scene.expect(text("Charger la suite (1 sur 12)")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("library scene: a failed page shows the error, not an endless spinner", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue(emptyTagList);
  vi.spyOn(api.library, "tracks").mockRejectedValue(
    new SonarApiError({ status: 0, code: "network_error", detail: "", problem: null }),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(LibraryPage({}), {
          layers: [QueryClient.layer, toastsLayer],
        });
        expect(scene.root.querySelector(".empty-state")).not.toBeNull();
        yield* scene.expect(text("Chargement du flux…")).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("library scene: '/' focuses the search box", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue(emptyTagList);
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
        const step = yield* scene.press("/");
        expect(step.defaultPrevented).toBe(true);
        yield* scene.expect(role("searchbox", { name: "Recherche" })).toBeFocused;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("albums scene: album tiles render CoverArt, link and metadata", async () => {
  vi.spyOn(api.library, "albums").mockResolvedValue({
    items: [album],
    total: 1,
    limit: 60,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(AlbumsPage({ search: () => ({}) }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        expect(scene.root.querySelector(".album-grid")).not.toBeNull();
        expect(scene.root.querySelectorAll(".album-tile")).toHaveLength(1);
        yield* scene.expect(role("link", { name: "Nuit" })).toHaveAttribute("href", "/albums/a1");
        yield* scene.expect(text("QB9 · 2020")).toBeVisible;
        expect(scene.root.querySelector(".cover--generated")).not.toBeNull();

        const step = yield* scene.press("ArrowDown");
        expect(step.defaultPrevented).toBe(true);
        yield* scene.expect(role("link", { name: "Nuit" })).toBeFocused;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("albums scene: the favorites filter reloads the list and explains an empty one", async () => {
  const albums = vi.spyOn(api.library, "albums").mockImplementation((query) => {
    const items = query?.favorite === true ? [] : [album];
    return Promise.resolve({ items, total: items.length, limit: 60, offset: 0 });
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(AlbumsPage({ search: () => ({}) }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        const favorites = role("button", { name: "Favoris" });
        yield* scene.expect(favorites).toHaveAttribute("aria-pressed", "false");
        yield* scene.click(favorites);
        expect(albums).toHaveBeenLastCalledWith(expect.objectContaining({ favorite: true }));
        yield* scene.expect(favorites).toHaveAttribute("aria-pressed", "true");
        yield* scene.expect(text(/Aucun album favori/)).toBeVisible;
        yield* scene.click(favorites);
        expect(scene.root.querySelectorAll(".album-tile")).toHaveLength(1);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("artists scene: a favorites link opens on the favorite artists", async () => {
  const listed = vi.spyOn(api.library, "artists").mockResolvedValue({
    items: [artistRow],
    total: 1,
    limit: 60,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ArtistsPage({ search: () => ({ favorite: true }) }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        expect(listed).toHaveBeenCalledWith(expect.objectContaining({ favorite: true }));
        yield* scene
          .expect(role("button", { name: "Favoris" }))
          .toHaveAttribute("aria-pressed", "true");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

const catalogueRouterLayer = Router.layer({
  root: rootRoute,
  pages: [
    Route.page(albumsRoute, (match) => AlbumsPage({ search: match.search })),
    Route.page(artistsRoute, (match) => ArtistsPage({ search: match.search })),
  ],
});

test.each(["/albums", "/artists"])(
  "%s follows the favorites filter of its address while mounted",
  async (path) => {
    const page = { total: 1, limit: 60, offset: 0 };
    vi.spyOn(api.library, "albums").mockResolvedValue({ ...page, items: [album] });
    vi.spyOn(api.library, "artists").mockResolvedValue({ ...page, items: [artistRow] });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* Scene.make(RouterView(), {
            url: `${path}?favorite=true`,
            layers: [QueryClient.layer, toastsLayer, catalogueRouterLayer],
          });
          const favorites = role("button", { name: "Favoris" });
          yield* scene.expect(favorites).toHaveAttribute("aria-pressed", "true");
          yield* scene.navigate(path);
          yield* scene.expect(favorites).toHaveAttribute("aria-pressed", "false");
          yield* scene.click(favorites);
          yield* scene.expectUrl(`${path}?favorite=true`);
          yield* scene.expect(favorites).toHaveAttribute("aria-pressed", "true");
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  },
);

test("album detail scene: renders header meta and album tag panel", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue(emptyTagList);
  vi.spyOn(api.tags, "forAlbum").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.library, "album").mockResolvedValue(albumDetail);
  vi.spyOn(api.library, "annotation").mockResolvedValue({
    targetType: "album",
    targetId: "a1",
    favorite: true,
    rating: 4,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(AlbumDetailPage({ albumId: "a1" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        expect(scene.root.querySelectorAll(".tag-panel")).toHaveLength(1);
        yield* scene.expect(text("Tags de l'album")).toBeVisible;
        yield* scene.expect(text("QB9 · 2020 · 1 piste · 3 min")).toBeVisible;
        yield* scene
          .expect(role("button", { name: "Favori" }))
          .toHaveAttribute("aria-pressed", "true");
        yield* scene.expect(role("group", { name: "Ta note" })).toBeVisible;
        yield* scene
          .expect(role("button", { name: "4 ★" }))
          .toHaveAttribute("aria-pressed", "true");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("album detail scene: a missing album shows the French error", async () => {
  vi.spyOn(api.library, "album").mockRejectedValue(
    new SonarApiError({ status: 404, code: "not_found", detail: "", problem: null }),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(AlbumDetailPage({ albumId: "nope" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Cet album est introuvable.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("artists scene: round generated cover and singular/plural counters", async () => {
  vi.spyOn(api.library, "artists").mockResolvedValue({
    items: [artistRow],
    total: 1,
    limit: 60,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ArtistsPage({ search: () => ({}) }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        const tile = scene.root.querySelector(".artist-tile");
        expect(tile?.getAttribute("href")).toBe("/artists/ar1");
        yield* scene.expect(text("1 album · 3 pistes")).toBeVisible;
        expect(scene.root.querySelector(".cover--circle.cover--generated")).not.toBeNull();

        const step = yield* scene.press("ArrowDown");
        expect(step.defaultPrevented).toBe(true);
        yield* scene.expect(role("link", { name: /QB9/ })).toBeFocused;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("discover scene: form, acquire buttons and request rows", async () => {
  vi.spyOn(api.acquisition, "list").mockResolvedValue({
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });
  vi.spyOn(api.discovery, "search").mockResolvedValue({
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
    total: 1,
    limit: 25,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(DiscoverPage({ scope: null }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.type(label("Rechercher chez un fournisseur"), "nuit");
        yield* scene.click(role("button", { name: "Chercher" }));
        yield* scene.expect(role("button", { name: "Chercher" })).toBeVisible;
        yield* scene.expect(role("button", { name: "Ajouter Nuit à ta bibliothèque" })).toBeVisible;
        yield* scene.expect(text("Demandes récentes")).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
