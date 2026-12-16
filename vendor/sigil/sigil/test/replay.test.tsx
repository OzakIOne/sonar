import { it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { render } from "sigil/dom"
import { component, provideService } from "sigil/render"
import { EventLog } from "sigil/log"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { Recording, Replay } from "sigil/replay"
import { History, Link, Outlet, Route, Router, RouterView } from "sigil/router"
import { WebMcp } from "sigil/webmcp"

const CounterState = State({ Count: { n: Schema.Number } })
const CounterEvent = Event({ Add: { by: Schema.Number } })
const counterNamed = (name: string) =>
  Machine.make({
    name,
    state: CounterState,
    event: CounterEvent,
    initial: CounterState.Count({ n: 0 }),
  }).on(CounterState.Count, CounterEvent.Add, ({ state, event }) =>
    CounterState.Count({ n: state.n + event.by }),
  )
const counter = counterNamed("counter")
/** The same counter, mounted by a panel under its own name. */
const inner = counterNamed("inner")

/** Saving: a task owned by `Saving`, whose effect is counted in `saved`. */
const SaverState = State({ Idle: {}, Saving: { id: Schema.Number } })
const SaverEvent = Event({ Save: { id: Schema.Number }, Saved: {} })
const saved: Array<number> = []
const saver = Machine.make({
  name: "saver",
  state: SaverState,
  event: SaverEvent,
  initial: SaverState.Idle,
})
  .on(SaverState.Idle, SaverEvent.Save, ({ event }) =>
    SaverState.Saving({ id: event.id }),
  )
  .task(
    SaverState.Saving,
    ({ state }) => Effect.as(Effect.sleep(5), saved.push(state.id)),
    { onSuccess: () => SaverEvent.Saved },
  )
  .on(SaverState.Saving, SaverEvent.Saved, () => SaverState.Idle)

const LampState = State({ Off: {}, On: {} })
const LampEvent = Event({ Switch: {} })
const lamp = Machine.make({
  name: "lamp",
  state: LampState,
  event: LampEvent,
  initial: LampState.Off,
})
  .on(LampState.Off, LampEvent.Switch, () => LampState.On)
  .on(LampState.On, LampEvent.Switch, () => LampState.Off)

const rootRoute = Route.root({})
const countRoute = Route.make(rootRoute, { id: "count", path: "count" })
const lampRoute = Route.make(rootRoute, { id: "lamp", path: "lamp" })

const pages = [
  Route.page(rootRoute, () => (
    <main>
      <Link to={countRoute}>count</Link>
      <Link to={lampRoute}>lamp</Link>
      <Outlet />
    </main>
  )),
  Route.page(countRoute, () =>
    Effect.gen(function* () {
      const count = yield* useMachine(counter)
      const save = yield* useMachine(saver)
      return (
        <section>
          <output id="n">{count.select((state) => String(state.n))}</output>
          <button id="add" onClick={() => count.send.Add({ by: 1 })}>
            add
          </button>
          <button id="save" onClick={() => save.send.Save({ id: 7 })}>
            {() => save.state()._tag}
          </button>
        </section>
      )
    }),
  ),
  Route.page(lampRoute, () =>
    Effect.gen(function* () {
      const handle = yield* useMachine(lamp)
      return (
        <button id="lamp" onClick={() => handle.send.Switch()}>
          {() => handle.state()._tag}
        </button>
      )
    }),
  ),
] as const

const app = Effect.gen(function* () {
  const container = document.createElement("div")
  document.body.append(container)
  yield* Effect.addFinalizer(() => Effect.sync(() => container.remove()))
  const router = yield* Layer.build(
    Router.layer({ root: rootRoute, pages }),
  ).pipe(Effect.map(Context.get(Router)))
  yield* render(provideService(RouterView(), Router, router), container)
  yield* router.settled
  const $ = (selector: string) => container.querySelector(selector)
  const click = (selector: string) =>
    container.querySelector<HTMLElement>(selector)!.click()
  const text = (selector: string) => $(selector)?.textContent
  return { container, router, $, click, text }
})

const provide = (url: string) =>
  Effect.provide(
    Layer.fresh(Replay.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          EventLog.layer(),
          History.layerMemory(url),
          Reactivity.layer,
        ),
      ),
    ),
  )

/** The seq of the `n`th transition of `name` (from 1). */
const transition = (name: string, n: number) =>
  Effect.map(Effect.service(EventLog), (log) => {
    const all = log
      .entries()
      .filter((entry) => entry.kind === "transition" && entry.name === name)
    return all[n - 1]!.seq
  })

