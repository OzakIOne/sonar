// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { RouterView } from "sigil/router";
import { role, Scene } from "sigil/test";
import { describe, expect, test } from "vitest";
import { makeAppRouterLayer } from "./app-pages.ts";
import { toastsLayer } from "./lib/toast.ts";

const makeScene = (url: string) =>
  Scene.make(RouterView(), {
    url,
    layers: [QueryClient.layer, toastsLayer, makeAppRouterLayer()],
  });

describe("App shell (sigil)", () => {
  test("renders the login route without the authenticated shell chrome and sets document title", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* makeScene("/login");
          expect(document.title).toBe("Se connecter · sonar");
          yield* scene.expect(role("navigation", { name: "Navigation principale" })).toBeAbsent;
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("renders the authenticated shell navigation and 404 page on unknown route", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* makeScene("/missing");
          expect(document.title).toBe("Page introuvable · sonar");
          yield* scene.expect(role("heading", { name: "Page introuvable" })).toBeVisible;
          yield* scene
            .expect(role("link", { name: "Retour à l'accueil" }))
            .toHaveAttribute("href", "/");
          yield* scene.expect(role("navigation", { name: "Navigation principale" })).toBeVisible;
          yield* scene.expect(role("link", { name: "File d'attente" })).toBeVisible;
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("navigates across routes via sigil Router", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* makeScene("/missing");
          yield* scene.expect(role("navigation", { name: "Navigation principale" })).toBeVisible;

          yield* scene.navigate("/queue");
          yield* scene.expectUrl("/queue");

          yield* scene.navigate("/login");
          yield* scene.expectUrl("/login");
          yield* scene.expect(role("navigation", { name: "Navigation principale" })).toBeAbsent;
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });
  test("follows a plain in-app anchor without reloading the page", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* makeScene("/missing");
          yield* scene.expect(role("navigation", { name: "Navigation principale" })).toBeVisible;
          const anchor = document.createElement("a");
          anchor.href = "/queue";
          document.body.append(anchor);
          const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
          anchor.dispatchEvent(click);
          anchor.remove();

          expect(click.defaultPrevented).toBe(true);
          yield* scene.expectUrl("/queue");
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });
});
