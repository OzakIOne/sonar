// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { role, Scene, text } from "sigil/test";
import { expect, test, vi } from "vitest";
import { t } from "../lib/locale.ts";
import { AccountMenu } from "./account-menu.ts";
import { ServerSwitcher } from "./server-switcher.ts";
import { h } from "sigil/dom";

test("AccountMenu: shows username, settings link and sign out when signed in", async () => {
  const onSignOut = vi.fn();

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(
          AccountMenu({ user: () => ({ username: "alice" }), onSignOut }),
        );
        const trigger = role("button", { name: t("nav.accountMenu") });
        yield* scene.expect(trigger).toHaveAttribute("aria-expanded", "false");

        yield* scene.click(trigger);
        yield* scene.expect(trigger).toHaveAttribute("aria-expanded", "true");
        yield* scene.expect(text("alice")).toBeVisible;
        yield* scene
          .expect(role("menuitem", { name: t("nav.settings") }))
          .toHaveAttribute("href", "/settings");

        yield* scene.click(role("menuitem", { name: t("auth.signOut") }));
        expect(onSignOut).toHaveBeenCalledTimes(1);
        yield* scene.expect(trigger).toHaveAttribute("aria-expanded", "false");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("AccountMenu: shows sign in when signed out and closes on Escape", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(AccountMenu({ user: () => null, onSignOut: vi.fn() }));
        const trigger = role("button", { name: t("nav.accountMenu") });

        yield* scene.click(trigger);
        yield* scene
          .expect(role("menuitem", { name: t("auth.signIn") }))
          .toHaveAttribute("href", "/login");

        yield* scene.press("Escape");
        yield* scene.expect(trigger).toHaveAttribute("aria-expanded", "false");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("AccountMenu: opens the server switcher dialog from the menu", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(
          h.div(
            AccountMenu({ user: () => ({ username: "alice" }), onSignOut: vi.fn() }),
            ServerSwitcher({ headless: true }),
          ),
        );
        yield* scene.click(role("button", { name: t("nav.accountMenu") }));
        yield* scene.click(
          role("menuitem", { name: `${t("servers.button")} (${t("servers.local")})` }),
        );
        yield* scene.expect(role("heading", { name: t("servers.title") })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
