import { it } from "@effect/vitest"
import {
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Schema,
  Scope,
} from "effect"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { render } from "sigil/dom"
import { component, provideService, Show } from "sigil/render"
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine"
import { History, Outlet, Route, Router, RouterView } from "sigil/router"
import { WebMcp } from "sigil/webmcp"

/**
 * A fake `document.modelContext` that follows the draft's rules: a name is
 * 1–128 of `[A-Za-z0-9_.-]`, a second tool of the same name is refused,
 * aborting the signal unregisters, and input and result cross as JSON.
 */
const fakeModelContext = () => {
  const tools = new Map<string, WebMcp.ModelContextTool>()
  const modelContext: WebMcp.ModelContext = {
    registerTool: (tool, options) => {
      if (!/^[A-Za-z0-9_.-]{1,128}$/.test(tool.name))
        return Promise.reject(new Error(`Invalid tool name ${tool.name}`))
      if (tools.has(tool.name))
        return Promise.reject(new Error(`Duplicate tool name ${tool.name}`))
      JSON.stringify(tool.inputSchema)
      tools.set(tool.name, tool)
      options?.signal?.addEventListener("abort", () => {
        if (tools.get(tool.name) === tool) tools.delete(tool.name)
      })
      return Promise.resolve(undefined)
    },
  }
  /** What an agent does: finds the tool by name and executes it, input and result crossing as JSON. */
  const json = Schema.toCodecJson(Schema.Unknown)
  const roundTrip = (value: unknown) =>
    Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(
      JSON.stringify(Schema.encodeSync(json)(value)),
    ).pipe(Effect.orDie)
  const call = Effect.fnUntraced(function* (name: string, input: object = {}) {
    const tool = tools.get(name)
    if (tool === undefined) return yield* Effect.die(`no tool ${name}`)
    const sent = (yield* roundTrip(input)) as {
      readonly [key: string]: unknown
    }
    const result = yield* Effect.promise(() => tool.execute(sent))
    return (yield* roundTrip(result)) as WebMcp.ToolResult
  })
  return { tools, modelContext, call, names: () => [...tools.keys()].sort() }
}

/** Waits until the agent's `<name>.state` tool reads `tag`. */
const untilState = Effect.fnUntraced(function* (
  fake: ReturnType<typeof fakeModelContext>,
  name: string,
  tag: string,
) {
  const read = Effect.map(
    fake.call(`${name}.state`),
    (result) =>
      (result.structuredContent!["state"] as { readonly _tag: string })._tag,
  )
  for (let i = 0; i < 200 && (yield* read) !== tag; i++) yield* Effect.sleep(1)
  expect(yield* read).toBe(tag)
})

const counter = valueMachine({
  name: "counter",
  schema: Schema.Number,
  initial: 0,
  events: {
    Add: { by: Schema.Int.annotate({ description: "How much to add" }) },
    Reset: {},
  },
  on: { Add: (count, { by }) => count + by, Reset: () => 0 },
})

const Counter = component(function Counter(props: { readonly id: string }) {
  return Effect.gen(function* () {
    const handle = yield* useMachine(counter, {
      tools: { description: "The cart's item count." },
    })
    return <output id={props.id}>{() => String(handle.value())}</output>
  })
})

const panel = valueMachine({
  name: "panel",
  schema: Schema.Boolean,
  initial: true,
  events: { Toggle: {} },
  on: { Toggle: (open) => !open },
})

const Page = component(function Page() {
  return Effect.gen(function* () {
    const shown = yield* useMachine(panel)
    return (
      <main>
        {Counter({ id: "first" })}
        {Show({ when: shown.value, children: Counter({ id: "second" }) })}
      </main>
    )
  })
})

const mount = <C extends Parameters<typeof render>[0]>(view: C) => {
  const container = document.createElement("div")
  return Effect.as(render(view, container), container)
}

const withFake = (fake: ReturnType<typeof fakeModelContext>) =>
  Effect.provide(WebMcp.layerFor(fake.modelContext))

