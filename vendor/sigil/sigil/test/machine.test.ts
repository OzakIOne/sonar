import { it } from "@effect/vitest"
import { Context, Effect, Exit, Schema, Scope } from "effect"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import { component } from "sigil/render"
import { Elements, Event, Machine, State, useMachine } from "sigil/machine"

class Greeting extends Context.Service<Greeting, { readonly text: string }>()(
  "test/Greeting",
) {}

const log: Array<string> = []

const LampState = State({ Off: {}, On: { since: Schema.Number } })
const LampEvent = Event({ Switch: {} })

const lamp = Machine.make({
  name: "lamp",
  state: LampState,
  event: LampEvent,
  initial: LampState.Off,
})
  .on(LampState.Off, LampEvent.Switch, () => LampState.On({ since: 1 }))
  .on(LampState.On, LampEvent.Switch, () => LampState.Off)
  .spawn(LampState.On, () =>
    Effect.gen(function* () {
      const greeting = yield* Greeting
      const elements = yield* Elements
      log.push(`${greeting.text} ${elements.id("bulb")}`)
      return yield* Effect.never
    }).pipe(
      Effect.onInterrupt(() => Effect.sync(() => log.push("interrupted"))),
    ),
  )

const Lamp = component(() =>
  Effect.gen(function* () {
    const handle = yield* useMachine(lamp, {
      id: "lamp",
      provide: Context.make(Greeting, { text: "on" }),
    })
    return h.button(
      {
        id: handle.elements.id("bulb"),
        onClick: () => handle.send.Switch(),
      },
      () => handle.state()._tag,
    )
  }),
)

it.live("useMachine ties an actor to its owner and mirrors its state", () =>
  Effect.gen(function* () {
    log.length = 0
    const container = document.createElement("div")
    const scope = yield* Scope.make()
    yield* render(h.div(Lamp()), container).pipe(Scope.provide(scope))
    const button = container.querySelector("button")!
    expect(button.textContent).toBe("Off")

    button.click()

    expect(button.textContent).toBe("On")
    expect(log).toEqual(["on lamp:bulb"])

    yield* Scope.close(scope, Exit.void)
    yield* Effect.yieldNow

    expect(log).toEqual(["on lamp:bulb", "interrupted"])
  }),
)

const Door = component(() =>
  Effect.gen(function* () {
    const handle = yield* useMachine(
      Machine.make({
        name: "machine",
        state: LampState,
        event: LampEvent,
        initial: LampState.On({ since: 0 }),
      }).spawn(LampState.On, () =>
        Effect.never.pipe(
          Effect.onInterrupt(() =>
            Effect.sleep(20).pipe(
              Effect.andThen(Effect.sync(() => log.push("state work stopped"))),
            ),
          ),
        ),
      ),
    )
    return h.p(() => handle.state()._tag)
  }),
)

it.live("closing the render Scope waits for the actor's state work", () =>
  Effect.gen(function* () {
    log.length = 0
    yield* Effect.scoped(render(Door(), document.createElement("div")))
    log.push("render Scope closed")
    expect(log).toEqual(["state work stopped", "render Scope closed"])
  }),
)
