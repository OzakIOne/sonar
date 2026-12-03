import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect, Layer, Ref, Schema } from "effect";
import { expect, test } from "vitest";
import { ShowToast, showToast, toastsLayer } from "../lib/toast.ts";
import { ToastRegion } from "./toast-region.ts";

const HarnessMessage = UiSchema.TaggedEnum({ ClickedFreeze: {} });

const Harness = Html.component({
  name: "ToastHarness",
  model: Schema.Null,
  message: HarnessMessage,
}).make({
  init: () => null,
  update: {
    ClickedFreeze: ($) => $.run(ShowToast.make({ message: "Playlist gelée", tone: "success" })),
  },
  view: (h) =>
    h.div(
      h.button.on("click", HarnessMessage.ClickedFreeze()).children("Geler"),
      ToastRegion(h, {}),
    ),
});

const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(effect);

const provided = Layer.mergeAll(toastsLayer, TestHost.layer());

test("a component update shows a toast in the polite region", () =>
  run(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Harness, {});
      const region = HtmlLocator.role("region", { name: "Notifications" });
      yield* play.expect(region).toHaveAttributes({ "aria-live": "polite" });
      yield* play.click("Geler");
      yield* play
        .expect(Locator.inside(region, HtmlLocator.role("dialog")))
        .toHaveText("Playlist gelée");
      yield* play
        .expect(Locator.inside(region, HtmlLocator.role("dialog")))
        .toHaveAttributes({ "data-type": "success" });
    }).pipe(Effect.scoped, Effect.provide(provided)),
  ));

test("the action button runs the effect it was given", () =>
  run(
    Effect.gen(function* () {
      const undone = yield* Ref.make(0);
      const play = yield* HtmlPlay.make(Harness, {});
      yield* showToast({
        message: "Piste retirée",
        action: { label: "Annuler", onAction: Ref.update(undone, (count) => count + 1) },
      });
      yield* TestHost.settle;
      yield* play.click("Annuler");
      yield* TestHost.settle;
      expect(yield* Ref.get(undone)).toBe(1);
      yield* play.expect(HtmlLocator.role("button", { name: "Annuler" })).toBeAbsent();
    }).pipe(Effect.scoped, Effect.provide(provided)),
  ));

test("success and danger toasts render distinct decorative icons rather than color alone", () =>
  run(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Harness, {});
      yield* showToast({ message: "Échec", tone: "danger" });
      yield* showToast({ message: "OK", tone: "success" });
      yield* showToast({ message: "Info", tone: "neutral" });
      yield* TestHost.settle;
      yield* play
        .expect(
          Locator.inside(
            Locator.attr("data-type", "success"),
            Locator.attr("class", "toast-icon toast-icon--success"),
          ),
        )
        .toHaveAttributes({ "aria-hidden": "true" });
      yield* play
        .expect(
          Locator.inside(
            Locator.attr("data-type", "danger"),
            Locator.attr("class", "toast-icon toast-icon--danger"),
          ),
        )
        .toHaveAttributes({ "aria-hidden": "true" });
      yield* play
        .expect(Locator.inside(Locator.attr("data-type", "neutral"), Locator.tag("svg")))
        .toHaveCount(1);
    }).pipe(Effect.scoped, Effect.provide(provided)),
  ));
