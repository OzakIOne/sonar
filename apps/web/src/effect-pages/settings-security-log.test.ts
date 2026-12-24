// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts } from "../lib/toast.ts";
import type { SecurityEvent } from "./schemas.ts";
import { SettingsSecurityLog } from "./settings-security-log.ts";

const t = createTranslator("fr");

const makeEvent = (overrides: Partial<typeof SecurityEvent.Type>): typeof SecurityEvent.Type => ({
  id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c21",
  kind: "token_created",
  actor: { kind: "session", tokenId: null, name: null },
  address: "192.0.2.5",
  subject: "Sauvegarde",
  createdAt: new Date(2026, 11, 24, 10, 0).toISOString(),
  seenAt: null,
  ...overrides,
});

const mountPanel = Effect.suspend(() =>
  Scene.make(SettingsSecurityLog(), { layers: [QueryClient.layer, Toasts.layer] }),
);

afterEach(() => {
  vi.restoreAllMocks();
});

test("lists events newest first, loads the next page and never shows a duplicate", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const first = makeEvent({});
        const second = makeEvent({
          id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c22",
          kind: "password_changed",
          subject: null,
          createdAt: new Date(2026, 11, 23, 9, 0).toISOString(),
        });
        const third = makeEvent({
          id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c23",
          kind: "token_new_address",
          actor: { kind: "api_token", tokenId: "t1", name: "Robot" },
          subject: "Robot",
          address: "198.51.100.7",
          createdAt: new Date(2026, 11, 22, 8, 0).toISOString(),
        });
        const events = vi
          .spyOn(api.security, "events")
          .mockResolvedValueOnce({ items: [first, second], total: 3, limit: 20, offset: 0 })
          .mockResolvedValueOnce({ items: [second, third], total: 3, limit: 20, offset: 2 });

        const scene = yield* mountPanel;
        yield* scene.expect(
          text(
            /Jeton « Sauvegarde » créé, par une session, depuis 192\.0\.2\.5, le 24 déc\. 2026, \d{2}:\d{2}\./u,
          ),
        ).toBeVisible;
        yield* scene.expect(
          text(/Mot de passe changé, par une session, depuis 192\.0\.2\.5, le 23 déc\. 2026/u),
        ).toBeVisible;
        expect(scene.root.querySelectorAll("li")).toHaveLength(2);

        yield* scene.click(role("button", { name: t("settings.security.logLoadMore") }));
        expect(events).toHaveBeenNthCalledWith(1, { limit: 20, offset: 0 });
        expect(events).toHaveBeenNthCalledWith(2, { limit: 20, offset: 2 });
        yield* scene.expect(
          text(
            /Nouvelle adresse pour le jeton « Robot », par le jeton « Robot », depuis 198\.51\.100\.7/u,
          ),
        ).toBeVisible;
        expect(scene.root.querySelectorAll("li")).toHaveLength(3);
        yield* scene.expect(role("button", { name: t("settings.security.logLoadMore") }))
          .toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("shows empty and error states and retries", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.security, "events").mockResolvedValueOnce({
          items: [],
          total: 0,
          limit: 20,
          offset: 0,
        });
        const empty = yield* mountPanel;
        yield* empty.expect(text(t("settings.security.logEmpty"))).toBeVisible;
        yield* empty.expect(role("button", { name: t("settings.security.logLoadMore") }))
          .toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.security, "events")
          .mockRejectedValueOnce(
            new SonarApiError({ status: 500, code: "internal", detail: "boom", problem: null }),
          )
          .mockResolvedValue({
            items: [makeEvent({})],
            total: 1,
            limit: 20,
            offset: 0,
          });
        const scene = yield* mountPanel;
        yield* scene.expect(text(t("settings.security.logLoadFailed"))).toBeVisible;
        yield* scene.click(role("button", { name: t("error.retry") }));
        yield* scene.expect(text(/Jeton « Sauvegarde » créé/u)).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
