import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { hot, registry, update } from "sigil/hmr"
import { useMachine, valueMachine } from "sigil/machine"
import { component, Show } from "sigil/render"
import { Route, Router, RouterView } from "sigil/router"
import { label, role, Scene, text } from "sigil/test"

/**
 * What `@sigil/vite` writes into a module, played by hand: each run of the
 * "module" declares its components through `hot` in the same registry, then
 * `update` rebuilds what is on the page.
 */

const counterOf = (schema: Schema.Codec<number, number>) =>
  valueMachine({
    name: "counter",
    schema,
    initial: 0,
    events: { Add: {} },
    on: { Add: (n) => n + 1 },
  })
const counter = counterOf(Schema.Number)

/** One run of a module that declares `Counter` with the given heading. */
const counterModule = (
  modules: ReturnType<typeof registry>,
  heading: string,
  machine = counter,
) =>
  hot(
    modules,
    "Counter",
    component(() =>
      Effect.gen(function* () {
        const count = yield* useMachine(machine)
        return h.section(
          h.h2(heading),
          h.output(() => String(count.value())),
          h.button({ onClick: () => count.send.Add() }, "Add"),
          h.input({ "aria-label": "Note" }),
        )
      }),
    ),
  )

it.effect(
  "an edited component is rebuilt in place and its actor keeps its state",
  () =>
    Effect.gen(function* () {
      const modules = registry(undefined)
      const Counter = counterModule(modules, "One")
      const scene = yield* Scene.make(
        h.main(
          h.div({ role: "group", "aria-label": "first" }, Counter()),
          h.div({ role: "group", "aria-label": "second" }, Counter()),
        ),
      )
      const first = role("group", { name: "first" })
      const second = role("group", { name: "second" })
      const add = role("button", { name: "Add" })
      yield* scene.click(add.in(second))
      yield* scene.click(add.in(second))
      yield* scene.click(add.in(first))
      yield* scene.type(label("Note").in(second), "half typed")
      const page = scene.root.querySelector("main")

      counterModule(modules, "Two")
      yield* scene.run(Effect.sync(() => update(modules)))

      yield* scene.expect(role("heading", { name: "Two" }).in(second))
        .toBeVisible
      yield* scene.expect(role("heading", { name: "One" })).toBeAbsent
      // Matched by machine name and start order: the first keeps 1, the second 2.
      yield* scene.expect(role("status")).toHaveTexts(["1", "2"])
      yield* scene.expect(label("Note").in(second)).toHaveValue("half typed")
      yield* scene.expect(label("Note").in(first)).toHaveValue("")
      // The page around them was not rebuilt.
      expect(scene.root.querySelector("main")).toBe(page)
      // And the rebuilt actors still run.
      yield* scene.click(add.in(first))
      yield* scene.expect(role("status")).toHaveTexts(["2", "2"])
    }),
)

it.effect("the focused field keeps its focus and selection", () =>
  Effect.gen(function* () {
    const modules = registry(undefined)
    const Counter = counterModule(modules, "One")
    const scene = yield* Scene.make(Counter())
    yield* scene.type(label("Note"), "draft")
    const input = scene.root.querySelector("input")!
    input.focus()
    input.setSelectionRange(1, 3)

    counterModule(modules, "Two")
    yield* scene.run(Effect.sync(() => update(modules)))

    const next = scene.root.querySelector("input")!
    expect(next).not.toBe(input)
    yield* scene.expect(label("Note")).toBeFocused
    expect([next.selectionStart, next.selectionEnd]).toEqual([1, 3])
  }),
)

it.effect(
  "a machine whose new Schema decodes the old state starts from it",
  () =>
    Effect.gen(function* () {
      const modules = registry(undefined)
      const Counter = counterModule(modules, "One")
      const scene = yield* Scene.make(Counter())
      yield* scene.click(role("button", { name: "Add" }))
      yield* scene.click(role("button", { name: "Add" }))

      // The machine module ran again: a new machine, its Schema still a number.
      counterModule(
        modules,
        "One",
        counterOf(Schema.Number.check(Schema.isInt())),
      )
      yield* scene.run(Effect.sync(() => update(modules)))
      yield* scene.expect(role("status")).toHaveText("2")
    }),
)

