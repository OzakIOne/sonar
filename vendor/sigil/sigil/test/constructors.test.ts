import { it } from "@effect/vitest"
import { Data, Deferred, Effect, Schema } from "effect"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import { component } from "sigil/render"
import {
  Event,
  Machine,
  simulate,
  State,
  useMachine,
  valueMachine,
} from "sigil/machine"

const click = (el: Element | null) =>
  el!.dispatchEvent(new MouseEvent("click", { bubbles: true }))

const input = (el: Element | null, value: string) => {
  ;(el as HTMLInputElement).value = value
  el!.dispatchEvent(new InputEvent("input", { bubbles: true }))
}

const open = valueMachine({
  name: "open",
  schema: Schema.Boolean,
  initial: false,
  events: { Toggle: {}, Set: { to: Schema.Boolean } },
  on: {
    Toggle: (open) => !open,
    Set: (_, { to }) => to,
  },
})

it.effect("a value machine: one sender per event, and the value", () =>
  Effect.gen(function* () {
    const Toggle = component(() =>
      Effect.gen(function* () {
        const flag = yield* useMachine(open)
        return h.div(
          h.button({ onClick: () => flag.send.Toggle() }, "toggle"),
          h.button(
            { id: "on", onClick: () => flag.send.Set({ to: true }) },
            "on",
          ),
          h.p(() => (flag.value() ? "open" : "closed")),
        )
      }),
    )
    const container = document.createElement("div")
    yield* render(Toggle(), container)
    const text = container.querySelector("p")!
    expect(text.textContent).toBe("closed")
    click(container.querySelector("button"))
    expect(text.textContent).toBe("open")
    click(container.querySelector("button"))
    expect(text.textContent).toBe("closed")
    click(container.querySelector("#on"))
    click(container.querySelector("#on"))
    expect(text.textContent).toBe("open")
  }).pipe(Effect.scoped),
)

const counter = valueMachine({
  name: "counter",
  schema: Schema.Number,
  initial: (start: number) => start,
  events: { Add: { by: Schema.Number } },
  on: { Add: (n, { by }) => n + by },
})

it.effect("the initial value can come from the input", () =>
  Effect.gen(function* () {
    const Counter = component(() =>
      Effect.gen(function* () {
        const count = yield* useMachine(counter, { input: 10 })
        return h.button(
          { onClick: () => count.send.Add({ by: 2 }) },
          count.value,
        )
      }),
    )
    const container = document.createElement("div")
    yield* render(Counter(), container)
    click(container.querySelector("button"))
    expect(container.textContent).toBe("12")
  }).pipe(Effect.scoped),
)

it.effect("a value machine may name its events Run, Reset or Failed", () =>
  Effect.gen(function* () {
    const names = valueMachine({
      name: "names",
      schema: Schema.String,
      initial: "",
      events: { Run: {}, Reset: {}, Failed: {} },
      on: {
        Run: (s) => s + "r",
        Reset: () => "",
        Failed: (s) => s + "f",
      },
      task: { run: ({ value }) => Effect.succeed(value.length) },
    })
    let text = () => ""
    const View = component(() =>
      Effect.gen(function* () {
        const handle = yield* useMachine(names)
        handle.send.Run()
        handle.send.Failed()
        text = handle.value
        return h.p("x")
      }),
    )
    yield* render(View(), document.createElement("div"))
    expect(text()).toBe("rf")
  }).pipe(Effect.scoped),
)

class Rejected extends Data.TaggedError("Rejected")<{
  readonly title: string
}> {}

/** A form: a title edited by the user, saved by `run` with a folder; every save waits for the test to settle it. */
const setup = () => {
  const runs: Array<{
    readonly title: string
    readonly folder: string
    readonly done: Deferred.Deferred<number, Rejected>
  }> = []
  let interrupted = 0
  const form = valueMachine({
    name: "form",
    schema: Schema.String,
    initial: "",
    events: { Typed: { title: Schema.String } },
    on: { Typed: (_, { title }) => title },
    task: {
      input: Schema.Struct({ folder: Schema.String }),
      success: Schema.Number,
      error: Schema.Any as Schema.Codec<Rejected, unknown>,
      run: Effect.fnUntraced(
        function* ({ value, input }) {
          const done = yield* Deferred.make<number, Rejected>()
          runs.push({ title: value, folder: input.folder, done })
          return yield* Deferred.await(done)
        },
        Effect.onInterrupt(() => Effect.sync(() => void interrupted++)),
      ),
    },
  })
  let folder = "inbox"
  const Form = component(() =>
    Effect.gen(function* () {
      const saving = yield* useMachine(form)
      return h.div(
        h.input({
          value: saving.value,
          onInput: (event) =>
            saving.send.Typed({
              title: (event.target as HTMLInputElement).value,
            }),
        }),
        h.button(
          { disabled: saving.running, onClick: () => saving.run({ folder }) },
          "save",
        ),
        h.button({ id: "reset", onClick: () => saving.reset() }, "x"),
        h.p(() =>
          saving.result() !== undefined
            ? `saved ${saving.value()} as ${saving.result()}`
            : saving.error() !== undefined
              ? `failed: ${saving.error()!.title}`
              : `${saving.running() ? "Running" : "Idle"} ${saving.value()}`,
        ),
      )
    }),
  )
  return {
    runs,
    form,
    Form,
    interrupted: () => interrupted,
    moveTo: (next: string) => void (folder = next),
  }
}

