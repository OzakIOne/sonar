import { it } from "@effect/vitest"
import { Clock, Deferred, Effect, FiberSet, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect } from "vitest"
import { h, render } from "sigil/dom"
import { component } from "sigil/render"
import {
  Event as MachineEvent,
  Machine,
  State,
  useMachine,
  valueMachine,
} from "sigil/machine"
import { Link, Outlet, Route, Router, RouterView } from "sigil/router"
import { Query, QueryClient } from "sigil/query"
import { check, label, role, Scene, text } from "sigil/test"

/**
 * The harness itself: settling waits for a slow loader, a task and a
 * query by moving the TestClock; failures fail the step; a locator must
 * match exactly one element.
 */

const root = Route.root()
const homeRoute = Route.make(root, { path: "/" })
const slowRoute = Route.make(root, {
  path: "slow",
  loader: () => Effect.as(Effect.sleep("5 seconds"), "loaded after 5 s"),
})
const brokenRoute = Route.make(root, {
  path: "broken",
  loader: () => Effect.die(new Error("the loader broke")),
})

const pages = [
  Route.page(root, () => (
    <main>
      <nav>
        <Link to={homeRoute}>Home</Link>
        <Link to={slowRoute}>Slow</Link>
      </nav>
      <Outlet />
    </main>
  )),
  Route.page(homeRoute, () => <h1>Home</h1>),
  Route.page(slowRoute, (match) => <h1>{match.data}</h1>),
  Route.page(brokenRoute, () => <h1>never</h1>),
]

const routed = { layers: [Router.layer({ root, pages })] }

/** Saving takes 2 s; the button says so. */
const save = valueMachine({
  name: "save",
  schema: Schema.String,
  initial: "",
  events: { Typed: { text: Schema.String } },
  on: { Typed: (_, { text }) => text },
  task: {
    run: ({ value }) => Effect.as(Effect.sleep("2 seconds"), value),
    success: Schema.String,
  },
})

const Editor = component(() =>
  Effect.gen(function* () {
    const form = yield* useMachine(save)
    return (
      <form onSubmit={(event) => event.preventDefault()}>
        <label for="note">Note</label>
        <input
          id="note"
          value={form.value}
          onInput={(event) =>
            form.send.Typed({ text: (event.target as HTMLInputElement).value })
          }
        />
        <button
          type="button"
          disabled={form.running}
          onClick={() => form.run()}
        >
          {() => (form.running() ? "Saving…" : "Save")}
        </button>
        <p>{() => `Saved: ${form.result() ?? "nothing"}`}</p>
      </form>
    )
  }),
)

