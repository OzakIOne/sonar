// @vitest-environment happy-dom
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { offline } from "../lib/offline.ts";
import * as offlineAccess from "../lib/offline-access.ts";
import * as playerLib from "../lib/player.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import { OfflinePage } from "./offline.ts";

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

const trackAlpha = {
  trackId: "t-1",
  title: "Nuit Blanche",
  artist: "QB9",
  albumTitle: "NB",
  durationMs: 210_000,
  sizeBytes: 5 * 1024 * 1024,
  addedAt: "2026-12-04T10:00:00Z",
};

const trackBeta = {
  trackId: "t-2",
  title: "Soleil",
  artist: "DollWog",
  albumTitle: "Matin",
  durationMs: 180_000,
  sizeBytes: 512 * 1024,
  addedAt: "2026-12-04T11:00:00Z",
};

test("offline: empty storage renders empty state with library CTA", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(offline, "list").mockReturnValue([]);
        vi.spyOn(offline, "refresh").mockResolvedValue(undefined);
        vi.spyOn(offline, "changes").mockReturnValue(
          Stream.make({ entries: [], usage: { usage: 0, quota: 0 } }),
        );
        const toasts = recordingToasts();

        const scene = yield* Scene.make(OfflinePage(), { layers: [toasts.layer] });

        yield* scene.expect(text("Hors-ligne")).toBeVisible;
        yield* scene.expect(text("Rien sur cet appareil")).toBeVisible;
        yield* scene
          .expect(role("link", { name: "Aller à la bibliothèque" }))
          .toHaveAttribute("href", "/library");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("offline: populated storage formats usage/quota and lists tracks with actions", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(offline, "list").mockReturnValue([trackAlpha, trackBeta]);
        vi.spyOn(offline, "refresh").mockResolvedValue(undefined);
        vi.spyOn(offline, "changes").mockReturnValue(
          Stream.make({
            entries: [trackAlpha, trackBeta],
            usage: { usage: 5 * 1024 * 1024, quota: 2 * 1024 * 1024 * 1024 },
          }),
        );
        const toasts = recordingToasts();

        const scene = yield* Scene.make(OfflinePage(), { layers: [toasts.layer] });

        yield* scene.expect(text("5 Mo sur 2 Go")).toBeVisible;
        yield* scene.expect(text("Nuit Blanche")).toBeVisible;
        yield* scene.expect(text("QB9 · NB · 5 Mo")).toBeVisible;
        yield* scene.expect(text("Soleil")).toBeVisible;
        yield* scene.expect(text("DollWog · Matin · 512 Ko")).toBeVisible;
        yield* scene.expect(role("button", { name: "Lire Nuit Blanche" })).toBeVisible;
        yield* scene.expect(role("button", { name: "Retirer Nuit Blanche de cet appareil" }))
          .toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("offline: play, remove and refresh invoke offline APIs and surface failure toasts", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(offline, "list").mockReturnValue([trackAlpha]);
        const refreshSpy = vi.spyOn(offline, "refresh").mockResolvedValue(undefined);
        const removeSpy = vi.spyOn(offline, "remove").mockRejectedValue(new Error("remove boom"));
        vi.spyOn(offline, "changes").mockReturnValue(
          Stream.make({
            entries: [trackAlpha],
            usage: { usage: 5 * 1024 * 1024, quota: 0 },
          }),
        );
        const playSpy = vi.spyOn(playerLib, "playOfflineTrack").mockResolvedValue(false);
        const lockedSpy = vi
          .spyOn(offlineAccess, "offlinePlaybackLocked")
          .mockReturnValueOnce(false)
          .mockReturnValueOnce(true);
        const toasts = recordingToasts();

        const scene = yield* Scene.make(OfflinePage(), { layers: [toasts.layer] });

        yield* scene.expect(text("5 Mo utilisés")).toBeVisible;

        yield* scene.click(role("button", { name: "Lire Nuit Blanche" }));
        expect(playSpy).toHaveBeenCalledTimes(1);

        yield* scene.click(role("button", { name: "Lire Nuit Blanche" }));
        expect(playSpy).toHaveBeenCalledTimes(2);
        expect(lockedSpy).toHaveBeenCalledTimes(2);

        yield* scene.click(role("button", { name: "Retirer Nuit Blanche de cet appareil" }));
        expect(removeSpy).toHaveBeenCalledWith("t-1");

        yield* scene.click(role("button", { name: "Actualiser" }));
        expect(refreshSpy).toHaveBeenCalled();

        expect(toasts.shown).toEqual([
          {
            message:
              "Fichier indisponible sur cet appareil. Télécharge-le à nouveau une fois en ligne.",
            tone: "danger",
          },
          {
            message:
              "Reconnecte-toi au compte précédemment déconnecté pour lire les téléchargements.",
            tone: "danger",
          },
          { message: "Impossible de retirer ce morceau.", tone: "danger" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
