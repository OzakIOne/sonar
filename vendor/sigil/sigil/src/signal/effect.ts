import { Effect, Scope, Stream } from "effect"
import { type Accessor, signal } from "./core.ts"

/**
 * Effects that bind async work to the UI. Each is yielded in a component
 * body, so its services become the component's: a missing one is a type
 * error at `render`. Each fiber belongs to the component's Scope: removing
 * the component interrupts it, and closing the render's Scope waits for it.
 * Data a component loads is a query's (`yield* query.use(arg)`); to run a
 * fiber for the component's lifetime, `Effect.forkScoped`.
 */

/** Follows a Stream for the component's lifetime: the latest element, or `initial` before the first one. */
export const fromStream = <A, E, R>(
  stream: Stream.Stream<A, E, R>,
  initial: A,
): Effect.Effect<Accessor<A>, never, R | Scope.Scope> =>
  Effect.gen(function* () {
    const value = signal(initial)
    yield* Effect.forkScoped(
      Stream.runForEach(stream, (a) => Effect.sync(() => value.set(a))),
    )
    return value as Accessor<A>
  })
