// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect } from "effect";
import { Reactivity } from "effect/reactivity";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { label, role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { DiscoverPage, SearchDiscoverQuery } from "./discover.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

test("discover: empty query shows empty state and resolves without hitting the API", async () => {
  const searchSpy = vi.spyOn(api.discovery, "search");
  vi.spyOn(api.acquisition, "list").mockResolvedValue({
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(DiscoverPage({ scope: null }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Découvrir")).toBeVisible;
        yield* scene.expect(label("Rechercher chez un fournisseur")).toBeVisible;
        yield* scene.expect(
          text(
            "Cherche un titre ou un artiste chez un fournisseur. Rien n'est téléchargé sans ton clic.",
          ),
        ).toBeVisible;
        expect(searchSpy).not.toHaveBeenCalled();
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("discover: SearchDiscoverQuery returns empty items for blank q without network", async () => {
  const searchSpy = vi.spyOn(api.discovery, "search");
  const result = await Effect.runPromise(
    Effect.scoped(
      SearchDiscoverQuery.get({ q: "   " }).pipe(
        Effect.provide(QueryClient.layer),
        Effect.provide(Reactivity.layer),
      ),
    ),
  );
  expect(result).toEqual({ items: [] });
  expect(searchSpy).not.toHaveBeenCalled();
});

test("discover: search failure renders generic error with retry action", async () => {
  vi.spyOn(api.acquisition, "list").mockResolvedValue({
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });
  vi.spyOn(api.discovery, "search").mockRejectedValue(
    new SonarApiError({ status: 502, code: "upstream_failed", detail: "boom", problem: null }),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(DiscoverPage({ scope: null }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.type(label("Rechercher chez un fournisseur"), "daft punk");
        yield* scene.click(role("button", { name: "Chercher" }));
        yield* scene.expect(text("Impossible de charger les données. Réessaie.")).toBeVisible;
        yield* scene.expect(role("button", { name: "Réessayer" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("discover: provider_unavailable shows a plain French message", async () => {
  vi.spyOn(api.acquisition, "list").mockResolvedValue({
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });
  vi.spyOn(api.discovery, "search").mockRejectedValue(
    new SonarApiError({ status: 503, code: "provider_unavailable", detail: "", problem: null }),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(DiscoverPage({ scope: null }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.type(label("Rechercher chez un fournisseur"), "daft punk");
        yield* scene.click(role("button", { name: "Chercher" }));
        yield* scene.expect(text("Aucun fournisseur n'est configuré sur ce serveur.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("discover: whitespace-only submit stays on empty state", async () => {
  const searchSpy = vi.spyOn(api.discovery, "search");
  vi.spyOn(api.acquisition, "list").mockResolvedValue({
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(DiscoverPage({ scope: null }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.type(label("Rechercher chez un fournisseur"), "   ");
        yield* scene.click(role("button", { name: "Chercher" }));
        yield* scene.expect(
          text(
            "Cherche un titre ou un artiste chez un fournisseur. Rien n'est téléchargé sans ton clic.",
          ),
        ).toBeVisible;
        expect(searchSpy).not.toHaveBeenCalled();
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("discover: distinguishes identical providerIds from different providers", async () => {
  vi.spyOn(api.acquisition, "list").mockResolvedValue({
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });
  vi.spyOn(api.discovery, "search").mockResolvedValue({
    items: [
      {
        provider: "qobuz",
        providerId: "42",
        title: "Nuit Qobuz",
        artist: "QB9",
        album: "",
        durationMs: 180_000,
        isrc: null,
        year: null,
        coverUrl: null,
        qualityHint: null,
      },
      {
        provider: "deezer",
        providerId: "42",
        title: "Nuit Deezer",
        artist: "QB9",
        album: "LP",
        durationMs: 180_000,
        isrc: null,
        year: null,
        coverUrl: null,
        qualityHint: null,
      },
    ],
    total: 2,
    limit: 25,
    offset: 0,
  });
  const createSpy = vi.spyOn(api.acquisition, "create").mockResolvedValue({
    requestId: "req1",
    jobId: "job1",
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(DiscoverPage({ scope: null }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.type(label("Rechercher chez un fournisseur"), "nuit");
        yield* scene.click(role("button", { name: "Chercher" }));
        yield* scene.click(role("button", { name: "Ajouter Nuit Deezer à ta bibliothèque" }));
        expect(createSpy).toHaveBeenCalledWith({ provider: "deezer", providerId: "42" });
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
