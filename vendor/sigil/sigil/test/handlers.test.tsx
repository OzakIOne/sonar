import { it } from "@effect/vitest"
import { Data, Effect, Schema } from "effect"
import { expect } from "vitest"
import { h, render, renderUnsafe } from "sigil/dom"
import { component } from "sigil/render"
import type { JSX } from "@sigil/jsx/jsx-runtime"
import {
  Event as MachineEvent,
  Machine,
  State,
  useMachine,
} from "sigil/machine"
// test driver: these tests exercise the renderer, fed by a plain signal
import { signal } from "../src/signal/core.ts"

const click = (el: Element | null) =>
  el!.dispatchEvent(new Event("click", { bubbles: true }))

const CounterState = State({ Counting: { count: Schema.Number } })
const CounterEvent = MachineEvent({ Increment: {} })
const counter = Machine.make({
  name: "counter",
  state: CounterState,
  event: CounterEvent,
  initial: CounterState.Counting({ count: 0 }),
}).on(CounterState.Counting, CounterEvent.Increment, ({ state }) =>
  CounterState.Counting({ count: state.count + 1 }),
)

it.effect("a handler sends an event, on every click", () =>
  Effect.gen(function* () {
    const container = document.createElement("div")
    const Counter = component(() =>
      Effect.gen(function* () {
        const handle = yield* useMachine(counter)
        const count = handle.select((s) => s.count)
        return h.button({ onClick: () => handle.send.Increment() }, () =>
          String(count()),
        )
      }),
    )
    yield* render(Counter(), container)
    click(container.querySelector("button"))
    click(container.querySelector("button"))
    expect(container.textContent).toBe("2")
  }).pipe(Effect.scoped),
)

it("a handler works without a runtime", () => {
  const container = document.createElement("div")
  const count = signal(0)
  const dispose = renderUnsafe(
    h.button({ onClick: () => count.update((n) => n + 1) }, () =>
      String(count()),
    ),
    container,
  )
  click(container.querySelector("button"))
  click(container.querySelector("button"))
  expect(container.textContent).toBe("2")
  dispose()
})

class Oops extends Data.TaggedError("Oops") {}

type Extends<A, B> = [A] extends [B] ? true : false
type JsxClick = NonNullable<JSX.IntrinsicElements["button"]["onClick"]>
const jsxRefusesAnEffect: Extends<Effect.Effect<void>, JsxClick> = false
const jsxRefusesAFunctionReturningOne: Extends<
  () => Effect.Effect<void>,
  JsxClick
> = false
const jsxTakesAFunction: Extends<(event: MouseEvent) => void, JsxClick> = true

/** Type checks only: never called. A handler is a function that returns nothing. */
export const refused = () => [
  jsxRefusesAnEffect,
  jsxRefusesAFunctionReturningOne,
  jsxTakesAFunction,
  // @ts-expect-error: a handler is not an Effect
  h.button({ onClick: Effect.void }),
  // @ts-expect-error: a handler does not return an Effect
  h.button({ onClick: () => Effect.void }),
  // @ts-expect-error: nor one that fails
  h.button({ onClick: () => Effect.fail(new Oops()) }),
]