it.effect(
  "an agent's tool call sends the event, updates the DOM and returns the encoded state",
  () => {
    const fake = fakeModelContext()
    return Effect.gen(function* () {
      const container = yield* mount(Page())
      expect(fake.names()).toEqual([
        "counter-2.Add",
        "counter-2.Reset",
        "counter-2.state",
        "counter.Add",
        "counter.Reset",
        "counter.state",
        "panel.Toggle",
        "panel.state",
      ])
      const add = fake.tools.get("counter-2.Add")!
      expect(add.description).toBe(
        "The cart's item count. Sends Add to counter-2.",
      )
      expect(add.inputSchema).toEqual({
        type: "object",
        properties: {
          by: {
            type: "integer",
            description: "How much to add",
            minimum: Number.MIN_SAFE_INTEGER,
            maximum: Number.MAX_SAFE_INTEGER,
          },
        },
        required: ["by"],
        additionalProperties: false,
      })

      const result = yield* fake.call("counter-2.Add", { by: 2 })
      expect(result.isError).toBeUndefined()
      expect(result.structuredContent).toEqual({
        state: { _tag: "Idle", value: 2 },
      })
      expect(container.querySelector("#second")!.textContent).toBe("2")
      expect(container.querySelector("#first")!.textContent).toBe("0")
      expect((yield* fake.call("counter-2.state")).structuredContent).toEqual({
        state: { _tag: "Idle", value: 2 },
      })
      yield* fake.call("counter-2.Reset")
      expect(container.querySelector("#second")!.textContent).toBe("0")
    }).pipe(Effect.scoped, withFake(fake))
  },
)

it.effect(
  "input is decoded with the event's Schema; invalid input changes nothing",
  () => {
    const fake = fakeModelContext()
    return Effect.gen(function* () {
      const container = yield* mount(Page())
      for (const input of [
        { by: "2" },
        { by: 1.5 },
        {},
        { by: 1, extra: true },
      ]) {
        const result = yield* fake.call("counter.Add", input)
        expect(result.isError).toBe(true)
        expect(result.content[0]!.text).toMatch(
          /^Invalid input for counter\.Add: /,
        )
      }
      expect(
        (yield* fake.call("counter.Add", { by: "2" })).content[0]!.text,
      ).toBe('Invalid input for counter.Add: Expected number\n  at ["by"]')
      expect(container.querySelector("#first")!.textContent).toBe("0")
    }).pipe(Effect.scoped, withFake(fake))
  },
)

it.effect(
  "a component's tools are unregistered when it is removed, and its name is free again",
  () => {
    const fake = fakeModelContext()
    return Effect.gen(function* () {
      const container = yield* mount(Page())
      yield* fake.call("panel.Toggle")
      expect(container.querySelector("#second")).toBeNull()
      expect(fake.names()).toEqual([
        "counter.Add",
        "counter.Reset",
        "counter.state",
        "panel.Toggle",
        "panel.state",
      ])
      yield* fake.call("panel.Toggle")
      expect(fake.names()).toContain("counter-2.Add")
      yield* fake.call("counter-2.Add", { by: 5 })
      expect(container.querySelector("#second")!.textContent).toBe("5")
    }).pipe(Effect.scoped, withFake(fake))
  },
)

it.effect("closing the render's Scope unregisters every tool", () => {
  const fake = fakeModelContext()
  return Effect.gen(function* () {
    yield* Effect.scoped(mount(Page()))
    expect(fake.names()).toEqual([])
  }).pipe(withFake(fake))
})

const LampState = State({ Off: {}, On: {}, Broken: {} })
const LampEvent = Event({ Switch: {}, Break: {}, $internal: {} })
const lamp = Machine.make({
  name: "lamp",
  state: LampState,
  event: LampEvent,
  initial: LampState.Off,
})
  .on(LampState.Off, LampEvent.Switch, () => LampState.On)
  .on(LampState.On, LampEvent.Switch, () => LampState.Off)
  .on([LampState.Off, LampState.On], LampEvent.Break, () => LampState.Broken)

it.effect(
  "a statechart's events are tools; `$` events, hidden events and `tools: false` are not; an ignored event fails",
  () => {
    const fake = fakeModelContext()
    const Lamps = component(function Lamps() {
      return Effect.gen(function* () {
        const shown = yield* useMachine(lamp, {
          tools: {
            events: { Break: false, Switch: "Turns the lamp on or off." },
          },
        })
        yield* useMachine(lamp, { tools: false })
        return <p id="lamp">{() => shown.state()._tag}</p>
      })
    })
    return Effect.gen(function* () {
      const container = yield* mount(Lamps())
      expect(fake.names()).toEqual(["lamp.Switch", "lamp.state"])
      expect(fake.tools.get("lamp.Switch")!.description).toBe(
        "Turns the lamp on or off.",
      )
      expect(fake.tools.get("lamp.state")!.annotations).toEqual({
        readOnlyHint: true,
      })
      yield* fake.call("lamp.Switch")
      expect(container.querySelector("#lamp")!.textContent).toBe("On")
    }).pipe(Effect.scoped, withFake(fake))
  },
)

it.effect(
  "an event the current state does not take fails and says the state",
  () => {
    const fake = fakeModelContext()
    const Broken = component(function Broken() {
      return Effect.gen(function* () {
        const handle = yield* useMachine(lamp)
        handle.send.Break()
        return <p />
      })
    })
    return Effect.gen(function* () {
      yield* mount(Broken())
      const result = yield* fake.call("lamp.Switch")
      expect(result.isError).toBe(true)
      expect(result.content[0]!.text).toBe(
        "Switch changed nothing: lamp is Broken.",
      )
    }).pipe(Effect.scoped, withFake(fake))
  },
)

