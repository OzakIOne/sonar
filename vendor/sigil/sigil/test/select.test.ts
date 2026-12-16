import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { h } from "sigil/dom"
import { component, For, Show } from "sigil/render"
import { useMachine, valueMachine } from "sigil/machine"
import { label, role, Scene } from "sigil/test"

/**
 * A `<select>`'s `value` names one of its options, so the DOM host sets it
 * again once its options are in: a select is built before its children, and
 * a value set on an empty select is lost.
 */

const sizes = valueMachine({
  name: "size",
  schema: Schema.String,
  initial: "s",
  events: { Picked: { size: Schema.String } },
  on: { Picked: (_, { size }) => size },
})

const shown = valueMachine({
  name: "shown",
  schema: Schema.Boolean,
  initial: true,
  events: { Toggle: {} },
  on: { Toggle: (open) => !open },
})

const options = valueMachine({
  name: "options",
  schema: Schema.Array(Schema.String),
  initial: ["s"],
  events: { Add: { size: Schema.String } },
  on: { Add: (list, { size }) => [...list, size] },
})

const Picker = component(() =>
  Effect.gen(function* () {
    const size = yield* useMachine(sizes)
    const open = yield* useMachine(shown)
    return h.div(
      h.button({ onClick: () => open.send.Toggle() }, "Toggle"),
      Show({
        when: open.value,
        children: () =>
          h.select(
            {
              "aria-label": "Size",
              value: size.value,
              onChange: (event: Event) =>
                size.send.Picked({
                  size: (event.target as HTMLSelectElement).value,
                }),
            },
            h.option({ value: "s" }, "Small"),
            h.option({ value: "l" }, "Large"),
          ),
      }),
    )
  }),
)

it.effect("a select shows its value again after it is mounted again", () =>
  Effect.gen(function* () {
    const scene = yield* Scene.make(Picker())
    yield* scene.select(label("Size"), "Large")
    yield* scene.expect(label("Size")).toHaveValue("l")
    yield* scene.click(role("button", { name: "Toggle" }))
    yield* scene.expect(label("Size")).toBeAbsent
    yield* scene.click(role("button", { name: "Toggle" }))
    yield* scene.expect(label("Size")).toHaveValue("l")
  }).pipe(Effect.scoped),
)

const Growing = component(() =>
  Effect.gen(function* () {
    const list = yield* useMachine(options)
    return h.div(
      h.button({ onClick: () => list.send.Add({ size: "l" }) }, "Add Large"),
      h.select(
        { "aria-label": "Size", value: "l" },
        For({
          each: list.value,
          children: (size) => h.option({ value: size }, size),
        }),
      ),
    )
  }),
)

it.effect("a select shows its value once an option with it is added", () =>
  Effect.gen(function* () {
    const scene = yield* Scene.make(Growing())
    yield* scene.click(role("button", { name: "Add Large" }))
    yield* scene.expect(label("Size")).toHaveValue("l")
  }).pipe(Effect.scoped),
)
