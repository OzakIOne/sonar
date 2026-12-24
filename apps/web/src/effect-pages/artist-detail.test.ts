// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts, toastsLayer } from "../lib/toast.ts";
import { ArtistDetailPage } from "./artist-detail.ts";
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

const stubTagEditorApis = () => {
  vi.spyOn(api.tags, "list").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.tags, "forArtist").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.library, "annotation").mockResolvedValue({
    targetType: "artist",
    targetId: "ar1",
    favorite: false,
    rating: null,
  });
};

test("artist detail: header stats, most played, grouped discography and related artists", async () => {
  stubTagEditorApis();
  vi.spyOn(api.library, "artistOverview").mockResolvedValue(
    overview({ followed: false, topTracks: true }),
  );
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
        yield* scene.expect(role("heading", { name: "QB9" })).toBeVisible;
        yield* scene.expect(text("2 albums · 3 pistes · 9 min · 4 écoutes")).toBeVisible;
        yield* scene.expect(role("heading", { name: "Les plus écoutés" })).toBeVisible;
        yield* scene.expect(role("heading", { name: "Singles et EP" })).toBeVisible;
        yield* scene.expect(role("heading", { name: "Apparaît sur" })).toBeVisible;
        yield* scene.expect(role("heading", { name: "Compilations" })).toBeAbsent;
        yield* scene
          .expect(role("link", { name: /Voisin/ }))
          .toHaveAttribute("href", "/artists/ar2");
        yield* scene.expect(text("2 tags en commun · écoutés le même jour une fois")).toBeVisible;
        yield* scene
          .expect(role("button", { name: "Suivre" }))
          .toHaveAttribute("aria-pressed", "false");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("artist detail: a followed artist without history shows its tracks", async () => {
  stubTagEditorApis();
  vi.spyOn(api.library, "artistOverview").mockResolvedValue(
    overview({ followed: true, topTracks: false }),
  );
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
        yield* scene.expect(role("heading", { name: "Morceaux" })).toBeVisible;
        yield* scene
          .expect(role("button", { name: "Suivre" }))
          .toHaveAttribute("aria-pressed", "true");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("artist detail: a missing artist shows the not-found state", async () => {
  stubTagEditorApis();
  vi.spyOn(api.library, "artistOverview").mockRejectedValue(
    new SonarApiError({ status: 404, code: "artist_not_found", detail: "", problem: null }),
  );
  vi.spyOn(api.library, "tracks").mockResolvedValue({
    items: [],
    total: 0,
    limit: 200,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ArtistDetailPage({ artistId: "ar1" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Cet artiste est introuvable.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("artist detail: a network failure offers a retry", async () => {
  stubTagEditorApis();
  vi.spyOn(api.library, "artistOverview").mockRejectedValue(
    new SonarApiError({ status: 0, code: "network_error", detail: "", problem: null }),
  );
  vi.spyOn(api.library, "tracks").mockResolvedValue({
    items: [],
    total: 0,
    limit: 200,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ArtistDetailPage({ artistId: "ar1" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Impossible de charger cet artiste.")).toBeVisible;
        yield* scene.expect(role("button", { name: "Réessayer" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("artist detail: an ambiguous Lidarr follow explains that nothing was added", async () => {
  stubTagEditorApis();
  vi.spyOn(api.library, "artistOverview").mockResolvedValue(
    overview({ followed: false, topTracks: true }),
  );
  vi.spyOn(api.library, "tracks").mockResolvedValue({
    items: [track],
    total: 1,
    limit: 200,
    offset: 0,
  });
  vi.spyOn(api.library, "follow").mockResolvedValue({
    artistId: "ar1",
    followedAt: "2026-12-01T00:00:00Z",
    lidarr: "ambiguous",
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ArtistDetailPage({ artistId: "ar1" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        const shown: Array<string> = [];
        yield* scene.run(
          Toasts.use((toasts) =>
            Effect.forkScoped(
              Stream.runForEach(toasts.entries, (entries) =>
                Effect.sync(() => {
                  for (const entry of entries) {
                    if (!shown.includes(entry.message)) shown.push(entry.message);
                  }
                }),
              ),
            ),
          ),
        );
        yield* scene.click(role("button", { name: "Suivre" }));
        expect(shown).toContain(
          "Tu suis QB9, mais plusieurs artistes Lidarr portent ce nom : aucun n'a été ajouté.",
        );
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
