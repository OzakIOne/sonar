// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { Scene, role } from "sigil/test";
import { expect, test } from "vitest";
import { LoadMoreButton } from "./page-kit.ts";

const renderLoadMore = (loaded: number) =>
  Scene.make(
    h.div(
      LoadMoreButton({
        loaded: () => loaded,
        total: () => 12,
        loading: () => false,
        onLoadMore: () => undefined,
      }),
    ),
  );

test("load more: the button shows while items remain and hides once every item is loaded", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const partial = yield* renderLoadMore(6);
      yield* partial.expect(role("button", { name: "Charger la suite (6 sur 12)" })).toBeVisible;
      expect(partial.root.querySelector(".library-more")?.hasAttribute("hidden")).toBe(false);

      const complete = yield* renderLoadMore(12);
      expect(complete.root.querySelector(".library-more")?.hasAttribute("hidden")).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
