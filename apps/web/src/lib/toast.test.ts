import { Toaster } from "@effect/ui-kit";
import { Effect, Ref, Stream } from "effect";
import { expect, test } from "vitest";
import { showToast, Toasts } from "./toast.ts";

const run = <A>(effect: Effect.Effect<A, never, Toasts | Toaster>) =>
  Effect.runPromise(effect.pipe(Effect.provide(Toasts.layer)));

test("a toast posts its message, tone and the 4 s timeout", async () => {
  const requests = await run(
    Effect.gen(function* () {
      yield* showToast({ message: "Playlist gelée", tone: "success" });
      const toaster = yield* Toaster;
      return yield* toaster.requests.pipe(Stream.take(1), Stream.runCollect);
    }),
  );
  expect(requests).toEqual([
    {
      _tag: "RequestedAdd",
      toast: { id: "toast-1", title: "Playlist gelée", type: "success", timeout: 4000 },
    },
  ]);
});

test("a fourth toast closes the oldest one", async () => {
  const requests = await run(
    Effect.gen(function* () {
      for (const message of ["un", "deux", "trois", "quatre"]) yield* showToast({ message });
      const toaster = yield* Toaster;
      return yield* toaster.requests.pipe(Stream.take(5), Stream.runCollect);
    }),
  );
  expect(requests.map((request) => request._tag)).toEqual([
    "RequestedAdd",
    "RequestedAdd",
    "RequestedAdd",
    "RequestedAdd",
    "RequestedClose",
  ]);
  expect(requests[4]).toEqual({ _tag: "RequestedClose", id: "toast-1" });
});

test("the action runs once, closes its toast and leaves the label list", async () => {
  const result = await run(
    Effect.gen(function* () {
      const undone = yield* Ref.make(0);
      const toasts = yield* Toasts;
      const id = yield* showToast({
        message: "Piste retirée",
        action: { label: "Annuler", onAction: Ref.update(undone, (count) => count + 1) },
      });
      const before = yield* toasts.actionLabels.pipe(Stream.take(1), Stream.runCollect);
      yield* toasts.runAction(id);
      yield* toasts.runAction(id);
      const after = yield* toasts.actionLabels.pipe(Stream.take(1), Stream.runCollect);
      const toaster = yield* Toaster;
      const requests = yield* toaster.requests.pipe(Stream.take(3), Stream.runCollect);
      return { before, after, undone: yield* Ref.get(undone), requests };
    }),
  );
  expect(result.before).toEqual([[{ id: "toast-1", label: "Annuler" }]]);
  expect(result.after).toEqual([[]]);
  expect(result.undone).toBe(1);
  expect(result.requests.slice(1)).toEqual([
    { _tag: "RequestedClose", id: "toast-1" },
    { _tag: "RequestedClose", id: "toast-1" },
  ]);
});