it.live(
  "goTo shows past states through the same nodes, ignores sends, does not rerun tasks, and resume is live",
  () =>
    Effect.gen(function* () {
      const { $, click, text } = yield* app
      const replay = yield* Replay
      const log = yield* EventLog
      click("#add")
      click("#add")
      click("#add")
      click("#save")
      expect(text("#save")).toBe("Saving")
      yield* Effect.sleep(30)
      expect(text("#save")).toBe("Idle")
      expect(saved).toEqual([7])
      const recorded = log.entries().length

      // The count's text node is kept: travel writes the same signals views read.
      const node = $("#n")!.firstChild
      const mutations: Array<MutationRecord> = []
      const observer = new MutationObserver((records) =>
        mutations.push(...records),
      )
      observer.observe($("#n")!, {
        subtree: true,
        childList: true,
        characterData: true,
      })
      yield* replay.goTo(yield* transition("counter", 2))
      expect(text("#n")).toBe("2")
      expect(text("#save")).toBe("Idle")
      expect($("#n")!.firstChild).toBe(node)
      yield* Effect.promise(() => Promise.resolve())
      expect(mutations.map((m) => m.type)).toEqual(["characterData"])
      observer.disconnect()

      // While travelling, the app is read-only: the click reaches no actor.
      click("#add")
      expect(text("#n")).toBe("2")

      // Saving shows, but its task does not run again.
      yield* replay.goTo(yield* transition("saver", 1))
      expect(text("#n")).toBe("3")
      expect(text("#save")).toBe("Saving")
      yield* Effect.sleep(30)
      expect(text("#save")).toBe("Saving")
      expect(saved).toEqual([7])

      // Steps: back and forward walk transitions and navigations.
      yield* replay.back
      expect(text("#n")).toBe("3")
      expect(text("#save")).toBe("Idle")
      yield* replay.back
      expect(text("#n")).toBe("2")
      yield* replay.forward
      yield* replay.forward
      expect(text("#save")).toBe("Saving")

      // Nothing travel caused was recorded.
      expect(log.entries().length).toBe(recorded)

      yield* replay.resume
      expect(replay.at()).toBeUndefined()
      expect(text("#n")).toBe("3")
      expect(text("#save")).toBe("Idle")
      click("#add")
      expect(text("#n")).toBe("4")
      expect(saved).toEqual([7])
    }).pipe(Effect.scoped, provide("/count")),
)

it.live(
  "travel moves the router to the recorded location; resume comes back with the live states",
  () =>
    Effect.gen(function* () {
      const { router, click, text } = yield* app
      const replay = yield* Replay
      click("#add")
      click("#add")
      yield* router.navigate(lampRoute)
      yield* router.settled
      click("#lamp")
      expect(text("#lamp")).toBe("On")
      const log = yield* EventLog
      const recorded = log.entries().length

      // The count page is mounted again, its new actor shows the recorded state.
      yield* replay.goTo(yield* transition("counter", 1))
      expect(router.location().pathname).toBe("/count")
      expect(text("#n")).toBe("1")
      // A link click while travelling is ignored.
      click('a[href="/lamp"]')
      yield* Effect.sleep(10)
      expect(router.location().pathname).toBe("/count")
      yield* replay.forward
      expect(text("#n")).toBe("2")
      // The next step is the navigation to /lamp, then the lamp's transition.
      yield* replay.forward
      expect(router.location().pathname).toBe("/lamp")
      expect(text("#lamp")).toBe("Off")
      yield* replay.forward
      expect(text("#lamp")).toBe("On")
      yield* replay.goTo(yield* transition("counter", 2))
      expect(router.location().pathname).toBe("/count")

      // Back live: the lamp page is mounted again and starts from its live state.
      yield* replay.resume
      expect(router.location().pathname).toBe("/lamp")
      expect(text("#lamp")).toBe("On")
      // The travel's router moves, and the actors they mounted and stopped, are not in the recording.
      expect(log.entries().length).toBe(recorded)
      click("#lamp")
      expect(text("#lamp")).toBe("Off")
    }).pipe(Effect.scoped, provide("/count")),
)

it.live(
  "live work goes on while travelling: its result is recorded, hidden until resume",
  () =>
    Effect.gen(function* () {
      const { click, text } = yield* app
      const replay = yield* Replay
      const log = yield* EventLog
      click("#save")
      yield* replay.goTo(yield* transition("saver", 1))
      expect(text("#save")).toBe("Saving")
      // The live task ends meanwhile: the handle keeps showing the past.
      yield* Effect.sleep(30)
      expect(text("#save")).toBe("Saving")
      expect(
        log
          .entries()
          .filter((entry) => entry.kind === "transition")
          .map((entry) => (entry.detail as { readonly to: string }).to),
      ).toEqual(["Saving", "Idle"])
      yield* replay.resume
      expect(text("#save")).toBe("Idle")
    }).pipe(Effect.scoped, provide("/count")),
)

