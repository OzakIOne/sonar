// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, role } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import { SettingsLibrarySection } from "./settings-library-section.ts";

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

const queuedScan = {
  id: "0f0e0d0c-0b0a-4000-8000-000000000001",
  kind: "scan",
  state: "queued",
  progress: 0,
  message: null,
  payload: null,
  result: null,
  createdAt: "2026-12-25T04:00:00Z",
  startedAt: null,
  finishedAt: null,
  errorCode: null,
} as const;

const scanRow = () => SettingsLibrarySection({ visible: () => new Set(["library.scan"] as const) });

test("settings-library-section: the scan button queues a library scan and confirms it", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scan = vi.spyOn(api.library, "scan").mockResolvedValue(queuedScan);
        const toasts = recordingToasts();
        const scene = yield* Scene.make(scanRow(), { layers: [QueryClient.layer, toasts.layer] });

        yield* scene.click(role("button", { name: t("settings.library.scanAction") }));

        expect(scan).toHaveBeenCalledTimes(1);
        expect(toasts.shown).toEqual([
          { message: t("settings.library.scanStarted"), tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-library-section: a refused scan reports the failure", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.library, "scan").mockRejectedValue(
          new SonarApiError({ status: 403, code: "forbidden", detail: "owner only", problem: {} }),
        );
        const toasts = recordingToasts();
        const scene = yield* Scene.make(scanRow(), { layers: [QueryClient.layer, toasts.layer] });

        yield* scene.click(role("button", { name: t("settings.library.scanAction") }));

        expect(toasts.shown).toEqual([
          { message: t("settings.library.scanFailed"), tone: "danger" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
