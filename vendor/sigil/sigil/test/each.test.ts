import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect } from "vitest"
import { Actor, Event, Machine, State } from "sigil/machine"
import { layer } from "../src/instrumentation/instrumentation.ts"
import type { Inspection } from "../src/machine/actor.ts"

/**
 * `.each(state, { items, key, run })`: one run per item of a list the state
 * holds, kept in step with it after every transition, like a keyed `For`.
 */

const Item = Schema.Struct({ id: Schema.String, ms: Schema.Number })

const WorkState = State({
  Idle: {},
  Working: { items: Schema.Array(Item), round: Schema.Number },
})
const WorkEvent = Event({
  Start: {},
  Add: { id: Schema.String, ms: Schema.Number },
  Remove: { id: Schema.String },
  /** A transition that stays in Working and keeps the items. */
  Touch: {},
  Restart: {},
  Leave: {},
  Done: { id: Schema.String },
  Failed: { id: Schema.String },
})
type Working = Extract<typeof WorkState.Type, { readonly _tag: "Working" }>

class Boom {
  readonly _tag = "Boom"
}

/** A machine whose runs write what happened to `log`; an item with ms < 0 fails. */
const machineFor = (log: Array<string>) =>
  Machine.make({
    name: "work",
    state: WorkState,
    event: WorkEvent,
    initial: WorkState.Idle,
  })
    .on(WorkState.Idle, WorkEvent.Start, () =>
      WorkState.Working({ items: [], round: 0 }),
    )
    .on(WorkState.Working, WorkEvent.Add, ({ state, event }) =>
      WorkState.Working({
        ...state,
        items: [...state.items, { id: event.id, ms: event.ms }],
      }),
    )
    .on(WorkState.Working, WorkEvent.Remove, ({ state, event }) =>
      WorkState.Working({
        ...state,
        items: state.items.filter((item) => item.id !== event.id),
      }),
    )
    .on(WorkState.Working, WorkEvent.Touch, ({ state }) =>
      WorkState.Working({ ...state, round: state.round + 1 }),
    )
    .reenter(WorkState.Working, WorkEvent.Restart, ({ state }) =>
      WorkState.Working(state),
    )
    .on(WorkState.Working, WorkEvent.Leave, () => WorkState.Idle)
    .on(WorkState.Working, WorkEvent.Done, ({ state, event }) => {
      log.push(`event ${event.id}`)
      return WorkState.Working(state)
    })
    .on(WorkState.Working, WorkEvent.Failed, ({ state, event }) => {
      log.push(`failed ${event.id}`)
      return WorkState.Working(state)
    })
    .each(WorkState.Working, {
      name: "item",
      items: (state: Working) => state.items,
      key: (item) => item.id,
      run: ({ item }) =>
        Effect.gen(function* () {
          log.push(`start ${item.id}`)
          if (item.ms < 0) return yield* Effect.fail(new Boom())
          yield* Effect.sleep(item.ms)
          log.push(`end ${item.id}`)
          return WorkEvent.Done({ id: item.id })
        }).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => log.push(`interrupt ${item.id}`)),
          ),
        ),
      onFailure: (_, { item }) => WorkEvent.Failed({ id: item.id }),
    })

const make = Effect.gen(function* () {
  const log: Array<string> = []
  const inspections: Array<Inspection> = []
  const handle = yield* Actor.make(machineFor(log)).pipe(
    Effect.provide(
      layer(
        "test/each",
        Effect.succeed({
          actor: () =>
            Effect.succeed({
              id: "work",
              inspect: (event: Inspection) => void inspections.push(event),
            }),
        }),
      ),
    ),
  )
  handle.send.Start()
  return { log, handle, inspections }
})

it.effect("an item that joins the list starts its run, with the item", () =>
  Effect.gen(function* () {
    const { log, handle } = yield* make
    handle.send.Add({ id: "a", ms: 10 })
    handle.send.Add({ id: "b", ms: 20 })
    expect(log).toEqual(["start a", "start b"])
    yield* TestClock.adjust(10)
    expect(log).toEqual(["start a", "start b", "end a", "event a"])
  }).pipe(Effect.scoped),
)

it.effect(
  "an item that stays keeps its run: a transition that stays does not restart it",
  () =>
    Effect.gen(function* () {
      const { log, handle } = yield* make
      handle.send.Add({ id: "a", ms: 10 })
      handle.send.Touch()
      handle.send.Add({ id: "b", ms: 10 })
      expect(log).toEqual(["start a", "start b"])
    }).pipe(Effect.scoped),
)

