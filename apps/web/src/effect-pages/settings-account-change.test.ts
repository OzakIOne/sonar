// @vitest-environment happy-dom
import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { resetSession, signIn } from "../lib/session.ts";
import { Toasts } from "../lib/toast.ts";
import { AccountScope } from "./account-scope.ts";
import { SettingsApiTokens } from "./settings-api-tokens.ts";

const t = createTranslator("fr");
const secret = "sonar_pat_abcdefghijklmnopqrstuvwxyz";
const aliceToken = {
  id: "0190c6f2-7b1e-7a55-8f0e-3b6d8f9a1c21",
  name: "Sauvegarde",
  scope: "write" as const,
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: null,
  lastUsedAt: null,
  lastUsedAddress: null,
  allowedNetworks: [],
  parentId: null,
  fromServerKey: false,
};

const account = (username: string) => ({
  user: {
    id: `u-${username}`,
    username,
    displayName: username,
    role: "owner" as const,
    createdAt: "2026-01-01T00:00:00Z",
    lastSeenAt: null,
    scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
  },
  csrfToken: `csrf-${username}`,
});

afterEach(() => {
  resetSession();
  vi.restoreAllMocks();
});

test("another account sees neither the new token nor the token list of the previous one", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const offline = new Error("offline");
        vi.spyOn(api.appearance, "settings").mockRejectedValue(offline);
        vi.spyOn(api.plugins, "list").mockRejectedValue(offline);
        vi.spyOn(api.library.playback, "registerPlayer").mockRejectedValue(offline);
        vi.spyOn(api.auth, "login")
          .mockResolvedValueOnce(account("alice"))
          .mockResolvedValueOnce(account("bob"));
        vi.spyOn(api.apiTokens, "create").mockResolvedValue({
          apiToken: aliceToken,
          token: secret,
        });
        const list = vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [aliceToken] });

        yield* Effect.promise(() => signIn({ username: "alice", password: "pw" }));
        const scene = yield* Scene.make(AccountScope({ children: () => SettingsApiTokens() }), {
          layers: [QueryClient.layer, Toasts.layer],
        });
        yield* scene.type(label(t("settings.apiTokens.name")), "Sauvegarde");
        yield* scene.click(role("button", { name: t("settings.apiTokens.create") }));
        yield* scene.expect(text(secret)).toBeVisible;

        list.mockResolvedValue({ items: [] });
        yield* scene.run(Effect.promise(() => signIn({ username: "bob", password: "pw" })));
        yield* scene.expect(text(secret)).toBeAbsent;
        yield* scene.expect(text("Sauvegarde")).toBeAbsent;
        yield* scene.expect(label(t("settings.apiTokens.name"))).toHaveValue("");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
