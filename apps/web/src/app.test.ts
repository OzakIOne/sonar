import { Head, Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing";
import { Story, TestHost } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { describe, expect, test } from "vitest";
import { AppRoute } from "./app-route.ts";
import { App } from "./app.ts";
import { toastsLayer } from "./lib/toast.ts";

const makeLayer = (url: string) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), toastsLayer, TestHost.layer());

describe("App shell (Effect UI)", () => {
  test("renders the login route without the authenticated shell chrome and sets document title", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(App, { route: AppRoute.Login() });
        expect(Story.head(s.current)).toEqual([Head.title("Se connecter · sonar")]);
        s.expect(HtmlLocator.role("navigation", { name: "Navigation principale" })).toBeAbsent();
      }).pipe(Effect.scoped, Effect.provide(makeLayer("/login"))),
    );
  });

  test("renders the authenticated shell navigation and 404 page on NotFound route", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(App, {
          route: AppRoute.NotFound({ params: { "*": "missing" } }),
        });
        expect(Story.head(s.current)).toEqual([Head.title("Page introuvable. · sonar")]);
        s.expect(HtmlLocator.role("navigation", { name: "Navigation principale" })).toExist();
        s.expect(HtmlLocator.role("link", { name: "File d'attente" })).toExist();
      }).pipe(Effect.scoped, Effect.provide(makeLayer("/missing"))),
    );
  });

  test("whole-app HtmlPlay navigates across routes via Router.memory", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, {
          route: AppRoute.NotFound({ params: { "*": "missing" } }),
        });
        yield* TestHost.settle;
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Navigation principale" }))
          .toExist();

        const router = yield* Router.Router;
        yield* router.navigate("/queue");
        yield* TestHost.settle;
        expect(router.location().url).toBe("/queue");

        yield* router.navigate("/login");
        yield* TestHost.settle;
        expect(router.location().url).toBe("/login");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Navigation principale" }))
          .toBeAbsent();
      }).pipe(Effect.scoped, Effect.provide(makeLayer("/missing"))),
    );
  });
});
