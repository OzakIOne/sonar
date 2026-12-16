import { it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { render } from "sigil/dom"
import { provideService } from "sigil/render"
import { EventLog } from "sigil/log"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { History, Outlet, Route, Router, RouterView } from "sigil/router"
import { Instrumentation } from "../src/instrumentation/instrumentation.ts"
import { makeStore } from "../src/log/log.ts"
// test driver: a watcher reading the log, as a devtools view does
import { owner, watch } from "../src/signal/core.ts"

/** The router's default `reloadDelay`: invalidations within it reload a match once. */
const reloadDelay = 32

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

/** Saving a note: a task owned by `Saving`. */
const SaverState = State({ Idle: {}, Saving: { id: Schema.Number } })
const SaverEvent = Event({ Save: { id: Schema.Number }, Saved: {} })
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
    ({ state }) => Effect.sync(() => saved.push(state.id)),
    { onSuccess: () => SaverEvent.Saved },
  )
  .on(SaverState.Saving, SaverEvent.Saved, () => SaverState.Idle)

const saved: Array<number> = []

const titles = new Map([
  [1, "one"],
  [2, "two"],
])
const key = Route.keys<{ readonly note: number }>()
const rootRoute = Route.root({})
const noteRoute = Route.make(rootRoute, {
  id: "note",
  path: "notes/:id",
  params: { id: Schema.FiniteFromString },
  // Slower than `slowBeforeLoadMs` below: reports SIGIL_LOADER_WATERFALL.
  beforeLoad: () => Effect.as(Effect.sleep(5), undefined),
  loader: ({ params }) => Effect.sync(() => titles.get(params.id) ?? "?"),
  reactivityKeys: ({ params }) => [key("note", params.id)],
})

const pages = [
  Route.page(rootRoute, () => (
    <main>
      <Outlet />
    </main>
  )),
  Route.page(noteRoute, (note) =>
    Effect.gen(function* () {
      const handle = yield* useMachine(lamp)
      const save = yield* useMachine(saver)
      return (
        <article>
          <h1>{() => note.data()}</h1>
          <button id="lamp" onClick={() => handle.send.Switch()}>
            {() => handle.state()._tag}
          </button>
          <button
            id="save"
            onClick={() => save.send.Save({ id: note.params.id })}
          >
            save
          </button>
        </article>
      )
    }),
  ),
] as const

const app = Effect.gen(function* () {
  const container = document.createElement("div")
  const router = yield* Layer.build(
    Router.layer({
      root: rootRoute,
      pages,
      defaults: { slowBeforeLoadMs: 1 },
    }),
  ).pipe(Effect.map(Context.get(Router)))
  yield* render(provideService(RouterView(), Router, router), container)
  yield* router.settled
  const click = (id: string) =>
    container.querySelector<HTMLButtonElement>(`#${id}`)!.click()
  return { container, router, click }
})

const base = Layer.mergeAll(History.layerMemory("/notes/1"), Reactivity.layer)
const provide = (log: Layer.Layer<EventLog>) =>
  Effect.provide(Layer.provideMerge(log, base))

/** Lets the reload that an invalidation scheduled run. */
const flush = Effect.sleep(reloadDelay + 20)

