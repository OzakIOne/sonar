// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import type { SubsonicSettings } from "./schemas.ts";
import { SettingsSubsonic } from "./settings-subsonic.ts";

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

const notConfigured: typeof SubsonicSettings.Type = {
  configured: false,
  username: "owner",
  restPath: "/rest",
  createdAt: null,
};
const configured: typeof SubsonicSettings.Type = {
  ...notConfigured,
  configured: true,
  createdAt: "2026-12-04T10:00:00.000Z",
};
const secret = "abcdefghijklmnopqrstuvwx";

test("settings-subsonic: unconfigured account generates password and copies it", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.subsonic, "settings").mockResolvedValue(notConfigured);
        const rotateSpy = vi.spyOn(api.subsonic, "rotate").mockResolvedValue({
          username: "owner",
          password: secret,
          createdAt: "2026-12-04T10:00:00.000Z",
        });
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText },
          configurable: true,
        });
        const toasts = recordingToasts();

        const scene = yield* Scene.make(SettingsSubsonic(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text(t("settings.subsonic.title"))).toBeVisible;
        yield* scene.expect(text("owner")).toBeVisible;
        yield* scene.expect(text(`${globalThis.location.origin}/sonar-api`)).toBeVisible;
        yield* scene.expect(role("status")).toHaveText(t("settings.subsonic.notConfigured"));
        yield* scene.expect(role("button", { name: t("settings.subsonic.revoke") })).toBeAbsent;

        yield* scene.click(role("button", { name: t("settings.subsonic.generate") }));
        expect(rotateSpy).toHaveBeenCalledTimes(1);
        yield* scene.expect(text(secret)).toBeVisible;
        yield* scene.expect(text(t("settings.subsonic.onceWarning"))).toBeVisible;

        yield* scene.click(role("button", { name: t("settings.subsonic.copy") }));
        expect(writeText).toHaveBeenCalledWith(secret);
        expect(toasts.shown).toEqual([
          { message: t("settings.subsonic.generated"), tone: "success" },
          { message: t("settings.subsonic.copied"), tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-subsonic: regenerating and revoking ask for confirmation", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.subsonic, "settings")
          .mockResolvedValueOnce(configured)
          .mockResolvedValueOnce(configured)
          .mockResolvedValue(notConfigured);
        const rotateSpy = vi.spyOn(api.subsonic, "rotate").mockResolvedValue({
          username: "owner",
          password: secret,
          createdAt: "2026-12-04T10:00:00.000Z",
        });
        const revokeSpy = vi.spyOn(api.subsonic, "revoke").mockResolvedValue(undefined);
        const toasts = recordingToasts();

        const scene = yield* Scene.make(SettingsSubsonic(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(role("status")).toHaveText(/^Généré le 4 déc\. 2026, \d{2}:00$/);

        yield* scene.click(role("button", { name: t("settings.subsonic.regenerate") }));
        expect(rotateSpy).not.toHaveBeenCalled();
        yield* scene.expect(text(t("settings.subsonic.regenerateTitle"))).toBeVisible;

        yield* scene.click(role("button", { name: t("settings.subsonic.confirmRegenerate") }));
        expect(rotateSpy).toHaveBeenCalledTimes(1);
        yield* scene.expect(text(secret)).toBeVisible;

        yield* scene.click(role("button", { name: t("settings.subsonic.revoke") }));
        expect(revokeSpy).not.toHaveBeenCalled();
        yield* scene.expect(text(t("settings.subsonic.revokeTitle"))).toBeVisible;

        yield* scene.click(role("button", { name: t("settings.subsonic.confirmRevoke") }));
        expect(revokeSpy).toHaveBeenCalledTimes(1);
        yield* scene.expect(text(secret)).toBeAbsent;
        yield* scene.expect(role("status")).toHaveText(t("settings.subsonic.notConfigured"));

        expect(toasts.shown).toEqual([
          { message: t("settings.subsonic.generated"), tone: "success" },
          { message: t("settings.subsonic.revoked"), tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-subsonic: failed load offers retry and failed rotate shows danger toast", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.subsonic, "settings")
          .mockRejectedValueOnce(
            new SonarApiError({ status: 500, code: "internal", detail: "boom", problem: {} }),
          )
          .mockResolvedValue(notConfigured);
        vi.spyOn(api.subsonic, "rotate").mockRejectedValue(
          new SonarApiError({ status: 500, code: "internal", detail: "boom", problem: {} }),
        );
        const toasts = recordingToasts();

        const scene = yield* Scene.make(SettingsSubsonic(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text(t("settings.subsonic.loadFailed"))).toBeVisible;
        yield* scene.click(role("button", { name: "Réessayer" }));
        yield* scene.expect(role("status")).toHaveText(t("settings.subsonic.notConfigured"));

        yield* scene.click(role("button", { name: t("settings.subsonic.generate") }));
        expect(toasts.shown).toEqual([
          { message: t("settings.subsonic.generateFailed"), tone: "danger" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
