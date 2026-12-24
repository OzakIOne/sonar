// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts, toastsLayer } from "../lib/toast.ts";
import { ApiFailure } from "./queries.ts";
import { isOwnerOnlyFailure, ReleasesPage } from "./releases.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const artist = {
  id: "ar1",
  name: "QB9",
  sortName: "QB9",
  mbid: null,
  imageId: null,
  trackCount: 3,
  albumCount: 1,
  addedAt: "",
};

const follows = {
  items: [{ artist, followedAt: "2026-12-01T00:00:00Z" }],
  total: 1,
  limit: 200,
  offset: 0,
};

const release = (input: {
  readonly providerId: string;
  readonly title: string;
  readonly upcoming: boolean;
  readonly albumId: string | null;
}) => ({
  provider: "lidarr" as const,
  providerId: input.providerId,
  title: input.title,
  releaseType: "album",
  releaseDate: input.upcoming ? "2027-01-15" : "2026-11-20",
  upcoming: input.upcoming,
  artist: { id: "ar1", name: "QB9" },
  owned: input.albumId !== null,
  albumId: input.albumId,
  requestable: input.albumId === null,
  url: `https://musicbrainz.org/release-group/${input.providerId}`,
});

test("releases: upcoming and recent sections, owned link and request button", async () => {
  vi.spyOn(api.library, "follows").mockResolvedValue(follows);
  vi.spyOn(api.library, "followedReleases").mockResolvedValue({
    from: "2026-09-15",
    to: "2027-03-14",
    items: [
      release({ providerId: "next", title: "Demain", upcoming: true, albumId: null }),
      release({ providerId: "owned", title: "Hier", upcoming: false, albumId: "al1" }),
    ],
    artists: [
      { artistId: "ar1", name: "QB9", state: "tracked" },
      { artistId: "ar2", name: "Fantôme", state: "not_found" },
    ],
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ReleasesPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(role("heading", { name: "À venir" })).toBeVisible;
        yield* scene.expect(role("heading", { name: "Sorties récentes" })).toBeVisible;
        yield* scene.expect(role("button", { name: "Demander Demain" })).toBeVisible;
        yield* scene
          .expect(role("link", { name: "Dans la bibliothèque : Hier" }))
          .toHaveAttribute("href", "/albums/al1");
        yield* scene.expect(text("15 janvier 2027")).toBeVisible;
        yield* scene.expect(text("Introuvables : Fantôme")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("releases: without any source the page explains and lists followed artists", async () => {
  vi.spyOn(api.library, "follows").mockResolvedValue(follows);
  vi.spyOn(api.library, "followedReleases").mockRejectedValue(
    new SonarApiError({ status: 503, code: "provider_unavailable", detail: "", problem: null }),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ReleasesPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(
          text(
            "Ce serveur n'a aucune source de sorties qui répond (MusicBrainz ou Lidarr). Tes suivis restent enregistrés.",
          ),
        ).toBeVisible;
        yield* scene.expect(role("link", { name: "QB9" })).toHaveAttribute("href", "/artists/ar1");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("releases: no follow yet shows how to follow an artist", async () => {
  vi.spyOn(api.library, "follows").mockResolvedValue({
    items: [],
    total: 0,
    limit: 200,
    offset: 0,
  });
  vi.spyOn(api.library, "followedReleases").mockResolvedValue({
    from: "2026-09-15",
    to: "2027-03-14",
    items: [],
    artists: [],
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ReleasesPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(
          text("Tu ne suis encore aucun artiste. Ouvre la page d'un artiste et clique sur Suivre."),
        ).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("releases: a member asking for a release learns only the owner can", async () => {
  expect(isOwnerOnlyFailure(new ApiFailure({ code: "forbidden", detail: "", status: 403 }))).toBe(
    true,
  );
  expect(
    isOwnerOnlyFailure(new ApiFailure({ code: "provider_unavailable", detail: "", status: 503 })),
  ).toBe(false);

  vi.spyOn(api.library, "follows").mockResolvedValue(follows);
  vi.spyOn(api.library, "followedReleases").mockResolvedValue({
    from: "2026-09-15",
    to: "2027-03-14",
    items: [release({ providerId: "next", title: "Demain", upcoming: true, albumId: null })],
    artists: [{ artistId: "ar1", name: "QB9", state: "tracked" }],
  });
  vi.spyOn(api.acquisition, "create").mockRejectedValue(
    new SonarApiError({ status: 403, code: "forbidden", detail: "", problem: null }),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ReleasesPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        const shown: Array<{ readonly message: string; readonly tone: string }> = [];
        yield* scene.run(
          Toasts.use((toasts) =>
            Effect.forkScoped(
              Stream.runForEach(toasts.entries, (entries) =>
                Effect.sync(() => {
                  for (const entry of entries) {
                    if (!shown.some((s) => s.message === entry.message)) {
                      shown.push({ message: entry.message, tone: entry.tone });
                    }
                  }
                }),
              ),
            ),
          ),
        );
        yield* scene.click(role("button", { name: "Demander Demain" }));
        expect(shown).toContainEqual({
          message: "Seul le propriétaire du serveur peut demander une sortie.",
          tone: "danger",
        });
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("releases: singles stay hidden until asked, and MusicBrainz entries link out", async () => {
  vi.spyOn(api.library, "follows").mockResolvedValue(follows);
  const base = release({ providerId: "mb", title: "Un jour", upcoming: true, albumId: null });
  vi.spyOn(api.library, "followedReleases").mockResolvedValue({
    from: "2026-09-15",
    to: "2027-03-14",
    items: [
      { ...base, provider: "musicbrainz", releaseDate: "2027", requestable: false },
      release({ providerId: "owned", title: "Hier", upcoming: false, albumId: "al1" }),
      { ...base, providerId: "single", title: "Avant-goût", releaseType: "single" },
    ],
    artists: [{ artistId: "ar1", name: "QB9", state: "tracked" }],
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ReleasesPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene
          .expect(role("link", { name: "Voir sur MusicBrainz : Un jour" }))
          .toHaveAttribute("href", "https://musicbrainz.org/release-group/mb");
        yield* scene.expect(role("link", { name: "Dans la bibliothèque : Hier" })).toBeVisible;
        yield* scene.expect(text("2027")).toBeVisible;
        yield* scene.expect(text("Avant-goût")).toBeAbsent;
        yield* scene.click(role("button", { name: "Singles (1)" }));
        yield* scene.expect(text("Avant-goût")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("releases: a pending artist reloads the page until its releases arrive", async () => {
  vi.spyOn(api.library, "follows").mockResolvedValue(follows);
  const window = { from: "2026-09-15", to: "2027-03-14" };
  const load = vi
    .spyOn(api.library, "followedReleases")
    .mockResolvedValueOnce({
      ...window,
      items: [],
      artists: [{ artistId: "ar1", name: "QB9", state: "pending" }],
    })
    .mockResolvedValue({
      ...window,
      items: [release({ providerId: "next", title: "Demain", upcoming: true, albumId: null })],
      artists: [{ artistId: "ar1", name: "QB9", state: "tracked" }],
    });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ReleasesPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Recherche en cours sur MusicBrainz : QB9")).toBeVisible;
        yield* scene.expect(text("Aucune sortie récente ou à venir pour les artistes que tu suis."))
          .toBeAbsent;
        yield* TestClock.adjust("15 seconds");
        yield* scene.expect(text("Demain")).toBeVisible;
        yield* scene.expect(text("Recherche en cours sur MusicBrainz : QB9")).toBeAbsent;
        yield* TestClock.adjust("60 seconds");
        expect(load).toHaveBeenCalledTimes(2);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
