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
import type { IntegrationsStatus } from "./schemas.ts";
import { SettingsIntegrations } from "./settings-integrations.ts";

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

const connected: typeof IntegrationsStatus.Type = {
  lidarr: {
    state: "ok",
    url: "http://lidarr.lan:8686/",
    version: "3.1.6.4877",
    rootFolder: "/music",
    detail: null,
    pinned: false,
  },
  lastfm: { configured: false, pinned: false },
};

test("settings-integrations: shows Lidarr details and how to configure Last.fm", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockResolvedValue(connected);
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.expect(text(t("settings.integrations.ok"))).toBeVisible;
        yield* scene.expect(text("http://lidarr.lan:8686/")).toBeVisible;
        yield* scene.expect(text("3.1.6.4877")).toBeVisible;
        yield* scene.expect(text("/music")).toBeVisible;
        yield* scene.expect(text(t("settings.integrations.lastfmSetup"))).toBeVisible;
        yield* scene.expect(text(t("settings.integrations.lidarrSetup"))).toBeAbsent;
      }),
    ).pipe(Effect.provide([TestClock.layer(), recordingToasts().layer])),
  );
});

test("settings-integrations: rechecks an unreachable Lidarr on demand", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const status = vi
          .spyOn(api.integrations, "status")
          .mockResolvedValueOnce({
            ...connected,
            lidarr: {
              ...connected.lidarr,
              state: "unreachable",
              version: null,
              rootFolder: null,
              detail: "Lidarr returned HTTP 401",
            },
          })
          .mockResolvedValue(connected);
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.expect(text(t("settings.integrations.unreachable"))).toBeVisible;
        yield* scene.expect(text("Lidarr returned HTTP 401")).toBeVisible;
        yield* scene.click(role("button", { name: t("settings.integrations.recheck") }));
        yield* scene.expect(text(t("settings.integrations.ok"))).toBeVisible;
        expect(status).toHaveBeenCalledTimes(2);
      }),
    ).pipe(Effect.provide([TestClock.layer(), recordingToasts().layer])),
  );
});

test("settings-integrations: saves Lidarr typed in the form without echoing the key", async () => {
  const toasts = recordingToasts();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockResolvedValue({
          lidarr: {
            state: "unconfigured",
            url: null,
            version: null,
            rootFolder: null,
            detail: null,
            pinned: false,
          },
          lastfm: { configured: true, pinned: true },
        });
        const update = vi
          .spyOn(api.integrations, "updateLidarr")
          .mockResolvedValue({ ...connected, lastfm: { configured: true, pinned: true } });
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.type(label(t("settings.integrations.url")), "http://lidarr.lan:8686");
        yield* scene.type(label(t("settings.integrations.apiKey")), "typed-key");
        yield* scene.click(role("button", { name: t("settings.integrations.save") }));
        yield* scene.expect(role("button", { name: t("settings.integrations.save") })).toBeVisible;

        expect(update).toHaveBeenCalledWith({
          url: "http://lidarr.lan:8686",
          apiKey: "typed-key",
          rootFolder: "",
        });
        expect(toasts.shown.map((toast) => toast.message)).toContain(
          t("settings.integrations.saved"),
        );
        yield* scene.expect(text(t("settings.integrations.pinned"))).toBeVisible;
        yield* scene.expect(label(t("settings.integrations.sharedSecret"))).toBeAbsent;
      }),
    ).pipe(Effect.provide([TestClock.layer(), toasts.layer])),
  );
});

test("settings-integrations: shows a calm unavailable notice when the server returns 404", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockRejectedValue(
          new SonarApiError({ status: 404, code: "not_found", detail: "Not found", problem: null }),
        );
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.expect(text(t("settings.unavailableOnServer"))).toBeVisible;
        yield* scene.expect(role("alert")).toBeAbsent;
      }),
    ).pipe(Effect.provide([TestClock.layer(), recordingToasts().layer])),
  );
});
