import { Effect, Ref, Stream } from "effect";
import { expect, test } from "vitest";
import { showToast, Toasts } from "./toast.ts";

const run = <A>(effect: Effect.Effect<A, never, Toasts>) =>
  Effect.runPromise(effect.pipe(Effect.provide(Toasts.layer)));

test("a toast posts its message and tone", async () => {
  const entries = await run(
    Effect.gen(function* () {
      yield* showToast({ message: "Playlist gelée", tone: "success" });
      const toasts = yield* Toasts;
      return yield* toasts.entries.pipe(Stream.take(1), Stream.runCollect);
    }),
  );
  expect(entries).toEqual([
    [{ id: "toast-1", message: "Playlist gelée", tone: "success", actionLabel: undefined }],
  ]);
});

test("a fourth toast evicts the oldest one", async () => {
  const entries = await run(
    Effect.gen(function* () {
      for (const message of ["un", "deux", "trois", "quatre"]) yield* showToast({ message });
      const toasts = yield* Toasts;
      return yield* toasts.entries.pipe(Stream.take(1), Stream.runCollect);
    }),
  );
  const current = entries[0] ?? [];
  expect(current.map((entry) => entry.id)).toEqual(["toast-4", "toast-3", "toast-2"]);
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
      const remaining = yield* toasts.entries.pipe(Stream.take(1), Stream.runCollect);
      return { before, after, undone: yield* Ref.get(undone), remaining };
    }),
  );
  expect(result.before).toEqual([[{ id: "toast-1", label: "Annuler" }]]);
  expect(result.after).toEqual([[]]);
  expect(result.undone).toBe(1);
  expect(result.remaining).toEqual([[]]);
});