it.live(
  "with a task: it runs on the value and the input once per click and shows its outcome",
  () =>
    Effect.gen(function* () {
      const { runs, Form, moveTo } = setup()
      const container = document.createElement("div")
      yield* render(Form(), container)
      const status = container.querySelector("p")!
      input(container.querySelector("input"), "note")
      expect(status.textContent).toBe("Idle note")
      click(container.querySelector("button"))
      click(container.querySelector("button"))
      yield* Effect.sleep(1)
      expect(runs.map((run) => [run.title, run.folder])).toEqual([
        ["note", "inbox"],
      ])
      expect(status.textContent).toBe("Running note")
      expect(container.querySelector("button")!.disabled).toBe(true)
      yield* Deferred.succeed(runs[0]!.done, 4)
      yield* Effect.sleep(1)
      expect(status.textContent).toBe("saved note as 4")
      // The input is read at the click.
      moveTo("archive")
      click(container.querySelector("button"))
      yield* Effect.sleep(1)
      expect(runs[1]!.folder).toBe("archive")
      yield* Deferred.fail(runs[1]!.done, new Rejected({ title: "note" }))
      yield* Effect.sleep(1)
      expect(status.textContent).toBe("failed: note")
      click(container.querySelector("#reset"))
      expect(status.textContent).toBe("Idle note")
    }).pipe(Effect.scoped),
)

it("with a task: events and run are ignored while Running; an event after Done goes back to Idle", () => {
  const { form } = setup()
  const states = (events: ReadonlyArray<object>) =>
    Effect.runSync(
      Effect.map(simulate(form, events as never), (result) =>
        (result.states as ReadonlyArray<{ _tag: string; value: string }>).map(
          (s) => `${s._tag} ${s.value}`,
        ),
      ),
    )
  expect(
    states([
      { _tag: "Typed", title: "a" },
      { _tag: "$run", input: { folder: "x" } },
      { _tag: "Typed", title: "b" },
      { _tag: "$run", input: { folder: "x" } },
    ]),
  ).toEqual(["Idle ", "Idle a", "Running a"])
  expect(
    states([
      { _tag: "Typed", title: "a" },
      { _tag: "$run", input: { folder: "x" } },
      { _tag: "$succeeded", result: 1 },
      { _tag: "Typed", title: "b" },
    ]),
  ).toEqual(["Idle ", "Idle a", "Running a", "Done a", "Idle b"])
})

it.live("removing the component interrupts the work", () =>
  Effect.gen(function* () {
    const { runs, Form, interrupted } = setup()
    const container = document.createElement("div")
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* render(Form(), container)
        click(container.querySelector("button"))
        yield* Effect.sleep(1)
        expect(runs).toHaveLength(1)
      }),
    )
    expect(interrupted()).toBe(1)
  }),
)

const DoorState = State({ Closed: {}, Open: { by: Schema.String } })
const DoorEvent = Event({ Open: { by: Schema.String }, Close: {} })
const door = Machine.make({
  name: "door",
  state: DoorState,
  event: DoorEvent,
  initial: DoorState.Closed,
})
  .on(DoorState.Closed, DoorEvent.Open, ({ event }) =>
    DoorState.Open({ by: event.by }),
  )
  .on(DoorState.Open, DoorEvent.Close, () => DoorState.Closed)

it.effect("a hand-written machine's handle has the same senders", () =>
  Effect.gen(function* () {
    let read = () => ""
    const View = component(() =>
      Effect.gen(function* () {
        const handle = yield* useMachine(door)
        handle.send.Open({ by: "ada" })
        read = handle.select((s) => (s._tag === "Open" ? s.by : "closed"))
        return h.p("door")
      }),
    )
    yield* render(View(), document.createElement("div"))
    expect(read()).toBe("ada")
  }).pipe(Effect.scoped),
)

it("an event without a handler is refused when the machine is made", () => {
  expect(() =>
    valueMachine({
      name: "constructors",
      schema: Schema.String,
      initial: "",
      events: { Typed: { name: Schema.String } },
      on: {},
    } as never),
  ).toThrow(/"Typed" has no handler/)
})

/** Type checks only: never called. */
export const types = Effect.gen(function* () {
  const signOut = yield* useMachine(
    valueMachine({
      name: "constructors",
      schema: Schema.Void,
      initial: undefined,
      task: { run: () => Effect.succeed("bye") },
    }),
  )
  signOut.run()
  const typed: string | undefined = signOut.result()
  void typed
  const form = yield* useMachine(setup().form)
  // @ts-expect-error: Typed takes a title string
  form.send.Typed({ title: 1 })
  // @ts-expect-error: run takes the folder
  form.run()
  // @ts-expect-error: the input is a struct, not a bare string
  form.run("inbox")
  // @ts-expect-error: the machine's own events are not sent from outside
  void form.send.$run
  const flag = yield* useMachine(open)
  // @ts-expect-error: a value machine without run has no run
  void flag.run
  const doorHandle = yield* useMachine(door)
  // @ts-expect-error: Open needs who opens
  doorHandle.send.Open()
  valueMachine({
    name: "constructors",
    schema: Schema.String,
    initial: "",
    events: { Typed: { name: Schema.String } },
    // @ts-expect-error: Typed has no handler
    on: {},
  })
  valueMachine({
    name: "constructors",
    schema: Schema.String,
    initial: "",
    events: { A: {} },
    // @ts-expect-error: Nope is not a declared event
    on: { A: (s) => s, Nope: (s: string) => s },
  })
  valueMachine({
    name: "constructors",
    schema: Schema.String,
    initial: "",
    task: {
      input: Schema.Struct({ folder: Schema.String }),
      // @ts-expect-error: the input is not the value
      run: ({ input: title }) => Effect.succeed(title.length),
    },
  })
})
