import { it } from "@effect/vitest"
import { Effect } from "effect"
import { expect, expectTypeOf } from "vitest"
import { h, render } from "sigil/dom"

it.effect(
  "multi-word events are camelCase props, typed with their event, in JSX and h",
  () =>
    Effect.gen(function* () {
      const seen: Array<string> = []
      const container = document.createElement("div")
      yield* render(
        h.div(
          <input
            onKeyDown={(event) => {
              expectTypeOf(event).toExtend<KeyboardEvent>()
              seen.push(`jsx ${event.key}`)
            }}
          />,
          h.input({
            onPointerDown: (event) => {
              expectTypeOf(event).toExtend<PointerEvent>()
              seen.push(`h ${event.type}`)
            },
          }),
        ),
        container,
      )
      const [jsx, built] = container.querySelectorAll("input")
      jsx!.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }))
      built!.dispatchEvent(new Event("pointerdown"))
      expect(seen).toEqual(["jsx a", "h pointerdown"])
    }).pipe(Effect.scoped),
)
