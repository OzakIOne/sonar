// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts } from "../lib/toast.ts";
import type { ApiToken, SecurityEvent } from "./schemas.ts";
import { SettingsSecurityBanner } from "./settings-security-alerts.ts";
import { ToastRegion } from "./toast-region.ts";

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

const expiringToken: typeof ApiToken.Type = {
  id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c31",
  name: "Rappel",
  scope: "read",
  createdAt: new Date(2026, 10, 1, 10, 0).toISOString(),
  expiresAt: new Date(2026, 11, 27, 12, 0).toISOString(),
  lastUsedAt: null,
  lastUsedAddress: null,
  allowedNetworks: [],
  parentId: null,
  fromServerKey: false,
};

const mountBanner = Effect.suspend(() =>
  Scene.make(SettingsSecurityBanner(), { layers: [QueryClient.layer, Toasts.layer] }),
);

afterEach(() => {
  vi.restoreAllMocks();
});

test("shows unseen events and expiring tokens, then marks events as seen while keeping expiry", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const event = makeEvent({});
        vi.spyOn(api.security, "alerts")
          .mockResolvedValueOnce({ events: [event], expiringTokens: [expiringToken] })
          .mockResolvedValue({ events: [], expiringTokens: [expiringToken] });
        const markSeen = vi.spyOn(api.security, "markSeen").mockResolvedValue(undefined);

        const scene = yield* mountBanner;
        const region = role("status");
        yield* scene.expect(region).toHaveAttribute("aria-live", "polite");
        yield* scene.expect(text(t("settings.security.alertsLabel"))).toBeVisible;
        yield* scene.expect(text(/Jeton « Sauvegarde » créé/u)).toBeVisible;
        const expiring = text(
          t("settings.security.alertExpiring", { name: "Rappel", date: "27 déc. 2026" }),
        );
        yield* scene.expect(expiring).toBeVisible;

        yield* scene.click(role("button", { name: t("settings.security.alertsDismiss") }));
        expect(markSeen).toHaveBeenCalledWith([event.id]);
        yield* scene.expect(text(/Jeton « Sauvegarde » créé/u)).toBeAbsent;
        yield* scene.expect(expiring).toBeVisible;
        yield* scene.expect(role("button", { name: t("settings.security.alertsDismiss") }))
          .toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("marks at most 50 events per call", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const events = Array.from({ length: 51 }, (_, index) =>
          makeEvent({
            id: `event-${String(index)}`,
            subject: `Jeton ${String(index)}`,
          }),
        );
        vi.spyOn(api.security, "alerts").mockResolvedValue({ events, expiringTokens: [] });
        const markSeen = vi.spyOn(api.security, "markSeen").mockResolvedValue(undefined);

        const scene = yield* mountBanner;
        yield* scene.click(role("button", { name: t("settings.security.alertsDismiss") }));
        expect(markSeen).toHaveBeenCalledTimes(2);
        expect(markSeen.mock.calls[0]?.[0]).toHaveLength(50);
        expect(markSeen.mock.calls[1]?.[0]).toHaveLength(1);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("shows nothing when there is no alert", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.security, "alerts").mockResolvedValue({ events: [], expiringTokens: [] });
        const scene = yield* mountBanner;
        yield* scene.expect(text(t("settings.security.alertsLabel"))).toBeAbsent;
        yield* scene.expect(role("status")).toHaveAttribute("aria-live", "polite");
        expect(scene.root.querySelector('[role="status"]')?.textContent).toBe("");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("keeps load errors silent", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.security, "alerts").mockRejectedValue(
          new SonarApiError({ status: 500, code: "internal", detail: "boom", problem: null }),
        );
        const scene = yield* mountBanner;
        yield* scene.expect(text(t("settings.security.alertsLabel"))).toBeAbsent;
        yield* scene.expect(role("alert")).toBeAbsent;
        expect(scene.root.querySelector('[role="status"]')?.textContent).toBe("");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("a failed mark keeps the alert, reads it again and says so", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const alerts = vi
          .spyOn(api.security, "alerts")
          .mockResolvedValue({ events: [makeEvent({})], expiringTokens: [] });
        vi.spyOn(api.security, "markSeen").mockRejectedValue(
          new SonarApiError({ status: 500, code: "internal", detail: "boom", problem: null }),
        );
        const scene = yield* Scene.make(h.div(SettingsSecurityBanner(), ToastRegion()), {
          layers: [QueryClient.layer, Toasts.layer],
        });
        yield* scene.click(role("button", { name: t("settings.security.alertsDismiss") }));
        yield* scene.expect(text(t("settings.security.dismissFailed"))).toBeVisible;
        yield* scene.expect(text(/Jeton « Sauvegarde » créé/u)).toBeVisible;
        expect(alerts).toHaveBeenCalledTimes(2);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