const PanelState = State({ Closed: {}, Open: {} })
const PanelEvent = Event({ Toggle: {} })
const panel = Machine.make({
  name: "panel",
  state: PanelState,
  event: PanelEvent,
  initial: PanelState.Closed,
})
  .on(PanelState.Closed, PanelEvent.Toggle, () => PanelState.Open)
  .on(PanelState.Open, PanelEvent.Toggle, () => PanelState.Closed)

const Inner = component(
  Effect.fnUntraced(function* () {
    const count = yield* useMachine(inner)
    return (
      <button id="inner" onClick={() => count.send.Add({ by: 1 })}>
        {count.select((state) => String(state.n))}
      </button>
    )
  }),
)

const Panel = component(
  Effect.fnUntraced(function* () {
    const handle = yield* useMachine(panel)
    const open = handle.select((state) => state._tag === "Open")
    return (
      <div>
        <button id="toggle" onClick={() => handle.send.Toggle()}>
          toggle
        </button>
        {() => (open() ? Inner() : null)}
      </div>
    )
  }),
)

it.live("a component a past state mounts shows its own recorded state", () =>
  Effect.gen(function* () {
    const container = document.createElement("div")
    yield* render(Panel(), container)
    const click = (id: string) =>
      container.querySelector<HTMLElement>(`#${id}`)!.click()
    click("toggle")
    click("inner")
    click("inner")
    click("toggle")
    expect(container.querySelector("#inner")).toBeNull()
    const replay = yield* Replay
    // The panel opens in the past, and the counter it mounts shows 1, not its initial 0.
    yield* replay.goTo(yield* transition("inner", 1))
    expect(container.querySelector("#inner")!.textContent).toBe("1")
    yield* replay.forward
    expect(container.querySelector("#inner")!.textContent).toBe("2")
    yield* replay.resume
    expect(container.querySelector("#inner")).toBeNull()
  }).pipe(Effect.scoped, provide("/")),
)

it.live(
  "an exported recording replays into a fresh app with the same DOM",
  () =>
    Effect.gen(function* () {
      const first = yield* Effect.gen(function* () {
        const { container, router, click } = yield* app
        click("#add")
        click("#add")
        yield* router.navigate(lampRoute)
        yield* router.settled
        click("#lamp")
        const recording = (yield* Replay).recording()
        return {
          html: container.innerHTML,
          json: yield* Schema.encodeEffect(Schema.fromJsonString(Recording))(
            recording,
          ),
        }
      }).pipe(Effect.scoped, provide("/count"))

      const { container, router, text } = yield* app
      expect(container.innerHTML).not.toBe(first.html)
      const replay = yield* Replay
      yield* replay.load(
        yield* Schema.decodeEffect(Schema.fromJsonString(Recording))(
          first.json,
        ),
      )
      expect(router.location().pathname).toBe("/lamp")
      expect(container.innerHTML).toBe(first.html)
      // Stepping back through the loaded recording.
      yield* replay.back
      expect(text("#lamp")).toBe("Off")
      yield* replay.back
      expect(router.location().pathname).toBe("/count")
      expect(text("#n")).toBe("2")
      yield* replay.resume
      expect(router.location().pathname).toBe("/")
    }).pipe(Effect.scoped, provide("/")),
)

it.live(
  "a WebMCP tool call while travelling is ignored like a click; live, the same call works",
  () =>
    Effect.gen(function* () {
      const tools = new Map<string, WebMcp.ModelContextTool>()
      const modelContext: WebMcp.ModelContext = {
        registerTool: (tool, options) => {
          tools.set(tool.name, tool)
          options?.signal?.addEventListener("abort", () => {
            if (tools.get(tool.name) === tool) tools.delete(tool.name)
          })
          return Promise.resolve(undefined)
        },
      }
      const call = (name: string, input: { readonly [key: string]: unknown }) =>
        Effect.promise(() => tools.get(name)!.execute(input))
      const { click, text } = yield* app.pipe(
        Effect.provide(WebMcp.layerFor(modelContext)),
      )
      const replay = yield* Replay
      click("#add")
      click("#add")
      yield* Effect.sleep(5)
      // The replay and WebMCP know the machine by the same name.
      expect(tools.has("counter.Add")).toBe(true)

      yield* replay.goTo(yield* transition("counter", 1))
      expect(text("#n")).toBe("1")
      const ignored = yield* call("counter.Add", { by: 10 })
      expect(ignored.isError).toBe(true)
      const run = yield* call("saver.Save", { id: 9 })
      expect(run.isError).toBe(true)
      expect(text("#n")).toBe("1")
      expect(text("#save")).toBe("Idle")

      yield* replay.resume
      expect(text("#n")).toBe("2")
      expect(saved).not.toContain(9)
      const live = yield* call("counter.Add", { by: 10 })
      expect(live.isError).toBeUndefined()
      expect(text("#n")).toBe("12")
    }).pipe(Effect.scoped, provide("/count")),
)
