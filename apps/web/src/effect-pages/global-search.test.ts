// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Outlet, Route, Router } from "sigil/router";
import { role, Scene } from "sigil/test";
import { test } from "vitest";
import { homeRoute, libraryRoute, rootRoute } from "../app-route.ts";
import { GlobalSearch } from "./global-search.ts";

const makeRouterLayer = () =>
  Router.layer({
    root: rootRoute,
    pages: [
      Route.page(rootRoute, () => Outlet()),
      Route.page(homeRoute, () => null),
      Route.page(libraryRoute, () => null),
    ],
  });

const searchBox = role("searchbox", { name: "Rechercher dans la bibliothèque" });

test("global search submits the query to the library route", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(GlobalSearch(), {
          url: "/",
          layers: [makeRouterLayer()],
        });

        yield* scene.type(searchBox, "  nuit blanche  ");
        yield* scene.press("Enter", searchBox);
        yield* scene.expectUrl("/library?q=nuit+blanche");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("global search reflects the query of the library URL", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(GlobalSearch(), {
          url: "/library?q=nuit",
          layers: [makeRouterLayer()],
        });

        yield* scene.expect(searchBox).toHaveValue("nuit");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("global search clears its query when leaving the library", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(GlobalSearch(), {
          url: "/library?q=nuit",
          layers: [makeRouterLayer()],
        });

        yield* scene.navigate("/");
        yield* scene.expect(searchBox).toHaveValue("");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