const titles: Array<string> = []
const addNote = valueMachine({
  name: "notes",
  schema: Schema.Void,
  initial: undefined,
  task: {
    input: Schema.Struct({ title: Schema.NonEmptyString }),
    success: Schema.Number,
    run: ({ input }) =>
      Effect.sleep(10).pipe(Effect.map(() => titles.push(input.title))),
  },
})

it.live(
  "`run` is a tool: it decodes the task's input, waits for the task and returns Done with the result",
  () => {
    const fake = fakeModelContext()
    const Adder = component(function Adder() {
      return Effect.gen(function* () {
        const add = yield* useMachine(addNote, {
          tools: { run: "Adds a note with this title." },
        })
        return <p id="adding">{() => (add.running() ? "adding" : "idle")}</p>
      })
    })
    return Effect.gen(function* () {
      const container = yield* mount(Adder())
      expect(fake.names()).toEqual(["notes.run", "notes.state"])
      expect(fake.tools.get("notes.run")!.inputSchema).toEqual({
        type: "object",
        properties: { title: { type: "string", minLength: 1 } },
        required: ["title"],
        additionalProperties: false,
      })
      const invalid = yield* fake.call("notes.run", { title: "" })
      expect(invalid.isError).toBe(true)
      expect(titles).toEqual([])

      const running = yield* Effect.forkChild(
        fake.call("notes.run", { title: "Hi" }),
      )
      yield* untilState(fake, "notes", "Running")
      expect(container.querySelector("#adding")!.textContent).toBe("adding")
      const busy = yield* fake.call("notes.run", { title: "Again" })
      expect(busy.content[0]!.text).toBe(
        "run changed nothing: notes is Running.",
      )
      const done = yield* Fiber.join(running)
      expect(done.structuredContent).toEqual({
        state: { _tag: "Done", value: null, result: 1 },
      })
      expect(titles).toEqual(["Hi"])
      expect(container.querySelector("#adding")!.textContent).toBe("idle")
    }).pipe(Effect.scoped, withFake(fake))
  },
)

it.effect(
  "a task result without a Schema is returned in the JSON form JSON.stringify gives",
  () => {
    const fake = fakeModelContext()
    const save = valueMachine({
      name: "saver",
      schema: Schema.String,
      initial: "draft",
      task: {
        run: ({ value }) =>
          Effect.succeed({
            saved: value,
            at: { toJSON: () => "1970-01-01" },
            skip: undefined,
          }),
      },
    })
    const Saver = component(function Saver() {
      return Effect.gen(function* () {
        yield* useMachine(save)
        return <p />
      })
    })
    return Effect.gen(function* () {
      yield* mount(Saver())
      const done = yield* fake.call("saver.run")
      expect(done.structuredContent).toEqual({
        state: {
          _tag: "Done",
          value: "draft",
          result: { saved: "draft", at: "1970-01-01" },
        },
      })
    }).pipe(Effect.scoped, withFake(fake))
  },
)

it.live(
  "a `run` call still waiting when its component is removed fails",
  () => {
    const fake = fakeModelContext()
    const Adder = component(function Adder() {
      return Effect.gen(function* () {
        yield* useMachine(addNote)
        return <p />
      })
    })
    return Effect.gen(function* () {
      const scope = yield* Scope.make()
      yield* mount(Adder()).pipe(Scope.provide(scope))
      const call = yield* Effect.forkChild(
        fake.call("notes.run", { title: "late" }),
      )
      yield* untilState(fake, "notes", "Running")
      yield* Scope.close(scope, Exit.void)
      const result = yield* Fiber.join(call)
      expect(result.isError).toBe(true)
      expect(result.content[0]!.text).toBe(
        "notes.run was cancelled, or its part of the page was removed.",
      )
      expect(fake.names()).toEqual([])
    }).pipe(withFake(fake))
  },
)

const rootRoute = Route.root({})
const indexRoute = Route.make(rootRoute, { path: "/" })
const noteRoute = Route.make(rootRoute, {
  path: "notes/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) => Effect.succeed(`note ${params.id}`),
})
const searchRoute = Route.make(rootRoute, {
  path: "search",
  search: {
    q: Route.withDefault(Schema.String, ""),
  },
})
const pages = [
  Route.page(rootRoute, () => (
    <main>
      <Outlet />
    </main>
  )),
  Route.page(indexRoute, () => <h1>home</h1>),
  Route.page(noteRoute, (note) => <h1>{() => note.data()}</h1>),
  Route.page(searchRoute, (search) => (
    <h1>{() => `search ${search.search().q}`}</h1>
  )),
] as const

