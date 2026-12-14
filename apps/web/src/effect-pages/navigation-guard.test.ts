// @vitest-environment happy-dom
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component } from "sigil/render";
import { Link, Outlet, Route, Router, RouterView } from "sigil/router";
import { role, Scene, text } from "sigil/test";
import { expect, test } from "vitest";
import { hasUnsavedDrafts, NavigationGuard, useUnsavedGuard } from "./navigation-guard.ts";

const rootRoute = Route.root();
const draftRoute = Route.make(rootRoute, { path: "draft" });
const elsewhereRoute = Route.make(rootRoute, { path: "elsewhere" });

const dirtyMachine = valueMachine({
  name: "draft-editor",
  schema: Schema.Boolean,
  initial: false,
  events: { Edit: {}, Discard: {} },
  on: {
    Edit: () => true,
    Discard: () => false,
  },
});

const Editor = component(() =>
  Effect.gen(function* () {
    const dirty = yield* useMachine(dirtyMachine);
    useUnsavedGuard({
      key: "draft",
      dirty: dirty.value,
      onDiscard: () => dirty.send.Discard(),
    });
    return h.div(
      h.button({ type: "button", onClick: () => dirty.send.Edit() }, "Modifier"),
      h.p(() => (dirty.value() ? "brouillon" : "propre")),
      Link({ to: elsewhereRoute, children: "Ailleurs" }),
    );
  }),
);

const routerLayer = Router.layer({
  root: rootRoute,
  pages: [
    Route.page(rootRoute, () =>
      Effect.gen(function* () {
        yield* Effect.void;
        return h.div(Outlet(), NavigationGuard());
      }),
    ),
    Route.page(draftRoute, () => Editor()),
    Route.page(elsewhereRoute, () => h.p("Ailleurs page")),
  ],
});

const unsavedDialog = role("alertdialog", { name: "Modifications non enregistrées" });

test("leaving discards the draft, releases the block and navigates", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(RouterView(), {
          url: "/draft",
          layers: [routerLayer],
        });
        yield* scene.click(role("button", { name: "Modifier" }));
        expect(hasUnsavedDrafts()).toBe(true);

        yield* scene.click(role("link", { name: "Ailleurs" }), { until: "pending" });
        yield* scene.expect(unsavedDialog).toBeVisible;

        yield* scene.click(role("button", { name: "Quitter" }));
        yield* scene.expectUrl("/elsewhere");
        expect(hasUnsavedDrafts()).toBe(false);
        yield* scene.expect(unsavedDialog).toBeHidden;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("staying keeps the draft and the block", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(RouterView(), {
          url: "/draft",
          layers: [routerLayer],
        });
        yield* scene.click(role("button", { name: "Modifier" }));
        expect(hasUnsavedDrafts()).toBe(true);

        yield* scene.click(role("link", { name: "Ailleurs" }), { until: "pending" });
        yield* scene.expect(unsavedDialog).toBeVisible;

        yield* scene.click(role("button", { name: "Rester" }));
        yield* scene.expectUrl("/draft");
        expect(hasUnsavedDrafts()).toBe(true);
        yield* scene.expect(unsavedDialog).toBeHidden;
        yield* scene.expect(text("brouillon")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