it.live(
  "the event log records navigations, loaders, reloads, transitions (with machine tasks) and diagnostics in order",
  () =>
    Effect.gen(function* () {
      const { container, click } = yield* app
      expect(container.querySelector("h1")!.textContent).toBe("one")

      click("lamp")
      expect(container.querySelector("#lamp")!.textContent).toBe("On")
      yield* Effect.sleep(5)
      click("save")
      yield* Effect.sleep(5)
      expect(saved).toContain(1)
      titles.set(1, "uno")
      yield* Reactivity.invalidate([key("note", 1)])
      yield* flush
      expect(container.querySelector("h1")!.textContent).toBe("uno")

      const entries = (yield* EventLog).entries()
      const shown = entries.map((entry) => {
        const detail = entry.detail as Record<string, unknown>
        return `${entry.kind} ${entry.name}${typeof detail?.phase === "string" ? ` ${detail.phase}` : ""}`
      })
      expect(shown).toEqual([
        "navigate start",
        "diagnostic SIGIL_LOADER_WATERFALL",
        "loader note",
        "actor lamp start",
        "actor saver start",
        "navigate commit",
        "transition lamp",
        "transition saver",
        "transition saver",
        "reload note",
        "loader note",
      ])
      expect(entries.map((entry) => entry.seq)).toEqual(
        entries.map((_, i) => i + 1),
      )

      const [
        start,
        diagnostic,
        loader,
        lampStart,
        ,
        commit,
        transition,
        saving,
        done,
        reload,
      ] = entries
      // The navigation, its beforeLoad's diagnostic and its loader share one trace.
      expect(start!.traceId).toBeDefined()
      expect(diagnostic!.traceId).toBe(start!.traceId)
      expect(loader!.traceId).toBe(start!.traceId)
      expect(commit!.traceId).toBe(start!.traceId)
      expect(loader!.spanId).not.toBe(start!.spanId)
      expect(start!.detail).toEqual({ href: "/notes/1" })
      expect(commit!.detail).toMatchObject({
        href: "/notes/1",
        status: "success",
      })
      expect(loader!.detail).toMatchObject({
        match: "note|[1]|",
        preload: false,
        outcome: "success",
      })
      // Each actor has a session id, its encoded state at start and after each transition, and each event's fields.
      expect(lampStart!.detail).toEqual({
        actor: "lamp#1",
        phase: "start",
        state: { _tag: "Off" },
      })
      expect(transition!.detail).toEqual({
        actor: "lamp#1",
        from: "Off",
        to: "On",
        event: "Switch",
        fields: {},
        state: { _tag: "On" },
      })
      expect(saving!.detail).toEqual({
        actor: "saver#1",
        from: "Idle",
        to: "Saving",
        event: "Save",
        fields: { id: 1 },
        state: { _tag: "Saving", id: 1 },
      })
      expect(saving!.detail).toMatchObject({ from: "Idle", to: "Saving" })
      expect(done!.detail).toMatchObject({
        from: "Saving",
        to: "Idle",
        event: "Saved",
      })
      expect(reload!.detail).toEqual({ match: "note|[1]|", shown: true })
      // The reload's loader is in the reload's trace, not the navigation's.
      const reloaded = entries[10]!
      expect(reloaded.traceId).toBe(reload!.traceId)
      expect(reloaded.traceId).not.toBe(start!.traceId)
    }).pipe(Effect.scoped, provide(EventLog.layer())),
)

it.live("the ring buffer keeps the last `capacity` entries", () =>
  Effect.gen(function* () {
    yield* app
    const entries = (yield* EventLog).entries()
    expect(entries.map((entry) => entry.seq)).toEqual([4, 5, 6])
  }).pipe(Effect.scoped, provide(EventLog.layer({ capacity: 3 }))),
)

it.live("without EventLog.layer nothing is recorded and the app works", () =>
  Effect.gen(function* () {
    const { container, click } = yield* app
    click("lamp")
    click("save")
    yield* Effect.sleep(5)
    expect(container.querySelector("#lamp")!.textContent).toBe("On")
    expect((yield* Effect.serviceOption(EventLog))._tag).toBe("None")
    // Nothing watches: the core has no hook to call.
    expect(yield* Instrumentation).toEqual({})
  }).pipe(Effect.scoped, Effect.provide(base)),
)

it("recording is O(1): entries stay in order across the ring, and a reader reruns once per entry", () => {
  const log = makeStore(50_000)
  const entry = { at: 0, kind: "diagnostic", name: "n", detail: null } as const
  const lengths: Array<number> = []
  const dispose = owner((dispose) => {
    watch(() => void lengths.push(log.entries().length))
    return dispose
  })
  log.record(entry)
  log.record(entry)
  expect(lengths).toEqual([0, 1, 2])
  // Records nobody reads build no array.
  dispose()
  const started = performance.now()
  for (let i = 0; i < 200_000; i++) log.record(entry)
  // A copy of the kept entries per record is 10^10 element copies here.
  expect(performance.now() - started).toBeLessThan(2000)
  const seqs = log.entries().map((e) => e.seq)
  expect([seqs.length, seqs[0], seqs.at(-1)]).toEqual([
    50_000, 150_003, 200_002,
  ])
  expect(seqs.every((seq, i) => i === 0 || seq === seqs[i - 1]! + 1)).toBe(true)
})