it.effect(
  "`navigate` takes a page's route, params and search, checks them with their Schemas, and waits for the page",
  () => {
    const fake = fakeModelContext()
    return Effect.gen(function* () {
      const router = yield* Layer.build(
        Router.layer({ root: rootRoute, pages }),
      ).pipe(Effect.map(Context.get(Router)))
      const container = yield* mount(
        provideService(RouterView(), Router, router),
      )
      yield* router.settled
      expect(fake.names()).toEqual(["navigate"])
      const tool = fake.tools.get("navigate")!
      expect(tool.description).toContain("Routes: /, /notes/:id, /search.")
      expect(tool.inputSchema).toEqual({
        anyOf: [
          {
            type: "object",
            properties: { route: { type: "string", enum: ["/"] } },
            required: ["route"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: {
              route: { type: "string", enum: ["/notes/:id"] },
              params: {
                type: "object",
                properties: { id: { type: "string" } },
                required: ["id"],
                additionalProperties: false,
              },
            },
            required: ["route", "params"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: {
              route: { type: "string", enum: ["/search"] },
              search: {
                type: "object",
                properties: { q: { type: "string" } },
                additionalProperties: false,
              },
            },
            required: ["route"],
            additionalProperties: false,
          },
        ],
      })

      const result = yield* fake.call("navigate", {
        route: "/notes/:id",
        params: { id: "2" },
      })
      expect(result.structuredContent).toEqual({
        href: "/notes/2",
        matches: [
          { route: "/", status: "success" },
          { route: "/notes/:id", status: "success" },
        ],
      })
      expect(container.querySelector("h1")!.textContent).toBe("note 2")

      yield* fake.call("navigate", { route: "/search", search: { q: "cats" } })
      expect(container.querySelector("h1")!.textContent).toBe("search cats")

      for (const input of [
        { route: "/notes/:id", params: { id: 2 } },
        { route: "/notes/:id" },
        { route: "/nowhere" },
      ]) {
        const invalid = yield* fake.call("navigate", input)
        expect(invalid.isError).toBe(true)
        expect(invalid.content[0]!.text).toMatch(
          /^Invalid input for navigate: /,
        )
      }
      expect(container.querySelector("h1")!.textContent).toBe("search cats")
    }).pipe(
      Effect.scoped,
      withFake(fake),
      Effect.provide(
        Layer.mergeAll(History.layerMemory("/"), Reactivity.layer),
      ),
    )
  },
)

it.effect("without WebMcp.layer nothing is registered", () => {
  const fake = fakeModelContext()
  return Effect.gen(function* () {
    Object.assign(document, { modelContext: fake.modelContext })
    yield* mount(Page())
    expect(fake.names()).toEqual([])
  }).pipe(
    Effect.scoped,
    Effect.ensuring(
      Effect.sync(() => Reflect.deleteProperty(document, "modelContext")),
    ),
  )
})

it.effect(
  "WebMcp.layer registers on document.modelContext, and does nothing without it",
  () => {
    const fake = fakeModelContext()
    return Effect.gen(function* () {
      yield* mount(Page()).pipe(Effect.provide(WebMcp.layer))
      expect(fake.names()).toEqual([])
      Object.assign(document, { modelContext: fake.modelContext })
      const container = yield* mount(Page()).pipe(Effect.provide(WebMcp.layer))
      expect(fake.names()).toContain("counter.Add")
      yield* fake.call("counter.Add", { by: 3 })
      expect(container.querySelector("#first")!.textContent).toBe("3")
    }).pipe(
      Effect.scoped,
      Effect.ensuring(
        Effect.sync(() => Reflect.deleteProperty(document, "modelContext")),
      ),
    )
  },
)

it.effect(
  "a tool the browser refuses is reported as SIGIL_TOOL_REJECTED",
  () => {
    const fake = fakeModelContext()
    const messages: Array<string> = []
    const logger = Logger.make(({ message }) => {
      messages.push(String(Array.isArray(message) ? message[0] : message))
    })
    return Effect.gen(function* () {
      yield* Effect.promise(() =>
        fake.modelContext.registerTool({
          name: "panel.Toggle",
          description: "registered outside sigil",
          execute: () => Promise.resolve({ content: [] }),
        }),
      )
      yield* mount(Page())
      yield* Effect.yieldNow
      expect(
        messages.filter((m) => m.startsWith("[SIGIL_TOOL_REJECTED]")),
      ).toEqual([expect.stringContaining("in: panel.Toggle")])
    }).pipe(
      Effect.scoped,
      withFake(fake),
      Effect.provide(Logger.layer([logger])),
    )
  },
)
