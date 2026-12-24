// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts } from "../lib/toast.ts";
import type { ApiTokenList } from "./schemas.ts";
import { SettingsApiTokens } from "./settings-api-tokens.ts";
import { SettingsSecurityBanner } from "./settings-security-alerts.ts";
import { SettingsSecurityLog } from "./settings-security-log.ts";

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

test("warns before creating a token with full access, asks for password and labels it", async () => {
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
        const passwordField = label(t("settings.apiTokens.password"));
        yield* scene.expect(role("note")).toBeAbsent;
        yield* scene.expect(passwordField).toBeAbsent;
        yield* scene.type(label(t("settings.apiTokens.name")), "Robot");
        yield* scene.select(label(t("settings.apiTokens.scope")), "full");
        yield* scene.expect(role("note")).toHaveText(t("settings.apiTokens.fullWarning"));
        yield* scene.expect(passwordField).toHaveAttribute("type", "password");
        yield* scene.expect(passwordField).toHaveAttribute("autocomplete", "current-password");
        yield* scene.type(passwordField, "correct horse");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        expect(create).toHaveBeenCalledWith({
          name: "Robot",
          scope: "full",
          expiresInDays: 90,
          currentPassword: "correct horse",
        });
        yield* scene.expect(
          role("button", { name: t("settings.apiTokens.revokeNamed", { name: "Robot" }) }),
        ).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("requires the current password, clears it after each try and shows password errors", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [] });
        const create = vi
          .spyOn(api.apiTokens, "create")
          .mockRejectedValueOnce(
            new SonarApiError({
              status: 401,
              code: "invalid_credentials",
              detail: "Wrong password",
              problem: null,
            }),
          )
          .mockRejectedValueOnce(
            new SonarApiError({
              status: 429,
              code: "rate_limited",
              detail: "Too many attempts",
              problem: null,
            }),
          );

        const scene = yield* mountPanel;
        yield* scene.type(label(t("settings.apiTokens.name")), "Robot");
        yield* scene.select(label(t("settings.apiTokens.scope")), "full");
        const passwordField = label(t("settings.apiTokens.password"));
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        expect(create).not.toHaveBeenCalled();
        yield* scene.expect(role("alert")).toHaveText(t("settings.apiTokens.passwordRequired"));
        yield* scene.expect(passwordField).toHaveValue("");

        yield* scene.type(passwordField, "wrong");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        expect(create).toHaveBeenCalledTimes(1);
        yield* scene.expect(role("alert")).toHaveText(t("settings.apiTokens.passwordWrong"));
        yield* scene.expect(passwordField).toHaveValue("");

        yield* scene.type(passwordField, "again");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        expect(create).toHaveBeenCalledTimes(2);
        yield* scene.expect(role("alert")).toHaveText(t("settings.apiTokens.passwordTooMany"));
        yield* scene.expect(passwordField).toHaveValue("");

        yield* scene.type(passwordField, "stale");
        yield* scene.select(label(t("settings.apiTokens.scope")), "read");
        yield* scene.expect(passwordField).toBeAbsent;
        yield* scene.select(label(t("settings.apiTokens.scope")), "full");
        yield* scene.expect(passwordField).toHaveValue("");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("parses allowed networks from lines and commas and sends them", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [] });
        const create = vi
          .spyOn(api.apiTokens, "create")
          .mockResolvedValue({ apiToken: backup, token: secret });

        const scene = yield* mountPanel;
        const networksField = label(t("settings.apiTokens.networks"));
        yield* scene.expect(text(t("settings.apiTokens.networksHelp"))).toBeVisible;
        yield* scene
          .expect(networksField)
          .toHaveAttribute("placeholder", t("settings.apiTokens.networksPlaceholder"));
        yield* scene.type(label(t("settings.apiTokens.name")), "Passerelle");
        yield* scene.type(networksField, " 192.0.2.0/24, 198.51.100.7\n192.0.2.10 ");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        expect(create).toHaveBeenCalledWith({
          name: "Passerelle",
          scope: "read",
          expiresInDays: 90,
          allowedNetworks: ["192.0.2.0/24", "198.51.100.7", "192.0.2.10"],
        });
        yield* scene.expect(networksField).toHaveValue("");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("shows the network limit and the 422 message next to the networks field", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [] });
        const create = vi.spyOn(api.apiTokens, "create").mockRejectedValueOnce(
          new SonarApiError({
            status: 422,
            code: "invalid_body",
            detail: "Invalid API token",
            problem: null,
          }),
        );

        const scene = yield* mountPanel;
        const networksField = label(t("settings.apiTokens.networks"));
        yield* scene.type(label(t("settings.apiTokens.name")), "Passerelle");
        yield* scene.type(networksField, "not-a-net");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        yield* scene.expect(role("alert")).toHaveText(t("settings.apiTokens.networksInvalid"));
        yield* scene.expect(networksField).toHaveAttribute("aria-invalid", "true");
        yield* scene
          .expect(networksField)
          .toHaveAttribute("aria-describedby", "api-token-networks-help api-token-networks-error");

        const tooMany = Array.from({ length: 21 }, (_, index) => `192.0.2.${index + 1}`).join(", ");
        yield* scene.type(networksField, tooMany);
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        expect(create).toHaveBeenCalledTimes(1);
        yield* scene.expect(role("alert")).toHaveText(t("settings.apiTokens.networksTooMany"));
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("shows last address, networks and origins, and counts descendants before revoking", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const parent = {
          ...backup,
          id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c22",
          name: "Parent",
          allowedNetworks: ["192.0.2.0/24"],
          lastUsedAt: "2026-01-02T12:00:00Z",
          lastUsedAddress: "192.0.2.5",
        };
        const child = {
          ...backup,
          id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c23",
          name: "Enfant",
          parentId: parent.id,
        };
        const grandchild = {
          ...backup,
          id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c24",
          name: "Petit-enfant",
          parentId: child.id,
        };
        const serverToken = {
          ...backup,
          id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c25",
          name: "Script serveur",
          fromServerKey: true,
        };
        vi.spyOn(api.apiTokens, "list").mockResolvedValue({
          items: [parent, child, grandchild, serverToken],
        });
        const revoke = vi.spyOn(api.apiTokens, "revoke").mockResolvedValue(undefined);

        const scene = yield* mountPanel;
        yield* scene.expect(
          text(
            t("settings.apiTokens.lastUsedWithAddress", {
              date: "2 janv. 2026",
              address: "192.0.2.5",
            }),
          ),
        ).toBeVisible;
        yield* scene.expect(
          text(t("settings.apiTokens.networksLabel", { networks: "192.0.2.0/24" })),
        ).toBeVisible;
        const anyNetwork = t("settings.apiTokens.networksLabel", {
          networks: t("settings.apiTokens.networksAll"),
        });
        yield* scene.expect(text(anyNetwork)).toHaveTexts([anyNetwork, anyNetwork, anyNetwork]);
        yield* scene.expect(text(t("settings.apiTokens.originParent", { name: "Parent" })))
          .toBeVisible;
        yield* scene.expect(text(t("settings.apiTokens.originServerKey"))).toBeVisible;

        yield* scene.click(
          role("button", { name: t("settings.apiTokens.revokeNamed", { name: "Parent" }) }),
        );
        yield* scene.expect(
          text(t("settings.apiTokens.revokeDescriptionWithChildrenMany", { count: "2" })),
        ).toBeVisible;
        yield* scene.click(role("button", { name: t("settings.apiTokens.confirmRevoke") }));
        expect(revoke).toHaveBeenCalledWith(parent.id);

        yield* scene.click(
          role("button", { name: t("settings.apiTokens.revokeNamed", { name: "Enfant" }) }),
        );
        yield* scene.expect(text(t("settings.apiTokens.revokeDescriptionWithChildrenOne")))
          .toBeVisible;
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

test("refreshes the security log and alerts after creating and revoking a token", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.apiTokens, "list")
          .mockResolvedValueOnce({ items: [] })
          .mockResolvedValueOnce({ items: [backup] })
          .mockResolvedValue({ items: [] });
        vi.spyOn(api.apiTokens, "create").mockResolvedValue({ apiToken: backup, token: secret });
        const revoke = vi.spyOn(api.apiTokens, "revoke").mockResolvedValue(undefined);
        const events = vi.spyOn(api.security, "events").mockResolvedValue({
          items: [],
          total: 0,
          limit: 20,
          offset: 0,
        });
        const alerts = vi.spyOn(api.security, "alerts").mockResolvedValue({
          events: [],
          expiringTokens: [],
        });

        const scene = yield* Scene.make(
          h.div(SettingsApiTokens(), SettingsSecurityBanner(), SettingsSecurityLog()),
          { layers: [QueryClient.layer, Toasts.layer] },
        );
        yield* scene.type(label(t("settings.apiTokens.name")), "Robot");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        yield* scene.expect(text(secret)).toBeVisible;
        expect(events).toHaveBeenCalledTimes(2);
        expect(alerts).toHaveBeenCalledTimes(2);

        yield* scene.click(role("button", { name: t("settings.apiTokens.close") }));
        yield* scene.click(
          role("button", { name: t("settings.apiTokens.revokeNamed", { name: backup.name }) }),
        );
        yield* scene.click(role("button", { name: t("settings.apiTokens.confirmRevoke") }));
        expect(revoke).toHaveBeenCalledWith(backup.id);
        yield* scene.expect(text(t("settings.apiTokens.empty"))).toBeVisible;
        expect(events).toHaveBeenCalledTimes(3);
        expect(alerts).toHaveBeenCalledTimes(3);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("an empty name is refused on the name field, even with networks filled in", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [] });
        const create = vi.spyOn(api.apiTokens, "create");
        const scene = yield* Scene.make(SettingsApiTokens(), {
          layers: [QueryClient.layer, Toasts.layer],
        });
        yield* scene.type(label(t("settings.apiTokens.networks")), "10.0.0.0/8");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        yield* scene.expect(text(t("settings.apiTokens.error.name"))).toBeVisible;
        yield* scene
          .expect(label(t("settings.apiTokens.name")))
          .toHaveAttribute("aria-invalid", "true");
        expect(create).not.toHaveBeenCalled();
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