describe("settling", () => {
  it.effect("waits for a slow loader by moving the TestClock", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(RouterView(), { url: "/slow", ...routed })
      yield* scene.expect(role("heading")).toHaveText("loaded after 5 s")
      expect(yield* Clock.currentTimeMillis).toBe(5000)
      yield* scene.click(role("link", { name: "Home" }))
      yield* scene.expectUrl("/")
      yield* scene.click(role("link", { name: "Slow" }))
      // The cached data shows at once, and settling waits for its background reload.
      expect(yield* Clock.currentTimeMillis).toBe(10_000)
      yield* scene.navigate("/")
      yield* scene.expect(role("heading")).toHaveText("Home")
    }).pipe(Effect.scoped),
  )

  it.effect("waits for a machine's task", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(Editor())
      yield* scene.type(label("Note"), "hello")
      yield* scene.expect(label("Note")).toHaveValue("hello")
      yield* scene.click(role("button", { name: "Save" }))
      yield* scene.expect(text(/^Saved:/)).toHaveText("Saved: hello")
      expect(yield* Clock.currentTimeMillis).toBe(2000)
      yield* scene.expectLog("transition", {
        name: "save",
        detail: { from: "Running", to: "Done" },
      })
    }).pipe(Effect.scoped),
  )

  it.effect("lets a task run when the step says so, until settle", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(Editor())
      yield* scene.click(role("button", { name: "Save" }), {
        running: ["save"],
      })
      const saving = role("button", { name: "Saving…" })
      yield* scene.expect(saving).toBeDisabled
      yield* Effect.flip(scene.click(saving)).pipe(
        Effect.map((error) => expect(error.message).toMatch(/is disabled/)),
      )
      expect(yield* Clock.currentTimeMillis).toBe(0)
      yield* scene.advance("1 second")
      yield* scene.expect(saving).toBeVisible
      yield* scene.settle
      yield* scene.expect(role("button", { name: "Save" })).toBeEnabled
      expect(yield* Clock.currentTimeMillis).toBe(2000)
    }).pipe(Effect.scoped),
  )

  it.effect("waits for a query", () =>
    Effect.gen(function* () {
      const greeting = Query.make({
        name: "greeting",
        arg: Schema.String,
        lookup: (name) => Effect.as(Effect.sleep("3 seconds"), `Hello ${name}`),
      })
      const Greeting = component(() =>
        Effect.gen(function* () {
          const result = yield* greeting.use(() => "ada")
          return (
            <p>
              {() => {
                const shown = result()
                return shown._tag === "Success" ? shown.value : "…"
              }}
            </p>
          )
        }),
      )
      const scene = yield* Scene.make(Greeting(), {
        layers: [QueryClient.layer],
      })
      yield* scene.expect(text("Hello ada")).toBeVisible
      expect(yield* Clock.currentTimeMillis).toBe(3000)
    }).pipe(Effect.scoped),
  )

  it.effect("fails when work never ends, naming it", () =>
    Effect.gen(function* () {
      const never = yield* Deferred.make<string>()
      const stuck = valueMachine({
        name: "stuck",
        schema: Schema.Void,
        initial: undefined,
        task: { run: () => Deferred.await(never) },
      })
      const Stuck = component(() =>
        Effect.gen(function* () {
          const work = yield* useMachine(stuck)
          return <button onClick={() => work.run()}>Go</button>
        }),
      )
      const scene = yield* Scene.make(Stuck(), { timeout: "30 millis" })
      const error = yield* Effect.flip(
        scene.click(role("button", { name: "Go" })),
      )
      expect(error.message).toContain("did not settle")
      expect(error.message).toContain(
        "the task of machine stuck in state Running",
      )
    }).pipe(Effect.scoped),
  )

  it.effect("fails when work outlasts an hour of TestClock time", () =>
    Effect.gen(function* () {
      const forever = valueMachine({
        name: "forever",
        schema: Schema.Void,
        initial: undefined,
        task: { run: () => Effect.sleep("2 hours") },
      })
      const Forever = component(() =>
        Effect.gen(function* () {
          const work = yield* useMachine(forever)
          return <button onClick={() => work.run()}>Go</button>
        }),
      )
      const scene = yield* Scene.make(Forever())
      const error = yield* Effect.flip(
        scene.click(role("button", { name: "Go" })),
      )
      expect(error.message).toContain(
        "did not settle within 1h of TestClock time",
      )
      expect(error.message).toContain("the task of machine forever")
    }).pipe(Effect.scoped),
  )

  it.effect("renders an app Layer", () =>
    Effect.gen(function* () {
      const app = Layer.effectDiscard(
        Effect.gen(function* () {
          const container = document.createElement("section")
          document.body.append(container)
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => container.remove()),
          )
          yield* render(RouterView(), container)
        }),
      ).pipe(Layer.provide(Router.layer({ root, pages })))
      const scene = yield* Scene.make(app, { url: "/slow" })
      yield* scene.expect(role("heading")).toHaveText("loaded after 5 s")
    }).pipe(Effect.scoped),
  )
})

