// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import { ListeningStats } from "./listening-stats.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const recordingToasts = () => {
  const shown: Array<ToastOptions> = [];
  const layer = Layer.succeed(Toasts, {
    show: (options) =>
      Effect.sync(() => {
        shown.push(options);
        return `toast-${shown.length}`;
      }),
    close: () => Effect.void,
    runAction: () => Effect.void,
    forget: () => Effect.void,
    entries: Stream.empty,
    actionLabels: Stream.empty,
  });
  return { shown, layer };
};

test("listening stats: zero plays hides reset button and last-track rows", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.plugins, "action").mockResolvedValue({
          ok: true,
          result: { plays: 0, lastTitle: null, updatedAt: null },
        });
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ListeningStats(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text("Statistiques d'écoute")).toBeVisible;
        yield* scene.expect(text("Écoutes enregistrées")).toBeVisible;
        yield* scene.expect(text("0")).toBeVisible;
        yield* scene
          .expect(role("link", { name: "Toutes les extensions" }))
          .toHaveAttribute("href", "/plugins");
        yield* scene.expect(role("button", { name: "Remettre à zéro" })).toBeAbsent;
        yield* scene.expect(text("Dernier morceau")).toBeAbsent;
        yield* scene.expect(text("Mise à jour")).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("listening stats: populated summary shows plays, last track and reset action", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.plugins, "action").mockResolvedValue({
          ok: true,
          result: { plays: 42, lastTitle: "Nuit Blanche", updatedAt: "not-a-date" },
        });
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ListeningStats(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text("42")).toBeVisible;
        yield* scene.expect(text("Dernier morceau")).toBeVisible;
        yield* scene.expect(text("Nuit Blanche")).toBeVisible;
        yield* scene.expect(text("Mise à jour")).toBeVisible;
        yield* scene.expect(text("not-a-date")).toBeVisible;
        yield* scene.expect(role("button", { name: "Remettre à zéro" })).toBeEnabled;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("listening stats: reset calls action and shows toast on failure", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const actionSpy = vi
          .spyOn(api.plugins, "action")
          .mockResolvedValueOnce({
            ok: true,
            result: { plays: 10, lastTitle: "Nuit Blanche", updatedAt: "2026-12-04T12:30:00Z" },
          })
          .mockRejectedValueOnce(
            new SonarApiError({ status: 500, code: "internal", detail: "boom", problem: {} }),
          );
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ListeningStats(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.click(role("button", { name: "Remettre à zéro" }));
        expect(actionSpy).toHaveBeenCalledWith({
          pluginId: "listening-stats",
          action: "reset",
        });
        expect(toasts.shown).toEqual([{ message: "Remise à zéro impossible.", tone: "danger" }]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("listening stats: load failure shows error and retry reloads", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.plugins, "action")
          .mockRejectedValueOnce(
            new SonarApiError({ status: 0, code: "network_error", detail: "offline", problem: {} }),
          )
          .mockResolvedValue({
            ok: true,
            result: { plays: 0, lastTitle: null, updatedAt: null },
          });
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ListeningStats(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text("Impossible de charger les statistiques.")).toBeVisible;
        yield* scene.click(role("button", { name: "Réessayer" }));
        yield* scene.expect(text("Écoutes enregistrées")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
