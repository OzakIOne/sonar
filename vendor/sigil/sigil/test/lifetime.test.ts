import { it } from "@effect/vitest"
import { Effect } from "effect"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { component } from "sigil/render"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { watch } from "sigil/signal"
// test driver: a source the test writes from outside any component
import { signal } from "../src/signal/core.ts"
import { renderTree } from "sigil/tree"

const slowly = (log: Array<string>, message: string) =>
  Effect.sleep(20).pipe(Effect.andThen(Effect.sync(() => log.push(message))))

it.live("closing the render Scope waits for a component's finalizers", () =>
  Effect.gen(function* () {
    const log: Array<string> = []
    const Inner = component(() =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() => slowly(log, "inner finalizer"))
        return h.span("inner")
      }),
    )
    const Outer = component(() =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() => slowly(log, "outer finalizer"))
        return h.div(Inner())
      }),
    )
    yield* Effect.scoped(renderTree(Outer()))
    log.push("render Scope closed")
    expect(log).toEqual([
      "inner finalizer",
      "outer finalizer",
      "render Scope closed",
    ])
  }),
)

it.live(
  "closing the render Scope waits for a scoped fiber's interruption",
  () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const Loader = component(() =>
        Effect.gen(function* () {
          yield* Effect.forkScoped(
            Effect.never.pipe(
              Effect.onInterrupt(() => slowly(log, "fiber stopped")),
            ),
          )
          return "loading"
        }),
      )
      yield* Effect.scoped(renderTree(Loader()))
      log.push("render Scope closed")
      expect(log).toEqual(["fiber stopped", "render Scope closed"])
    }),
)

const SaveState = State({ Saving: {} })
const SaveEvent = Event({ Saved: {} })

it.live("closing the render Scope waits for a machine task in flight", () =>
  Effect.gen(function* () {
    const log: Array<string> = []
    const saver = Machine.make({
      name: "saver",
      state: SaveState,
      event: SaveEvent,
      initial: SaveState.Saving,
    }).task(
      SaveState.Saving,
      () =>
        Effect.never.pipe(
          Effect.onInterrupt(() => slowly(log, "save stopped")),
        ),
      { onSuccess: () => SaveEvent.Saved },
    )
    const Saver = component(() =>
      Effect.gen(function* () {
        yield* useMachine(saver)
        return "saving"
      }),
    )
    yield* Effect.scoped(
      renderTree(Saver()).pipe(Effect.andThen(Effect.sleep(5))),
    )
    log.push("render Scope closed")
    expect(log).toEqual(["save stopped", "render Scope closed"])
  }),
)

it.live("a watch created by a component's fiber stops with the component", () =>
  Effect.gen(function* () {
    const source = signal(0)
    const runs: Array<number> = []
    const Ticker = component(() =>
      Effect.gen(function* () {
        yield* Effect.forkScoped(
          Effect.sleep(5).pipe(
            Effect.andThen(Effect.sync(() => watch(() => runs.push(source())))),
          ),
        )
        return h.p("ticker")
      }),
    )
    yield* Effect.scoped(
      renderTree(Ticker()).pipe(Effect.andThen(Effect.sleep(20))),
    )
    source.set(1)
    source.set(2)
    expect(runs).toEqual([0])
  }),
)
