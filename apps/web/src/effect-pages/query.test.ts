// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Route, Router, RouterView } from "sigil/router";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { queryRoute, rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { QueryPage } from "./query.ts";
import { queryFailure } from "./run-query.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const makeTrack = (
  id: string,
  title: string,
  version: "original" | "remix" = "original",
  durationMs = 195_000,
) => ({
  id,
  title,
  albumId: "a1",
  albumTitle: "Album",
  coverId: null,
  artists: [{ id: "ar1", name: "Artiste" }],
  trackNo: 1,
  discNo: null,
  durationMs,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: `/${id}.flac`,
  format: "flac" as const,
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1024,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: [],
  version,
});

const makeResult = (query: string, items: ReadonlyArray<ReturnType<typeof makeTrack>> = []) => ({
  query,
  sort: "title",
  items: [...items],
  total: items.length,
  limit: 100,
  offset: 0,
});

const run = <E>(effect: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestClock.layer())));

const queryRouterLayer = Router.layer({
  root: rootRoute,
  pages: [Route.page(queryRoute, (match) => QueryPage({ query: match.search().query }))],
});

test("typing does not submit until the form is submitted and patches the URL", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.views, "list").mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 });
      const runSpy = vi
        .spyOn(api.views, "run")
        .mockImplementation(({ query }) => Promise.resolve(makeResult(query)));

      const scene = yield* Scene.make(RouterView(), {
        url: "/query",
        layers: [QueryClient.layer, toastsLayer, queryRouterLayer],
      });

      expect(runSpy).toHaveBeenCalledTimes(1);
      expect(runSpy).toHaveBeenLastCalledWith({ query: "sort:title", limit: 100 });

      const input = role("textbox", { name: "Requête" });
      yield* scene.type(input, "genre:rap-fr");
      expect(runSpy).toHaveBeenCalledTimes(1);

      yield* scene.click(role("button", { name: "Lancer" }));
      expect(runSpy).toHaveBeenCalledTimes(2);
      expect(runSpy).toHaveBeenLastCalledWith({ query: "genre:rap-fr", limit: 100 });
      yield* scene.expectUrl("/query?query=genre%3Arap-fr");
    }),
  ));

test("examples and saved views submit their text immediately and patch URL", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.views, "list").mockResolvedValue({
        items: [
          {
            id: "v1",
            ownerId: "o1",
            name: "Pop",
            query: "genre:pop",
            sort: null,
            createdAt: "",
            updatedAt: "",
          },
        ],
        total: 1,
        limit: 50,
        offset: 0,
      });
      const runSpy = vi
        .spyOn(api.views, "run")
        .mockImplementation(({ query }) => Promise.resolve(makeResult(query)));

      const scene = yield* Scene.make(RouterView(), {
        url: "/query",
        layers: [QueryClient.layer, toastsLayer, queryRouterLayer],
      });

      yield* scene.click(role("button", { name: "Énergie ≥ 4" }));
      expect(runSpy).toHaveBeenLastCalledWith({ query: "energie>=4", limit: 100 });
      yield* scene.expectUrl("/query?query=energie%3E%3D4");

      yield* scene.click(role("button", { name: "Ouvrir" }));
      expect(runSpy).toHaveBeenLastCalledWith({ query: "genre:pop", limit: 100 });
      yield* scene.expectUrl("/query?query=genre%3Apop");
    }),
  ));

test("route query param seeds text and blank falls back to sort:title", async () => {
  vi.spyOn(api.views, "list").mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 });
  const runSpy = vi
    .spyOn(api.views, "run")
    .mockImplementation(({ query }) => Promise.resolve(makeResult(query)));

  await run(
    Effect.gen(function* () {
      const seeded = yield* Scene.make(QueryPage({ query: "energie>=4" }), {
        layers: [QueryClient.layer, toastsLayer],
      });
      yield* seeded.expect(role("textbox", { name: "Requête" })).toHaveValue("energie>=4");
      expect(runSpy).toHaveBeenLastCalledWith({ query: "energie>=4", limit: 100 });
    }),
  );

  await run(
    Effect.gen(function* () {
      const blank = yield* Scene.make(QueryPage({ query: "  " }), {
        layers: [QueryClient.layer, toastsLayer],
      });
      yield* blank.expect(role("textbox", { name: "Requête" })).toHaveValue("sort:title");
      expect(runSpy).toHaveBeenLastCalledWith({ query: "sort:title", limit: 100 });
    }),
  );
});