describe("failures", () => {
  const Broken = component(() =>
    Effect.gen(function* () {
      const run = yield* FiberSet.makeRuntime<never, void, never>()
      return (
        <div>
          <button
            onClick={() => void run(Effect.die(new Error("the handler broke")))}
          >
            Break
          </button>
          <button
            onClick={() => {
              throw new Error("the listener threw")
            }}
          >
            Throw
          </button>
        </div>
      )
    }),
  )

  it.effect("a defect in a handler fails the step, unless expected", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(Broken())
      const error = yield* Effect.flip(
        scene.click(role("button", { name: "Break" })),
      )
      expect(error.message).toContain("a defect")
      expect(error.message).toContain("the handler broke")
      yield* scene
        .click(role("button", { name: "Break" }))
        .pipe(scene.expectFailure("the handler broke"))
      const unexpected = yield* Effect.flip(
        scene
          .click(role("button", { name: "Break" }))
          .pipe(scene.expectFailure("something else")),
      )
      expect(unexpected.message).toContain("the handler broke")
    }).pipe(Effect.scoped),
  )

  it.effect("a transition that throws fails the step", () =>
    Effect.gen(function* () {
      const State_ = State({ Idle: {} })
      const Event_ = MachineEvent({ Poke: {} })
      const touchy = Machine.make({
        name: "touchy",
        state: State_,
        event: Event_,
        initial: State_.Idle,
      }).on(State_.Idle, Event_.Poke, () => {
        throw new Error("the transition threw")
      })
      const Touchy = component(() =>
        Effect.gen(function* () {
          const machine = yield* useMachine(touchy)
          return <button onClick={() => machine.send.Poke()}>Poke</button>
        }),
      )
      const scene = yield* Scene.make(Touchy())
      const error = yield* Effect.flip(
        scene.click(role("button", { name: "Poke" })),
      )
      expect(error.message).toContain("the transition threw")
    }).pipe(Effect.scoped),
  )

  it.effect("expectFailure fails when nothing failed", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(Broken())
      const error = yield* Effect.flip(
        scene.settle.pipe(scene.expectFailure("boom")),
      )
      expect(error.message).toBe(
        'Expected a failure matching "boom"; there was none.',
      )
    }).pipe(Effect.scoped),
  )

  it.effect("a listener that throws fails the step", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(Broken())
      const error = yield* Effect.flip(
        scene.click(role("button", { name: "Throw" })),
      )
      expect(error.message).toContain("the listener threw")
    }).pipe(Effect.scoped),
  )

  it.effect("a loader that dies fails the navigation", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(RouterView(), routed)
      const error = yield* Effect.flip(scene.navigate("/broken"))
      expect(error.message).toContain("the loader broke")
      yield* scene
        .navigate("/")
        .pipe(
          Effect.andThen(scene.navigate("/broken")),
          scene.expectFailure("the loader broke"),
        )
    }).pipe(Effect.scoped),
  )

  it.effect("a component that fails is a SIGIL_COMPONENT_FAILED error", () =>
    Effect.gen(function* () {
      class Nope extends Schema.TaggedError<Nope>()("Nope", {}) {}
      const Failing = component(() => Effect.die(new Nope()))
      const error = yield* Effect.flip(Scene.make(h.div(Failing())))
      expect(error.message).toContain("SIGIL_COMPONENT_FAILED")
    }).pipe(Effect.scoped),
  )

  it.effect("a forked typed failure nobody reads fails", () =>
    Effect.gen(function* () {
      const Forks = component(() =>
        Effect.gen(function* () {
          yield* Effect.forkScoped(
            Effect.andThen(Effect.sleep(10), Effect.fail("lost")),
          )
          return <p>forked</p>
        }),
      )
      const scene = yield* Scene.make(Forks())
      const error = yield* Effect.flip(scene.advance("10 millis"))
      expect(error.message).toContain("a typed failure nobody handles")
      expect(error.message).toContain("lost")
    }).pipe(Effect.scoped),
  )
})