it.effect("an item that leaves the list is interrupted, the others not", () =>
  Effect.gen(function* () {
    const { log, handle } = yield* make
    handle.send.Add({ id: "a", ms: 10 })
    handle.send.Add({ id: "b", ms: 10 })
    handle.send.Remove({ id: "a" })
    expect(log).toEqual(["start a", "start b", "interrupt a"])
    yield* TestClock.adjust(10)
    expect(log).toEqual([
      "start a",
      "start b",
      "interrupt a",
      "end b",
      "event b",
    ])
  }).pipe(Effect.scoped),
)

it.effect("an item that joins again starts a new run", () =>
  Effect.gen(function* () {
    const { log, handle } = yield* make
    handle.send.Add({ id: "a", ms: 10 })
    handle.send.Remove({ id: "a" })
    handle.send.Add({ id: "a", ms: 10 })
    expect(log).toEqual(["start a", "interrupt a", "start a"])
  }).pipe(Effect.scoped),
)

it.effect("a run that ended does not start again while its item stays", () =>
  Effect.gen(function* () {
    const { log, handle } = yield* make
    handle.send.Add({ id: "a", ms: 10 })
    yield* TestClock.adjust(10)
    handle.send.Touch()
    yield* TestClock.adjust(10)
    expect(log).toEqual(["start a", "end a", "event a"])
  }).pipe(Effect.scoped),
)

it.effect("items with the same key run once", () =>
  Effect.gen(function* () {
    const { log, handle } = yield* make
    handle.send.Add({ id: "a", ms: 10 })
    handle.send.Add({ id: "a", ms: 10 })
    expect(log).toEqual(["start a"])
  }).pipe(Effect.scoped),
)

it.effect("leaving the state interrupts every run", () =>
  Effect.gen(function* () {
    const { log, handle } = yield* make
    handle.send.Add({ id: "a", ms: 10 })
    handle.send.Add({ id: "b", ms: 10 })
    handle.send.Leave()
    // Closing the state's Scope interrupts them, the last started first.
    expect(log).toEqual(["start a", "start b", "interrupt b", "interrupt a"])
  }).pipe(Effect.scoped),
)

it.effect("entering the state again restarts every run", () =>
  Effect.gen(function* () {
    const { log, handle } = yield* make
    handle.send.Add({ id: "a", ms: 10 })
    handle.send.Restart()
    expect(log).toEqual(["start a", "interrupt a", "start a"])
  }).pipe(Effect.scoped),
)

it.effect("the event of a run whose item left is dropped", () =>
  Effect.gen(function* () {
    const log: Array<string> = []
    // Both runs end at once, so both events wait in the queue; the first one's
    // transition takes every item out, so the second's run belongs to an item
    // that left.
    const both = Machine.make({
      name: "both",
      state: WorkState,
      event: WorkEvent,
      initial: WorkState.Idle,
    })
      .on(WorkState.Idle, WorkEvent.Start, () =>
        WorkState.Working({
          items: [
            { id: "a", ms: 0 },
            { id: "b", ms: 0 },
          ],
          round: 0,
        }),
      )
      .on(WorkState.Working, WorkEvent.Done, ({ state, event }) => {
        log.push(`event ${event.id}`)
        return WorkState.Working({ ...state, items: [] })
      })
      .each(WorkState.Working, {
        items: (state: Working) => state.items,
        key: (item) => item.id,
        run: ({ item }) => Effect.succeed(WorkEvent.Done({ id: item.id })),
      })
    const handle = yield* Actor.make(both)
    handle.send.Start()
    expect(log).toEqual(["event a"])
  }).pipe(Effect.scoped),
)

it.effect("a run's failure is `onFailure`'s event", () =>
  Effect.gen(function* () {
    const { log, handle } = yield* make
    handle.send.Add({ id: "a", ms: -1 })
    expect(log).toEqual(["start a", "failed a"])
    expect(handle.matches("Working")).toBe(true)
  }).pipe(Effect.scoped),
)

it.effect("each run reports its start and end with its item's key", () =>
  Effect.gen(function* () {
    const { handle, inspections } = yield* make
    handle.send.Add({ id: "a", ms: 10 })
    handle.send.Add({ id: "b", ms: 10 })
    handle.send.Remove({ id: "a" })
    const tasks = inspections.flatMap((event) =>
      event.type === "@machine.task"
        ? [`${event.taskName} ${String(event.key)} ${event.phase}`]
        : [],
    )
    expect(tasks).toEqual(["item a start", "item b start", "item a interrupt"])
  }).pipe(Effect.scoped),
)
