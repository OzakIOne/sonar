import { Component, Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { SonarApiError } from "@sonar/api-client";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import { ShowToast } from "../lib/toast.ts";
import { ApiFailure } from "./queries.ts";
import { QueryMessage, QueryPage, RemoveView, SaveView } from "./query.ts";
import { QueryFailure, queryFailure } from "./run-query.ts";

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

const result = (query: string, items: ReadonlyArray<ReturnType<typeof makeTrack>> = []) => ({
  query,
  sort: "title",
  items: [...items],
  total: items.length,
  limit: 100,
  offset: 0,
});

test("typing does not submit: the run stays keyed on the submitted text", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));
        s.send(QueryMessage.UpdatedQuery({ query: "genre:rap-fr" }));
        expect(s.model.query).toBe("genre:rap-fr");
        expect(s.model.submitted).toBe("sort:title");
        expect(s.pending).toEqual([]);
        s.send(QueryMessage.SubmittedQuery()).expectExact(Router.PatchSearch);
        expect(s.model.submitted).toBe("genre:rap-fr");
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result("genre:rap-fr"));
      }),
    ),
  );
});

test("examples and saved views submit their text immediately and patch URL", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));
        s.send(QueryMessage.ClickedExample({ example: "energie>=4" })).expectExact(
          Router.PatchSearch,
        );
        expect(s.model.submitted).toBe("energie>=4");
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result("energie>=4"));
        s.send(QueryMessage.ClickedLoadView({ query: "genre:pop" })).expectExact(
          Router.PatchSearch,
        );
        expect(s.model).toMatchObject({ query: "genre:pop", submitted: "genre:pop" });
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result("genre:pop"));
      }),
    ),
  );
});

test("submitting patches the URL as replace and an empty submit clears the param", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));
        s.send(QueryMessage.UpdatedQuery({ query: "genre:rap-fr" }));
        s.send(QueryMessage.SubmittedQuery()).expectExact(Router.PatchSearch);
        expect(s.pending[0]?.command.args).toEqual({
          route: AppRoute.Query({ search: { query: "genre:rap-fr" } }),
          patch: { query: "genre:rap-fr" },
          history: "replace",
          scroll: false,
        });
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result("genre:rap-fr"));

        s.send(QueryMessage.UpdatedQuery({ query: "" }));
        s.send(QueryMessage.SubmittedQuery()).expectExact(Router.PatchSearch);
        expect(s.pending[0]?.command.args).toMatchObject({ patch: {} });
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result(""));
      }),
    ),
  );
});

test("route query param seeds text and blank falls back to sort:title", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const seeded = yield* Story.make(QueryPage, { query: "energie>=4" });
        expect(seeded.model).toMatchObject({ query: "energie>=4", submitted: "energie>=4" });
        seeded.loaded("views", { items: [] });
        seeded.loaded("result", result("energie>=4"));

        const blank = yield* Story.make(QueryPage, { query: "  " });
        expect(blank.model).toMatchObject({ query: "sort:title", submitted: "sort:title" });
        blank.loaded("views", { items: [] });
        blank.loaded("result", result("sort:title"));
      }),
    ),
  );
});

test("saving and removing a view dispatch commands and emit toast notifications", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));
        s.send(QueryMessage.ClickedExample({ example: "energie>=4" })).expectExact(
          Router.PatchSearch,
        );
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result("energie>=4"));

        s.send(QueryMessage.UpdatedViewName({ viewName: "  Vue  " }));
        s.send(QueryMessage.SubmittedSaveView()).expectExact(SaveView);
        expect(s.pending[0]?.command.args).toEqual({ name: "Vue", query: "energie>=4" });
        s.resolve(SaveView, QueryMessage.SucceededSaveView());
        s.expectExact(ShowToast);
        expect(s.pending[0]?.command.args).toEqual({
          message: "Vue enregistrée",
          tone: "success",
        });
        s.resolve(ShowToast, Component.noop);
        expect(s.model.viewName).toBe("");

        s.send(QueryMessage.ClickedRemoveView({ viewId: "v1" })).expectExact(RemoveView);
        s.resolve(RemoveView, QueryMessage.SucceededRemoveView());
        s.expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);
      }),
    ),
  );
});

test("scene: invalid query renders inline error with character position and results format duration", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded(
          "result",
          result("sort:title", [makeTrack("t1", "Nuit Blanche", "remix", 195_000)]),
        )
          .expect(Locator.text("3:15"))
          .toHaveText("3:15")
          .expect(Locator.text("remix"))
          .toHaveText("remix");

        s.type(HtmlLocator.role("textbox", { name: "Requête" }), "genre:((")
          .submit(HtmlLocator.role("textbox", { name: "Requête" }))
          .resolve(Router.PatchSearch, "navigated")
          .loadFailed(
            "result",
            new QueryFailure({
              code: "invalid_query",
              detail: "Prédicat invalide (position 6)",
              status: 422,
              position: 6,
            }),
          )
          .expect(Locator.text("Requête invalide au caractère 7."))
          .toHaveText("Requête invalide au caractère 7.");
      }),
    ),
  );
});

test("scene: 401 on views shows the sign-in empty state", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(QueryPage, {});
        s.loaded("result", result("sort:title"));
        s.loadFailed(
          "views",
          new ApiFailure({ code: "unauthorized", detail: "no session", status: 401 }),
        )
          .expect(Locator.text("Connecte-toi pour lancer des requêtes."))
          .toHaveText("Connecte-toi pour lancer des requêtes.")
          .expect(HtmlLocator.role("link", { name: "Se connecter" }))
          .toHaveAttribute("href", "/login");
      }),
    ),
  );
});

test("external URL query changes sync cleanly without wiping viewName or resetting empty submit", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));

        s.send(QueryMessage.UpdatedViewName({ viewName: "Ma vue" }));
        s.send(QueryMessage.SyncedUrlQuery({ query: "genre:jazz" }));
        expect(s.model).toMatchObject({
          query: "genre:jazz",
          submitted: "genre:jazz",
          viewName: "Ma vue",
        });
        s.loaded("result", result("genre:jazz"));

        s.send(QueryMessage.UpdatedQuery({ query: "" }));
        s.send(QueryMessage.SubmittedQuery()).expectExact(Router.PatchSearch);
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result(""));

        s.send(QueryMessage.SyncedUrlQuery({ query: null }));
        expect(s.model).toMatchObject({
          query: "",
          submitted: "",
          viewName: "Ma vue",
        });

        s.send(QueryMessage.SyncedUrlQuery({ query: "energie>=4" }));
        expect(s.model).toMatchObject({
          query: "energie>=4",
          submitted: "energie>=4",
          viewName: "Ma vue",
        });
        s.loaded("result", result("energie>=4"));
      }),
    ),
  );
});

test("scene: partial results omit duration and rows omit orphan separators with title tooltip", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const trackWithoutAlbum = {
          ...makeTrack("t1", "Long Track Title"),
          albumTitle: "",
        };
        const s = yield* HtmlScene.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", {
          query: "sort:title",
          sort: "title",
          items: [trackWithoutAlbum],
          total: 250,
          limit: 100,
          offset: 0,
        })
          .expect(Locator.text("250 pistes · tri : Titre (A → Z)"))
          .toHaveText("250 pistes · tri : Titre (A → Z)")
          .expect(Locator.text("Artiste"))
          .toHaveText("Artiste")
          .expect(Locator.text("Long Track Title"))
          .toHaveAttribute("title", "Long Track Title");
      }),
    ),
  );
});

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
