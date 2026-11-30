import { Route, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { Effect, Layer, Schema } from "effect";
import { expect, test } from "vitest";
import { confirmNavigation, guardedBlock, NavigationGuard } from "./navigation-guard.ts";

const TestRoute = Route.union({ Draft: Route.make("/draft"), Elsewhere: Route.make("/elsewhere") });

const EditorMessage = UiSchema.TaggedEnum({ ClickedEdit: {}, DiscardedDraft: {} });

const Editor = Html.component({
  name: "DraftEditor",
  model: Schema.Struct({ dirty: Schema.Boolean }),
  message: EditorMessage,
}).make({
  init: () => ({ dirty: false }),
  update: {
    ClickedEdit: ($) => $.evolve({ dirty: true }),
    DiscardedDraft: ($) => $.evolve({ dirty: false }),
  },
  subscriptions: ({ model }) => [
    model.dirty && guardedBlock({ key: "draft", onDiscard: EditorMessage.DiscardedDraft() }),
  ],
  view: (h, model) =>
    h.div(
      h.button.on("click", EditorMessage.ClickedEdit()).children("Modifier"),
      h.p.children(model.dirty ? "brouillon" : "propre"),
    ),
});

const Shell = Html.component({ name: "Shell", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => h.div(Editor(h, {}), NavigationGuard(h, {})),
});

const provided = Layer.mergeAll(
  Router.memory({ routes: TestRoute, url: "/draft" }),
  TestHost.layer(),
);

const unsavedDialog = HtmlLocator.role("alertdialog", { name: "Modifications non enregistrées" });

const blockedAttempt = Effect.gen(function* () {
  const play = yield* HtmlPlay.make(Shell, {});
  yield* play.click("Modifier");
  const router = yield* Router.Router;
  expect(router.blocked()).toBe(true);
  expect(yield* router.navigate("/elsewhere")).toBe("blocked");
  yield* confirmNavigation("/elsewhere");
  yield* TestHost.settle;
  yield* play.expect(unsavedDialog).toExist();
  return { play, router };
});

test("leaving discards the draft, releases the block and navigates", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { play, router } = yield* blockedAttempt;
      yield* play.click("Quitter");
      yield* TestHost.settle;
      expect(router.location().url).toBe("/elsewhere");
      expect(router.blocked()).toBe(false);
      yield* play.expect(unsavedDialog).toBeAbsent();
    }).pipe(Effect.scoped, Effect.provide(provided)),
  ));

test("staying keeps the draft and the block", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { play, router } = yield* blockedAttempt;
      yield* play.click("Rester");
      yield* TestHost.settle;
      expect(router.location().url).toBe("/draft");
      expect(router.blocked()).toBe(true);
      yield* play.expect(unsavedDialog).toBeAbsent();
      yield* play.expect(HtmlLocator.role("paragraph")).toHaveText("brouillon");
    }).pipe(Effect.scoped, Effect.provide(provided)),
  ));