it.effect(
  "a machine whose new Schema refuses the old state starts from its initial state",
  () =>
    Effect.gen(function* () {
      const modules = registry(undefined)
      const Counter = counterModule(modules, "One")
      const scene = yield* Scene.make(Counter())
      yield* scene.click(role("button", { name: "Add" }))

      counterModule(
        modules,
        "One",
        counterOf(Schema.Number.check(Schema.isLessThan(1))),
      )
      yield* scene.run(Effect.sync(() => update(modules)))
      yield* scene.expectLog("diagnostic", { name: "SIGIL_HOT_STATE_DROPPED" })
      yield* scene.expect(role("status")).toHaveText("0")
    }),
)

it.effect(
  "a component inside another rebuilt one is rebuilt with it, its actor matched once",
  () =>
    Effect.gen(function* () {
      const modules = registry(undefined)
      const run = (title: string) => {
        const Inner = hot(
          modules,
          "Inner",
          component(() =>
            Effect.gen(function* () {
              const count = yield* useMachine(counter)
              return h.button(
                { onClick: () => count.send.Add() },
                () => `${title} inner ${count.value()}`,
              )
            }),
          ),
        )
        return hot(
          modules,
          "Outer",
          component(() =>
            Effect.gen(function* () {
              const count = yield* useMachine(counter)
              return h.div(
                h.button(
                  { onClick: () => count.send.Add() },
                  () => `${title} outer ${count.value()}`,
                ),
                Show({ when: () => true, children: Inner() }),
              )
            }),
          ),
        )
      }
      const Outer = run("before")
      const scene = yield* Scene.make(Outer())
      yield* scene.click(text("before outer 0"))
      yield* scene.click(text("before inner 0"))
      yield* scene.click(text("before inner 1"))

      run("after")
      yield* scene.run(Effect.sync(() => update(modules)))
      yield* scene.expect(text("after outer 1")).toBeVisible
      yield* scene.expect(text("after inner 2")).toBeVisible
    }),
)

it.effect(
  "a capitalized helper that is not a component is returned as is",
  () =>
    Effect.sync(() => {
      const modules = registry(undefined)
      const Format = hot(modules, "Format", (n: number) => `#${n}`)
      const Value = hot(modules, "Value", 3)
      expect(Format(2)).toBe("#2")
      expect(Value).toBe(3)
    }),
)

it("keeps a module's registry in its hot data", () => {
  const data: { sigil?: ReturnType<typeof registry> } = {}
  expect(registry(data)).toBe(registry(data))
})

const rootRoute = Route.root()
const pageRoute = Route.make(rootRoute, {
  path: "/",
  loader: () => Effect.succeed({ title: "Loaded once" }),
})

it.effect(
  "a page edited in place keeps its route data and runs no loader",
  () =>
    Effect.gen(function* () {
      const modules = registry(undefined)
      let loads = 0
      const counted = Route.make(rootRoute, {
        path: "counted",
        loader: () => Effect.sync(() => ({ title: `Load ${++loads}` })),
      })
      const pageModule = (suffix: string) =>
        hot(modules, "Page", (match: Route.MatchHandle<typeof counted>) =>
          h.h1(() => `${match.data().title} ${suffix}`),
        )
      const Page = pageModule("a")
      const scene = yield* Scene.make(RouterView(), {
        url: "/counted",
        layers: [
          Router.layer({
            root: rootRoute,
            pages: [
              Route.page(pageRoute, () => h.p()),
              Route.page(counted, Page),
            ],
          }),
        ],
      })
      yield* scene.expect(role("heading")).toHaveText("Load 1 a")
      pageModule("b")
      yield* scene.run(Effect.sync(() => update(modules)))
      yield* scene.expect(role("heading")).toHaveText("Load 1 b")
      expect(loads).toBe(1)
    }),
)
