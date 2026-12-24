// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts } from "../lib/toast.ts";
import type { ApiTokenList } from "./schemas.ts";
import { SettingsApiTokens } from "./settings-api-tokens.ts";

const t = createTranslator("fr");
const secret = "sonar_pat_abcdefghijklmnopqrstuvwxyz";

const backup: (typeof ApiTokenList.Type)["items"][number] = {
  id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c21",
  name: "Sauvegarde",
  scope: "write",
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2026-02-01T12:00:00Z",
  lastUsedAt: null,
  lastUsedAddress: null,
  allowedNetworks: [],
  parentId: null,
  fromServerKey: false,
};

const mountPanel = Effect.suspend(() =>
  Scene.make(SettingsApiTokens(), { layers: [QueryClient.layer, Toasts.layer] }),
);

afterEach(() => {
  vi.restoreAllMocks();
});

test("creates a token with the chosen access and shows its value once", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.apiTokens, "list")
          .mockResolvedValueOnce({ items: [] })
          .mockResolvedValue({ items: [backup] });
        const create = vi
          .spyOn(api.apiTokens, "create")
          .mockResolvedValue({ apiToken: backup, token: secret });
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText },
          configurable: true,
        });

        const scene = yield* mountPanel;
        yield* scene.expect(text(t("settings.apiTokens.empty"))).toBeVisible;
        yield* scene.type(label(t("settings.apiTokens.name")), " Sauvegarde ");
        yield* scene.select(label(t("settings.apiTokens.scope")), "write");
        yield* scene.select(label(t("settings.apiTokens.lifetime")), "never");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));

        expect(create).toHaveBeenCalledWith({
          name: "Sauvegarde",
          scope: "write",
          expiresInDays: null,
        });
        yield* scene.expect(text(secret)).toBeVisible;
        yield* scene.click(role("button", { name: t("settings.apiTokens.copy") }));
        expect(writeText).toHaveBeenCalledWith(secret);
        yield* scene.click(role("button", { name: t("settings.apiTokens.close") }));
        yield* scene.expect(text(secret)).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("warns before creating a token with full access and labels it", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const full = { ...backup, name: "Robot", scope: "full" as const };
        vi.spyOn(api.apiTokens, "list")
          .mockResolvedValueOnce({ items: [] })
          .mockResolvedValue({ items: [full] });
        const create = vi
          .spyOn(api.apiTokens, "create")
          .mockResolvedValue({ apiToken: full, token: secret });

        const scene = yield* mountPanel;
        yield* scene.expect(role("note")).toBeAbsent;
        yield* scene.type(label(t("settings.apiTokens.name")), "Robot");
        yield* scene.select(label(t("settings.apiTokens.scope")), "full");
        yield* scene.expect(role("note")).toHaveText(t("settings.apiTokens.fullWarning"));
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        expect(create).toHaveBeenCalledWith({ name: "Robot", scope: "full", expiresInDays: 90 });
        yield* scene.expect(
          role("button", { name: t("settings.apiTokens.revokeNamed", { name: "Robot" }) }),
        ).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("marks an expired token and revokes it after confirmation", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.apiTokens, "list")
          .mockResolvedValueOnce({ items: [backup] })
          .mockResolvedValue({ items: [] });
        const revoke = vi.spyOn(api.apiTokens, "revoke").mockResolvedValue(undefined);

        const scene = yield* mountPanel;
        yield* scene.expect(text(t("settings.apiTokens.expired", { date: "1 févr. 2026" })))
          .toBeVisible;
        yield* scene.click(
          role("button", { name: t("settings.apiTokens.revokeNamed", { name: "Sauvegarde" }) }),
        );
        expect(revoke).not.toHaveBeenCalled();
        yield* scene.click(role("button", { name: t("settings.apiTokens.confirmRevoke") }));
        expect(revoke).toHaveBeenCalledWith(backup.id);
        yield* scene.expect(text(t("settings.apiTokens.empty"))).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("explains a refused creation and keeps what was typed", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [] });
        vi.spyOn(api.apiTokens, "create").mockRejectedValue(
          new SonarApiError({
            status: 409,
            code: "api_token_limit",
            detail: "Too many tokens",
            problem: null,
          }),
        );

        const scene = yield* mountPanel;
        yield* scene.type(label(t("settings.apiTokens.name")), "Script");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        yield* scene.expect(role("alert")).toHaveText(t("settings.apiTokens.error.limit"));
        yield* scene.expect(label(t("settings.apiTokens.name"))).toHaveValue("Script");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
