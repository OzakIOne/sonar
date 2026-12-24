// @vitest-environment happy-dom
import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import type { IntegrationsStatus } from "./schemas.ts";
import { SettingsIntegrations } from "./settings-integrations.ts";

const t = createTranslator("fr");

afterEach(() => {
  vi.restoreAllMocks();
});

const connected: typeof IntegrationsStatus.Type = {
  lidarr: {
    state: "ok",
    url: "http://lidarr.lan:8686/",
    version: "3.1.6.4877",
    rootFolder: "/music",
    detail: null,
  },
  lastfm: { configured: false },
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
    ).pipe(Effect.provide(TestClock.layer())),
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
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
