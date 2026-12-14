// @vitest-environment happy-dom
import { Effect, FiberSet, Ref } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { role, Scene } from "sigil/test";
import { expect, test } from "vitest";
import { showToast, Toasts, toastsLayer } from "../lib/toast.ts";
import { ToastRegion } from "./toast-region.ts";

const Harness = component(() =>
  Effect.gen(function* () {
    const toasts = yield* Toasts;
    const run = yield* FiberSet.makeRuntime();
    return h.div(
      h.button(
        {
          type: "button",
          onClick: () => void run(toasts.show({ message: "Playlist gelée", tone: "success" })),
        },
        "Geler",
      ),
      ToastRegion(),
    );
  }),
);

test("a component action shows a toast in the polite region", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(Harness(), { layers: [toastsLayer] });
        const region = role("region", { name: "Notifications" });
        yield* scene.expect(region).toHaveAttribute("aria-live", "polite");
        yield* scene.click(role("button", { name: "Geler" }));
        const dialog = role("dialog").in(region);
        yield* scene.expect(dialog).toHaveText("Playlist gelée");
        yield* scene.expect(dialog).toHaveAttribute("data-type", "success");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("the action button runs the effect it was given", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const undone = yield* Ref.make(0);
        const scene = yield* Scene.make(Harness(), { layers: [toastsLayer] });
        yield* scene.run(
          showToast({
            message: "Piste retirée",
            action: { label: "Annuler", onAction: Ref.update(undone, (count) => count + 1) },
          }),
        );
        yield* scene.click(role("button", { name: "Annuler" }));
        expect(yield* Ref.get(undone)).toBe(1);
        yield* scene.expect(role("button", { name: "Annuler" })).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("success and danger toasts render distinct decorative icons rather than color alone", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(Harness(), { layers: [toastsLayer] });
        yield* scene.run(showToast({ message: "Échec", tone: "danger" }));
        yield* scene.run(showToast({ message: "OK", tone: "success" }));
        yield* scene.run(showToast({ message: "Info", tone: "neutral" }));

        const root = scene.root;
        const successIcon = root.querySelector('[data-type="success"] .toast-icon--success');
        const dangerIcon = root.querySelector('[data-type="danger"] .toast-icon--danger');
        const neutralSvgs = root.querySelectorAll('[data-type="neutral"] svg');

        expect(successIcon?.getAttribute("aria-hidden")).toBe("true");
        expect(dangerIcon?.getAttribute("aria-hidden")).toBe("true");
        expect(neutralSvgs.length).toBe(1);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