describe("locators", () => {
  const Buttons = component(() => (
    <div>
      <h2>Account</h2>
      <button>Save</button>
      <section aria-label="Profile">
        <button>Save</button>
        <button hidden>Delete</button>
        <button aria-label="Close dialog">x</button>
      </section>
    </div>
  ))

  it.effect("several matches fail, listing the candidates", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(Buttons())
      const error = yield* Effect.flip(
        scene.click(role("button", { name: "Save" })),
      )
      expect(error.message).toBe(
        [
          'role("button", { name: "Save" }) matched 2 elements:',
          '  - <button> role=button name="Save"',
          '  - <button> role=button name="Save"',
        ].join("\n"),
      )
      yield* scene.click(
        role("button", { name: "Save" }).in(
          role("region", { name: "Profile" }),
        ),
      )
    }).pipe(Effect.scoped),
  )

  it.effect("no match fails, listing what the page shows", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(Buttons())
      const error = yield* Effect.flip(
        scene.click(role("button", { name: "Delete" })),
      )
      expect(error.message).toContain(
        'role("button", { name: "Delete" }) matched no element. The page shows:',
      )
      expect(error.message).toContain(
        '<button> role=button name="Close dialog"',
      )
      yield* scene.expect(role("button", { name: "Delete" })).toBeHidden
      yield* scene
        .expect(role("button", { name: "Delete", hidden: true }))
        .toHaveAttribute("hidden", "")
      yield* scene.expect(role("heading", { name: "Account" })).toBeVisible
      yield* scene.expect(text("Account")).toHaveText("Account")
    }).pipe(Effect.scoped),
  )

  it.effect("keys: Tab moves the focus, Enter presses a button", () =>
    Effect.gen(function* () {
      let pressed = 0
      const Keys = component(() => (
        <div>
          <button
            onClick={() => {
              pressed++
            }}
          >
            One
          </button>
          <button>Two</button>
          <select aria-label="Size">
            <option value="s">Small</option>
            <option value="l">Large</option>
          </select>
        </div>
      ))
      const scene = yield* Scene.make(Keys())
      yield* scene.press("Enter", role("button", { name: "One" }))
      expect(pressed).toBe(1)
      yield* scene.press("Tab")
      yield* scene.expect(role("button", { name: "Two" })).toBeFocused
      yield* scene.press("Shift+Tab")
      yield* scene.expect(role("button", { name: "One" })).toBeFocused
      yield* scene.select(label("Size"), "Large")
      yield* scene.expect(label("Size")).toHaveValue("l")
    }).pipe(Effect.scoped),
  )
})

it.effect("advance runs the timers the test asks for", () =>
  Effect.gen(function* () {
    const scene = yield* Scene.make(Editor())
    yield* scene.advance("1 minute")
    expect(yield* Clock.currentTimeMillis).toBe(60_000)
    yield* TestClock.adjust("1 second")
    expect(yield* Clock.currentTimeMillis).toBe(61_000)
  }).pipe(Effect.scoped),
)

describe("property checks", () => {
  const counter = (floor: boolean) =>
    valueMachine({
      name: "scene",
      schema: Schema.Number,
      initial: 0,
      events: { Inc: {}, Dec: {}, Set: { to: Schema.Int } },
      on: {
        Inc: (n) => n + 1,
        Dec: (n) => (floor ? Math.max(0, n - 1) : n - 1),
        Set: (n, { to }) => (floor ? Math.max(0, to) : to),
      },
    })
  const nonNegative = (state: { readonly value: number }) => state.value >= 0

  it.effect("an invariant that holds passes", () =>
    check(counter(true), nonNegative, { seed: 1 }),
  )

  it.effect("a broken invariant fails with the shortest event sequence", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        check(counter(false), nonNegative, { seed: 1 }),
      )
      expect(error.message).toMatch(
        /^The invariant breaks after the events \[\{"_tag":"Dec"\}\] \(replay: /,
      )
    }),
  )
})
