import { Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import { QueryMessage, QueryPage, SaveView } from "./query.ts";
import { ApiFailure } from "./queries.ts";

const result = (query: string) => ({
  query,
  sort: "title",
  items: [],
  total: 0,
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
        s.send(QueryMessage.SubmittedQuery()).expectExact(Router.PatchSearch);
        expect(s.model.submitted).toBe("genre:rap-fr");
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result("genre:rap-fr"));
      }),
    ),
  );
});

test("examples and saved views submit their text immediately", async () => {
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

test("typing alone never patches the URL", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));
        s.send(QueryMessage.UpdatedQuery({ query: "genre:rap-fr" }));
        expect(s.model.query).toBe("genre:rap-fr");
        expect(s.pending).toEqual([]);
      }),
    ),
  );
});

test("submitting patches the URL with the submitted text, as a replace", async () => {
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
      }),
    ),
  );
});

test("an empty submit removes the query param", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));
        s.send(QueryMessage.UpdatedQuery({ query: "" }));
        s.send(QueryMessage.SubmittedQuery()).expectExact(Router.PatchSearch);
        expect(s.pending[0]?.command.args).toMatchObject({ patch: {} });
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result(""));
      }),
    ),
  );
});

test("the page starts from its route: a query param seeds the text and the run", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, { query: "energie>=4" });
        expect(s.model).toMatchObject({ query: "energie>=4", submitted: "energie>=4" });
        s.loaded("views", { items: [] });
        s.loaded("result", result("energie>=4"));
      }),
    ),
  );
});

test("a blank query param falls back to the default DSL", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, { query: "  " });
        expect(s.model).toMatchObject({ query: "sort:title", submitted: "sort:title" });
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));
      }),
    ),
  );
});

test("re-submitting the same text keeps the result and clears the message", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));
        s.send(QueryMessage.UpdatedQuery({ query: "genre:rap-fr" }));
        s.send(QueryMessage.SubmittedQuery()).expectExact(Router.PatchSearch);
        s.resolve(Router.PatchSearch, "navigated");
        s.loaded("result", result("genre:rap-fr"));
        s.send(QueryMessage.SubmittedQuery()).expectExact(Router.PatchSearch);
        s.resolve(Router.PatchSearch, "navigated");
        expect(s.model.submitted).toBe("genre:rap-fr");
        expect(s.model.query).toBe("genre:rap-fr");
      }),
    ),
  );
});

test("saving a view sends the submitted text", async () => {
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
        s.send(QueryMessage.UpdatedViewName({ viewName: "Vue" }));
        s.send(QueryMessage.SubmittedSaveView()).expectExact(SaveView);
        expect(s.pending[0]?.command.args).toEqual({ name: "Vue", query: "energie>=4" });
        s.resolve(SaveView, QueryMessage.SucceededSaveView());
        expect(s.model.viewName).toBe("");
      }),
    ),
  );
});

test("scene: an invalid DSL shows code — detail and leaves no stale result", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(QueryPage, {});
        s.loaded("views", { items: [] });
        s.loaded("result", result("sort:title"));
        s.type(HtmlLocator.role("textbox", { name: "Requête" }), "genre:")
          .submit(HtmlLocator.role("textbox", { name: "Requête" }))
          .resolve(Router.PatchSearch, "navigated")
          .loadFailed(
            "result",
            new ApiFailure({ code: "invalid_query", detail: "unknown facet", status: 400 }),
          )
          .expect(Locator.text("invalid_query — unknown facet"))
          .toHaveText("invalid_query — unknown facet");
      }),
    ),
  );
});

test("scene: a 401 on the views list shows the sign-in prompt", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(QueryPage, {});
        s.loaded("result", result("sort:title"));
        s.loadFailed(
          "views",
          new ApiFailure({ code: "unauthorized", detail: "no session", status: 401 }),
        )
          .expect(Locator.text("Connecte-toi pour exécuter des requêtes."))
          .toHaveText("Connecte-toi pour exécuter des requêtes.")
          .expect(HtmlLocator.role("link", { name: "Se connecter" }))
          .toHaveAttribute("href", "/login");
      }),
    ),
  );
});
