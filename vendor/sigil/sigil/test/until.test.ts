import { it } from "@effect/vitest"
import { Effect, Exit, Fiber, Schema } from "effect"
import { expect } from "vitest"
import { Actor, Event, Machine, State, valueMachine } from "sigil/machine"

/** `handle.until(predicate)`: an Effect that waits until the handle shows a state that satisfies it. */

const DoorState = State({
  Closed: {},
  Asking: {},
  Open: { by: Schema.String },
})
const DoorEvent = Event({ Ask: {}, Open: { by: Schema.String }, Close: {} })
const door = Machine.make({
  name: "door",
  state: DoorState,
  event: DoorEvent,
  initial: DoorState.Closed,
})
  .on(DoorState.Closed, DoorEvent.Ask, () => DoorState.Asking)
  .on(DoorState.Asking, DoorEvent.Open, ({ event }) =>
    DoorState.Open({ by: event.by }),
  )
  .on(DoorState.Asking, DoorEvent.Close, () => DoorState.Closed)

it.effect("succeeds at once when the state satisfies it now", () =>
  Effect.gen(function* () {
    const handle = yield* Actor.make(door)
    const state = yield* handle.until((state) => state._tag === "Closed")
    expect(state._tag).toBe("Closed")
  }).pipe(Effect.scoped),
)

it.effect(
  "waits for the first state that satisfies it, narrowed by a refinement",
  () =>
    Effect.gen(function* () {
      const handle = yield* Actor.make(door)
      handle.send.Ask()
      const waiting = yield* Effect.forkChild(
        handle.until(
          (
            state,
          ): state is Extract<
            typeof DoorState.Type,
            { readonly _tag: "Open" }
          > => state._tag === "Open",
        ),
      )
      yield* Effect.yieldNow
      expect(waiting.pollUnsafe()).toBeUndefined()
      handle.send.Open({ by: "ada" })
      // Narrowed: `by` exists only on Open.
      const open = yield* Fiber.join(waiting)
      expect(open.by).toBe("ada")
    }).pipe(Effect.scoped),
)

it.effect("interrupting it stops waiting: a later state resumes nothing", () =>
  Effect.gen(function* () {
    const handle = yield* Actor.make(door)
    let checked = 0
    const waiting = yield* Effect.forkChild(
      handle.until((state) => (checked++, state._tag === "Open")),
    )
    yield* Effect.yieldNow
    yield* Fiber.interrupt(waiting)
    const before = checked
    handle.send.Ask()
    handle.send.Open({ by: "ada" })
    expect(checked).toBe(before)
    expect(Exit.hasInterrupts(yield* Fiber.await(waiting))).toBe(true)
  }).pipe(Effect.scoped),
)

it.effect("a value machine's until reads its value, like select", () =>
  Effect.gen(function* () {
    const counter = yield* Actor.make(
      valueMachine({
        name: "counter",
        schema: Schema.Number,
        initial: 0,
        events: { Add: {} },
        on: { Add: (n) => n + 1 },
      }),
    )
    const waiting = yield* Effect.forkChild(counter.until((n) => n >= 2))
    yield* Effect.yieldNow
    // A value shown that does not satisfy it is skipped: it keeps waiting.
    counter.send.Add()
    yield* Effect.yieldNow
    expect(waiting.pollUnsafe()).toBeUndefined()
    counter.send.Add()
    expect(yield* Fiber.join(waiting)).toBe(2)
  }).pipe(Effect.scoped),
)
