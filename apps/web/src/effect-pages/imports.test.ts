// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import { ImportsPage } from "./imports.ts";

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

const emptyReports = { items: [], total: 0, limit: 20, offset: 0 };

test("imports: empty history renders instructions, form and empty state", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.importApi, "list").mockResolvedValue(emptyReports);
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ImportsPage(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text("Imports")).toBeVisible;
        yield* scene.expect(text("Importer un export YouTube Music")).toBeVisible;
        yield* scene.expect(label("Chemin du fichier sur le serveur")).toBeVisible;
        yield* scene.expect(role("button", { name: "Importer" })).toBeVisible;
        yield* scene.expect(text("Aucun import pour l'instant.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("imports: populated history renders status chips, source label and stats summary", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.importApi, "list").mockResolvedValue({
          items: [
            {
              id: "00000000-0000-7000-8000-000000000001",
              source: "ytmusic",
              status: "succeeded",
              stats: { playlists: 2, tracks: 15, resolved: 14, skipped: 0 },
              reportId: "00000000-0000-7000-8000-000000000101",
              unresolved: [
                { title: "Inconnu", artist: "Artiste", album: null, reason: "not_found" },
              ],
            },
            {
              id: "00000000-0000-7000-8000-000000000002",
              source: "ytmusic",
              status: "running",
              stats: { playlists: 0, tracks: 0, resolved: 0, skipped: 0 },
              reportId: "00000000-0000-7000-8000-000000000102",
              unresolved: [],
            },
            {
              id: "00000000-0000-7000-8000-000000000003",
              source: "ytmusic",
              status: "failed",
              stats: { playlists: 0, tracks: 1, resolved: 1, skipped: 0 },
              reportId: "00000000-0000-7000-8000-000000000103",
              unresolved: [],
            },
          ],
          total: 3,
          limit: 20,
          offset: 0,
        });
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ImportsPage(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text("Aucun import pour l'instant.")).toBeAbsent;
        yield* scene.expect(text("Terminé")).toBeVisible;
        yield* scene.expect(text("En cours")).toBeVisible;
        yield* scene.expect(text("Échec")).toBeVisible;
        expect(scene.root.querySelectorAll('[data-kind="gen"]').length).toBe(1);
        expect(scene.root.querySelectorAll('[data-kind="ctx"]').length).toBe(2);
        yield* scene.expect(text("2 playlists · 15 pistes · 14 retrouvés · 1 introuvable"))
          .toBeVisible;
        yield* scene.expect(text("1 piste · 1 retrouvé")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("imports: load failure shows French error and retry reloads", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.importApi, "list")
          .mockRejectedValueOnce(
            new SonarApiError({ status: 0, code: "network_error", detail: "down", problem: {} }),
          )
          .mockResolvedValue(emptyReports);
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ImportsPage(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text("Impossible de charger l'historique.")).toBeVisible;
        yield* scene.click(role("button", { name: "Réessayer" }));
        yield* scene.expect(text("Aucun import pour l'instant.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("imports: blank submit shows field validation error and typing clears it", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.importApi, "list").mockResolvedValue(emptyReports);
        const startSpy = vi.spyOn(api.importApi, "ytmusic");
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ImportsPage(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.type(label("Chemin du fichier sur le serveur"), "   ");
        yield* scene.click(role("button", { name: "Importer" }));
        expect(startSpy).not.toHaveBeenCalled();
        yield* scene.expect(text("Indique le chemin du fichier.")).toBeVisible;
        yield* scene
          .expect(label("Chemin du fichier sur le serveur"))
          .toHaveAttribute("aria-invalid", "true");

        yield* scene.type(label("Chemin du fichier sur le serveur"), "/srv/imports/yt.json");
        yield* scene.expect(text("Indique le chemin du fichier.")).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("imports: valid submit trims path, starts import, watches completion and shows toasts", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.importApi, "list").mockResolvedValue(emptyReports);
        const startSpy = vi
          .spyOn(api.importApi, "ytmusic")
          .mockResolvedValue({ importId: "imp-42", jobId: "job-42" });
        const getSpy = vi.spyOn(api.importApi, "get").mockResolvedValue({
          id: "imp-42",
          source: "ytmusic",
          status: "succeeded",
          stats: { playlists: 1, tracks: 2, resolved: 2, skipped: 0 },
          reportId: "rep-42",
          unresolved: [],
        });
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ImportsPage(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.type(label("Chemin du fichier sur le serveur"), "  /srv/imports/yt.json  ");
        yield* scene.click(role("button", { name: "Importer" }));

        expect(startSpy).toHaveBeenCalledWith({ takeoutPath: "/srv/imports/yt.json" });
        expect(getSpy).toHaveBeenCalledWith("imp-42");
        yield* scene.expect(label("Chemin du fichier sur le serveur")).toHaveValue("");
        expect(toasts.shown).toEqual([
          { message: "Import lancé.", tone: "neutral" },
          { message: "Import terminé.", tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("imports: failed start surfaces specific error alert", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.importApi, "list").mockResolvedValue(emptyReports);
        vi.spyOn(api.importApi, "ytmusic").mockRejectedValue(
          new SonarApiError({
            status: 404,
            code: "import_source_missing",
            detail: "missing",
            problem: {},
          }),
        );
        const toasts = recordingToasts();

        const scene = yield* Scene.make(ImportsPage(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.type(label("Chemin du fichier sur le serveur"), "/bad/path.json");
        yield* scene.click(role("button", { name: "Importer" }));
        yield* scene
          .expect(role("alert"))
          .toHaveText("Fichier introuvable sur le serveur. Vérifie le chemin.");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
