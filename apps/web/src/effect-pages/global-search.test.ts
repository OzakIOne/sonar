// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Outlet, Route, Router } from "sigil/router";
import { role, Scene } from "sigil/test";
import { test } from "vitest";
import { homeRoute, rootRoute, searchRoute } from "../app-route.ts";
import { GlobalSearch } from "./global-search.ts";

const makeRouterLayer = () =>
  Router.layer({
    root: rootRoute,
    pages: [
      Route.page(rootRoute, () => Outlet()),
      Route.page(homeRoute, () => null),
      Route.page(searchRoute, () => null),
    ],
  });

const searchBox = role("searchbox", { name: "Rechercher" });

test("global search submits the query to the search page", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(GlobalSearch(), {
          url: "/",
          layers: [makeRouterLayer()],
        });

        yield* scene.type(searchBox, "  nuit blanche  ");
        yield* scene.press("Enter", searchBox);
        yield* scene.expectUrl("/search?q=nuit+blanche");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("global search reflects the query of the search URL", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(GlobalSearch(), {
          url: "/search?q=nuit",
          layers: [makeRouterLayer()],
        });

        yield* scene.expect(searchBox).toHaveValue("nuit");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("global search clears its query when leaving the search page", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(GlobalSearch(), {
          url: "/search?q=nuit",
          layers: [makeRouterLayer()],
        });

        yield* scene.navigate("/");
        yield* scene.expect(searchBox).toHaveValue("");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
