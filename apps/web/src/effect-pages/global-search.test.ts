// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Outlet, Route, Router } from "sigil/router";
import { role, Scene } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { homeRoute, rootRoute, searchRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { GlobalSearch } from "./global-search.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const makeRouterLayer = () =>
  Router.layer({
    root: rootRoute,
    pages: [
      Route.page(rootRoute, () => Outlet()),
      Route.page(homeRoute, () => null),
      Route.page(searchRoute, () => null),
    ],
  });

const searchBox = role("combobox", { name: "Rechercher" });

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

test("global search autofills filter keys and tag values on Arrow+Tab, Arrow+Enter and click", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue({
    items: [
      {
        id: "t1",
        facet: "genre",
        slug: "french-house",
        name: "French House",
        color: null,
        hidden: false,
        valueType: "enum",
        parents: [],
        aliases: ["filtered house"],
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "t2",
        facet: "mood",
        slug: "chill",
        name: "Chill",
        color: null,
        hidden: false,
        valueType: "enum",
        parents: [],
        aliases: [],
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    total: 2,
    limit: 200,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(GlobalSearch(), {
          url: "/",
          layers: [makeRouterLayer()],
        });

        yield* scene.type(searchBox, "gen");
        yield* scene.expect(role("listbox", { name: "Suggestions de filtres" })).toBeVisible;
        yield* scene.press("ArrowDown", searchBox);
        yield* scene.press("Tab", searchBox);
        yield* scene.expect(searchBox).toHaveValue("genre:");

        yield* scene.expect(role("option", { name: /French House/ })).toBeVisible;
        yield* scene.click(role("option", { name: /French House/ }));
        yield* scene.expect(searchBox).toHaveValue("genre:french-house ");

        yield* scene.press("ArrowDown", searchBox);
        yield* scene.press("Enter", searchBox);
        expect(scene.root.querySelector("input")?.value).toBe("genre:french-house tag:");

        yield* scene.press("Escape", searchBox);
        yield* scene.expect(role("listbox", { name: "Suggestions de filtres" })).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("global search lets Tab leave the field when no suggestion is highlighted", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(GlobalSearch(), { url: "/", layers: [makeRouterLayer()] });

        yield* scene.click(searchBox);
        yield* scene.expect(role("listbox", { name: "Suggestions de filtres" })).toBeVisible;
        const result = yield* scene.press("Tab", searchBox);
        expect(result.defaultPrevented).toBe(false);
        yield* scene.expect(searchBox).toHaveValue("");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
