// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { Recommendations } from "./recommendations.ts";

const scope = { userId: "user-1", version: 1 };

const track = {
  id: "00000000-0000-7000-8000-000000000100",
  title: "Nuit Blanche",
  artistNames: ["QB9"],
  coverId: null,
  durationMs: 200_000,
  basis: "collaborative_filtering" as const,
  seed: null,
};

afterEach(() => {
  vi.restoreAllMocks();
});

test("recommendations: lists tracks with the source of each suggestion", async () => {
  const listSpy = vi.spyOn(api.recommendations, "list").mockResolvedValue({
    state: "ready",
    sources: ["collaborative_filtering", "similar_recording"],
    items: [
      track,
      {
        id: "00000000-0000-7000-8000-000000000101",
        title: "Cendre",
        artistNames: ["Noir Désir"],
        coverId: null,
        durationMs: 180_000,
        basis: "similar_recording",
        seed: { trackId: track.id, title: track.title },
      },
    ],
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(Recommendations(scope), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Recommandé pour toi")).toBeVisible;
        yield* scene.expect(text("Nuit Blanche")).toBeVisible;
        yield* scene.expect(text("Cendre")).toBeVisible;
        yield* scene.expect(text("Recommandé par ListenBrainz")).toBeVisible;
        yield* scene.expect(text("Proche de « Nuit Blanche »")).toBeVisible;
        yield* scene.expect(role("button", { name: "Lire les recommandations" })).toBeVisible;
        yield* scene.expect(role("button", { name: "Enregistrer en playlist" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );

  expect(listSpy).toHaveBeenCalledTimes(1);
  expect(listSpy).toHaveBeenCalledWith({ limit: 30 }, expect.anything());
});

test("recommendations: explains an empty selection per reason", async () => {
  vi.spyOn(api.recommendations, "list").mockResolvedValue({
    state: "empty",
    reason: "no_signal",
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(Recommendations(scope), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(
          text(
            "Lie ton compte ListenBrainz et écoute quelques morceaux pour obtenir des recommandations.",
          ),
        ).toBeVisible;
        yield* scene
          .expect(role("link", { name: "Configurer ListenBrainz" }))
          .toHaveAttribute("href", "/settings");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("recommendations: a disabled server says so", async () => {
  vi.spyOn(api.recommendations, "list").mockResolvedValue({
    state: "empty",
    reason: "disabled",
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(Recommendations(scope), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Ce serveur a désactivé les recommandations externes."))
          .toBeVisible;
        expect(scene.root.querySelector('a[href="/settings"]')).toBeNull();
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("recommendations: a failure offers a retry", async () => {
  vi.spyOn(api.recommendations, "list").mockRejectedValue(new Error("boom"));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(Recommendations(scope), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Impossible de charger les recommandations.")).toBeVisible;
        yield* scene.expect(role("button", { name: "Réessayer" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
