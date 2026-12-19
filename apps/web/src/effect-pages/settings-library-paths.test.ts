// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import type { LibraryPaths } from "./schemas.ts";
import { SettingsLibraryPaths } from "./settings-library-paths.ts";

const t = createTranslator("fr");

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

const editable: typeof LibraryPaths.Type = {
  inboxDir: "/srv/sonar/inbox",
  libraryDir: "/srv/sonar/library",
  folders: [
    { path: "/mnt/f/Musique", available: true, missingTracks: 0 },
    { path: "/mnt/g/Musique", available: false, missingTracks: 12 },
  ],
  pinned: { inboxDir: false, libraryDir: false, folders: false },
};

test("settings-library-paths: lists folders, flags absent disks and saves edits", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.library, "paths").mockResolvedValue(editable);
        const update = vi.spyOn(api.library, "updatePaths").mockResolvedValue(editable);
        const toasts = recordingToasts();

        const scene = yield* Scene.make(SettingsLibraryPaths(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text("/mnt/f/Musique")).toBeVisible;
        yield* scene.expect(
          text(
            `${t("settings.libraryPaths.unavailable")} · ${t("settings.libraryPaths.hiddenMany", { count: "12" })}`,
          ),
        ).toBeVisible;
        yield* scene.expect(text(t("settings.libraryPaths.pinned"))).toBeAbsent;

        yield* scene.click(
          role("button", { name: t("settings.libraryPaths.remove", { path: "/mnt/g/Musique" }) }),
        );
        yield* scene.type(label(t("settings.libraryPaths.newFolder")), "/Volumes/Disque/Musique");
        yield* scene.click(role("button", { name: t("settings.libraryPaths.add") }));
        yield* scene.expect(text("/Volumes/Disque/Musique")).toBeVisible;

        yield* scene.click(role("button", { name: t("settings.libraryPaths.save") }));
        expect(update).toHaveBeenCalledWith({
          inboxDir: "/srv/sonar/inbox",
          libraryDir: "/srv/sonar/library",
          folders: ["/mnt/f/Musique", "/Volumes/Disque/Musique"],
        });
        expect(toasts.shown).toEqual([
          { message: t("settings.libraryPaths.saved"), tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-library-paths: pinned fields are locked and left out of the update", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.library, "paths").mockResolvedValue({
          ...editable,
          pinned: { inboxDir: true, libraryDir: false, folders: true },
        });
        const update = vi.spyOn(api.library, "updatePaths").mockRejectedValue(
          new SonarApiError({
            status: 422,
            code: "path_not_found",
            detail: "dossier introuvable: /srv/sonar/library",
            problem: {},
          }),
        );
        const toasts = recordingToasts();

        const scene = yield* Scene.make(SettingsLibraryPaths(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene
          .expect(label(t("settings.libraryPaths.inbox")))
          .toHaveAttribute("disabled", "");
        yield* scene.expect(role("button", { name: t("settings.libraryPaths.add") })).toBeAbsent;

        yield* scene.click(role("button", { name: t("settings.libraryPaths.save") }));
        expect(update).toHaveBeenCalledWith({ libraryDir: "/srv/sonar/library" });
        expect(toasts.shown).toEqual([
          {
            message: t("settings.libraryPaths.saveFailed", {
              detail: "dossier introuvable: /srv/sonar/library",
            }),
            tone: "danger",
          },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
