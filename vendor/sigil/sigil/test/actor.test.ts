import { it } from "@effect/vitest"
import { Deferred, Effect, ErrorReporter, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect } from "vitest"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { watch } from "sigil/signal"

/**
 * sigil's actor (machine/actor.ts) keeps effect-machine's semantics for what
 * `useMachine` runs; these pin the parts no component test reaches.
 */

const FlowState = State({
  Idle: {},
  Checking: { n: Schema.Number },
  Ready: { n: Schema.Number },
  Done: {},
})
const FlowEvent = Event({
  Start: { n: Schema.Number },
  Poke: {},
  Data: { v: Schema.String },
  Finish: {},
})

it.effect("immediate transitions run after the event, in the same send", () =>
  Effect.gen(function* () {
    const flow = Machine.make({
      name: "flow",
      state: FlowState,
      event: FlowEvent,
      initial: FlowState.Idle,
    })
      .on(FlowState.Idle, FlowEvent.Start, ({ event }) =>
        FlowState.Checking({ n: event.n }),
      )
      .immediate(FlowState.Checking, ({ state }) =>
        FlowState.Ready({ n: state.n * 2 }),
      )
    const handle = yield* useMachine(flow)
    handle.send.Start({ n: 3 })
    expect(handle.state()).toEqual({ _tag: "Ready", n: 6 })
  }).pipe(Effect.scoped),
)

it.effect(
  "reenter restarts the state's work; a plain transition keeps it",
  () =>
    Effect.gen(function* () {
      const started: Array<number> = []
      const interrupted: Array<number> = []
      const flow = Machine.make({
        name: "flow",
        state: FlowState,
        event: FlowEvent,
        initial: FlowState.Ready({ n: 0 }),
      })
        .reenter(FlowState.Ready, FlowEvent.Start, ({ event }) =>
          FlowState.Ready({ n: event.n }),
        )
        .on(FlowState.Ready, FlowEvent.Poke, ({ state }) =>
          FlowState.Ready({ n: state.n + 100 }),
        )
        .spawn(FlowState.Ready, ({ state }) =>
          Effect.sync(() => started.push(state.n)).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() =>
              Effect.sync(() => interrupted.push(state.n)),
            ),
          ),
        )
      const handle = yield* useMachine(flow)
      handle.send.Poke()
      expect([started, interrupted]).toEqual([[0], []])
      handle.send.Start({ n: 1 })
      expect([started, interrupted]).toEqual([[0, 1], [0]])
    }).pipe(Effect.scoped),
)

it.effect(
  "a postponed event waits until the state changes, then runs first",
  () =>
    Effect.gen(function* () {
      const flow = Machine.make({
        name: "flow",
        state: FlowState,
        event: FlowEvent,
        initial: FlowState.Checking({ n: 0 }),
      })
        .postpone(FlowState.Checking, FlowEvent.Data)
        .on(FlowState.Checking, FlowEvent.Finish, () =>
          FlowState.Ready({ n: 0 }),
        )
        .on(FlowState.Ready, FlowEvent.Data, ({ event }) =>
          FlowState.Ready({ n: event.v.length }),
        )
      const handle = yield* useMachine(flow)
      handle.send.Data({ v: "abc" })
      expect(handle.state()._tag).toBe("Checking")
      handle.send.Finish()
      expect(handle.state()).toEqual({ _tag: "Ready", n: 3 })
    }).pipe(Effect.scoped),
)

it.effect(
  "a final state stops the actor: its work is interrupted and later sends are dropped",
  () =>
    Effect.gen(function* () {
      let interrupted = false
      const flow = Machine.make({
        name: "flow",
        state: FlowState,
        event: FlowEvent,
        initial: FlowState.Ready({ n: 1 }),
      })
        .on(FlowState.Ready, FlowEvent.Finish, () => FlowState.Done)
        .on(FlowState.Done, FlowEvent.Start, ({ event }) =>
          FlowState.Ready({ n: event.n }),
        )
        .spawn(FlowState.Ready, () =>
          Effect.never.pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                interrupted = true
              }),
            ),
          ),
        )
        .final(FlowState.Done)
      const handle = yield* useMachine(flow)
      handle.send.Finish()
      yield* Effect.yieldNow
      expect(interrupted).toBe(true)
      handle.send.Start({ n: 2 })
      expect(handle.state()._tag).toBe("Done")
    }).pipe(Effect.scoped),
)

it.effect(
  "a handler that returns a suspending Effect holds the events sent meanwhile, in order",
  () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()
      const flow = Machine.make({
        name: "flow",
        state: FlowState,
        event: FlowEvent,
        initial: FlowState.Ready({ n: 0 }),
      })
        .on(FlowState.Ready, FlowEvent.Start, ({ event }) =>
          Effect.as(Deferred.await(gate), FlowState.Ready({ n: event.n })),
        )
        .on(FlowState.Ready, FlowEvent.Poke, ({ state }) =>
          FlowState.Ready({ n: state.n * 10 }),
        )
        .when(
          FlowState.Ready,
          FlowEvent.Data,
          ({ event }) => Effect.succeed(event.v === "yes"),
          ({ state }) => FlowState.Ready({ n: state.n + 1 }),
        )
      const handle = yield* useMachine(flow)
      handle.send.Start({ n: 2 })
      handle.send.Poke()
      expect(handle.state()).toEqual({ _tag: "Ready", n: 0 })
      yield* Deferred.succeed(gate, undefined)
      yield* Effect.yieldNow
      expect(handle.state()).toEqual({ _tag: "Ready", n: 20 })
      // An Effect guard that ends at once decides in the same send.
      handle.send.Data({ v: "no" })
      handle.send.Data({ v: "yes" })
      expect(handle.state()).toEqual({ _tag: "Ready", n: 21 })
    }).pipe(Effect.scoped),
)