test("saving and removing a view call the API and refresh the list", () =>
  run(
    Effect.gen(function* () {
      const views: Array<{
        id: string;
        ownerId: string;
        name: string;
        query: string;
        sort: string | null;
        createdAt: string;
        updatedAt: string;
      }> = [];
      vi.spyOn(api.views, "list").mockImplementation(() =>
        Promise.resolve({ items: [...views], total: views.length, limit: 50, offset: 0 }),
      );
      vi.spyOn(api.views, "run").mockImplementation(({ query }) =>
        Promise.resolve(makeResult(query)),
      );
      const createSpy = vi.spyOn(api.views, "create").mockImplementation(({ name, query }) => {
        const created = {
          id: "v1",
          ownerId: "o1",
          name,
          query,
          sort: null,
          createdAt: "",
          updatedAt: "",
        };
        views.push(created);
        return Promise.resolve(created);
      });
      const removeSpy = vi.spyOn(api.views, "remove").mockImplementation((id) => {
        const idx = views.findIndex((view) => view.id === id);
        if (idx >= 0) views.splice(idx, 1);
        return Promise.resolve(undefined);
      });

      const scene = yield* Scene.make(QueryPage({ query: "energie>=4" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.type(role("textbox", { name: "Nom de la vue" }), "  Vue  ");
      yield* scene.click(role("button", { name: "Enregistrer la vue" }));
      expect(createSpy).toHaveBeenCalledWith({ name: "Vue", query: "energie>=4" });
      yield* scene.expect(role("textbox", { name: "Nom de la vue" })).toHaveValue("");
      yield* scene.expect(text("Vue")).toBeVisible;

      yield* scene.click(role("button", { name: "Supprimer" }));
      expect(removeSpy).toHaveBeenCalledWith("v1");
      yield* scene.expect(text("Vue")).toBeAbsent;
    }),
  ));

test("invalid query renders inline error with character position and results format duration", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.views, "list").mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 });
      vi.spyOn(api.views, "run").mockImplementation(({ query }) => {
        if (query === "genre:((") {
          return Promise.reject(
            new SonarApiError({
              status: 422,
              code: "invalid_query",
              detail: "Prédicat invalide (position 6)",
              problem: { code: "invalid_query", position: 6 },
            }),
          );
        }
        return Promise.resolve(
          makeResult(query, [makeTrack("t1", "Nuit Blanche", "remix", 195_000)]),
        );
      });

      const scene = yield* Scene.make(QueryPage({}), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(text("3:15")).toBeVisible;
      yield* scene.expect(text("remix")).toBeVisible;

      yield* scene.type(role("textbox", { name: "Requête" }), "genre:((");
      yield* scene.click(role("button", { name: "Lancer" }));
      yield* scene.expect(text("Requête invalide au caractère 7.")).toBeVisible;
    }),
  ));

test("401 on views shows the sign-in empty state", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.views, "list").mockRejectedValue(
        new SonarApiError({ status: 401, code: "unauthorized", detail: "no session", problem: {} }),
      );
      vi.spyOn(api.views, "run").mockResolvedValue(makeResult("sort:title"));

      const scene = yield* Scene.make(QueryPage({}), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(text("Connecte-toi pour lancer des requêtes.")).toBeVisible;
      yield* scene.expect(role("link", { name: "Se connecter" })).toHaveAttribute("href", "/login");
    }),
  ));

test("partial results omit duration and rows omit orphan separators with title tooltip", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.views, "list").mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 });
      const trackWithoutAlbum = {
        ...makeTrack("t1", "Long Track Title"),
        albumTitle: "",
      };
      vi.spyOn(api.views, "run").mockResolvedValue({
        query: "sort:title",
        sort: "title",
        items: [trackWithoutAlbum],
        total: 250,
        limit: 100,
        offset: 0,
      });

      const scene = yield* Scene.make(QueryPage({}), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(text("250 pistes · tri : Titre (A → Z)")).toBeVisible;
      yield* scene.expect(text("Artiste")).toBeVisible;
      yield* scene.expect(text("Long Track Title")).toHaveAttribute("title", "Long Track Title");
    }),
  ));

test("queryFailure extracts position from problem payload or detail suffix", () => {
  const fromProblem = queryFailure(
    new SonarApiError({
      status: 422,
      code: "invalid_query",
      detail: "invalid",
      problem: { position: 4 },
    }),
  );
  expect(fromProblem.position).toBe(4);

  const fromDetail = queryFailure(
    new SonarApiError({
      status: 422,
      code: "invalid_query",
      detail: "Prédicat invalide (position 6)",
      problem: { code: "invalid_query" },
    }),
  );
  expect(fromDetail.position).toBe(6);
});