it.effect(
  "a handler that throws stops the actor and is reported; later sends are dropped",
  () =>
    Effect.gen(function* () {
      const reported: Array<unknown> = []
      const reporter = ErrorReporter.make(({ cause }) => {
        reported.push(cause)
      })
      const flow = Machine.make({
        name: "flow",
        state: FlowState,
        event: FlowEvent,
        initial: FlowState.Ready({ n: 0 }),
      })
        .on(FlowState.Ready, FlowEvent.Poke, () => {
          throw new Error("boom")
        })
        .on(FlowState.Ready, FlowEvent.Start, ({ event }) =>
          FlowState.Ready({ n: event.n }),
        )
      const handle = yield* useMachine(flow).pipe(
        Effect.provideService(
          ErrorReporter.CurrentErrorReporters,
          new Set([reporter]),
        ),
      )
      handle.send.Poke()
      yield* Effect.yieldNow
      expect(reported).toHaveLength(1)
      handle.send.Start({ n: 5 })
      expect(handle.state()).toEqual({ _tag: "Ready", n: 0 })
    }).pipe(Effect.scoped),
)

it.effect(
  "an event a subscriber sends while one is processed runs after it",
  () =>
    Effect.gen(function* () {
      const flow = Machine.make({
        name: "flow",
        state: FlowState,
        event: FlowEvent,
        initial: FlowState.Ready({ n: 1 }),
      })
        .on(FlowState.Ready, FlowEvent.Poke, ({ state }) =>
          FlowState.Ready({ n: state.n + 1 }),
        )
        .on(FlowState.Ready, FlowEvent.Start, ({ state, event }) =>
          FlowState.Ready({ n: state.n * event.n }),
        )
      const handle = yield* useMachine(flow)
      const n = handle.select((state) =>
        state._tag === "Ready" ? state.n : -1,
      )
      const seen: Array<number> = []
      // A view that sends on a change: the send waits until the current event is written.
      watch(() => {
        const value = n()
        seen.push(value)
        if (value === 2) handle.send.Start({ n: 10 })
      })
      handle.send.Poke()
      expect(handle.state()).toEqual({ _tag: "Ready", n: 20 })
      expect(seen).toEqual([1, 2, 20])
    }).pipe(Effect.scoped),
)

it.effect("a timeout fires in its state and not after it is left", () =>
  Effect.gen(function* () {
    const flow = Machine.make({
      name: "flow",
      state: FlowState,
      event: FlowEvent,
      initial: FlowState.Checking({ n: 0 }),
    })
      .timeout(FlowState.Checking, {
        duration: "1 second",
        event: FlowEvent.Finish,
      })
      .on(FlowState.Checking, FlowEvent.Finish, () => FlowState.Done)
      .on(FlowState.Checking, FlowEvent.Poke, () => FlowState.Ready({ n: 1 }))
      .on(FlowState.Ready, FlowEvent.Finish, () => FlowState.Done)
    const first = yield* useMachine(flow)
    yield* TestClock.adjust("1 second")
    expect(first.state()._tag).toBe("Done")
    const second = yield* useMachine(flow)
    second.send.Poke()
    yield* TestClock.adjust("2 seconds")
    expect(second.state()._tag).toBe("Ready")
  }).pipe(Effect.scoped),
)

const SaveState = State({ Idle: {}, Primed: {}, Saving: {}, Done: {} })
const SaveEvent = Event({ Prime: {}, Start: {}, Cancel: {}, Saved: {} })

it.effect("a task's event queued before its state was left is dropped", () =>
  Effect.gen(function* () {
    const saver = Machine.make({
      name: "saver",
      state: SaveState,
      event: SaveEvent,
      initial: SaveState.Idle,
    })
      .on(SaveState.Idle, SaveEvent.Prime, () => SaveState.Primed)
      .on(SaveState.Primed, SaveEvent.Start, () => SaveState.Saving)
      .task(SaveState.Saving, () => Effect.succeed(1), {
        onSuccess: () => SaveEvent.Saved,
      })
      .on(SaveState.Saving, SaveEvent.Cancel, () => SaveState.Idle)
      // Reached only if the Saving entry's late Saved were taken.
      .on(SaveState.Idle, SaveEvent.Saved, () => SaveState.Done)
    const handle = yield* useMachine(saver)
    const tag = handle.select((state) => state._tag)
    // While Primed is written, Start and Cancel queue; Saving's task queues Saved behind Cancel.
    watch(() => {
      if (tag() !== "Primed") return
      handle.send.Start()
      handle.send.Cancel()
    })
    handle.send.Prime()
    yield* Effect.yieldNow
    expect(handle.state()._tag).toBe("Idle")
  }).pipe(Effect.scoped),
)
