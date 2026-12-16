import { it } from "@effect/vitest"
import { Context, Effect, Exit, Layer, Schema, Scope } from "effect"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { render } from "sigil/dom"
import { provideService } from "sigil/render"
import { layerCrossTab } from "sigil/live"
import { EventLog } from "sigil/log"
import { History, Route, Router, RouterView } from "sigil/router"

/** The router's default `reloadDelay`: invalidations within it reload a match once. */
const reloadDelay = 32

const key = Route.keys<{ readonly note: number }>()
const db = new Map<number, string>()

const rootRoute = Route.root()
const noteRoute = Route.make(rootRoute, {
  path: "notes/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) => Effect.sync(() => db.get(params.id) ?? "?"),
  reactivityKeys: ({ params }) => [key("note", params.id)],
  staleTime: 60_000,
})

/** One tab: its own Reactivity on the shared channel, and a router showing note 1. */
const tab = Effect.fnUntraced(function* (channel: string) {
  const scope = yield* Scope.Scope
  const services = yield* Layer.build(
    Layer.merge(History.layerMemory("/notes/1"), layerCrossTab(channel)),
  ).pipe(Scope.provide(scope))
  const container = document.createElement("div")
  const router = yield* Layer.build(
    Router.layer({
      root: rootRoute,
      pages: [Route.page(noteRoute, (note) => <h1>{() => note.data()}</h1>)],
    }),
  ).pipe(Effect.map(Context.get(Router)), Effect.provide(services))
  yield* render(provideService(RouterView(), Router, router), container)
  yield* router.settled
  return {
    container,
    reactivity: Layer.succeedContext(services),
    registered: (keys: ReadonlyArray<string>) => {
      let runs = 0
      Context.get(services, Reactivity.Reactivity).registerUnsafe(
        keys,
        () => runs++,
      )
      return () => runs
    },
  }
})

const wait = Effect.sleep(reloadDelay + 30)

it.live("a write in one tab reloads what another tab shows", () =>
  Effect.gen(function* () {
    db.set(1, "one")
    const a = yield* tab("notes-a")
    const b = yield* tab("notes-a")
    expect(b.container.textContent).toBe("one")
    db.set(1, "uno")
    yield* Reactivity.invalidate([key("note", 1)]).pipe(
      Effect.provide(a.reactivity),
    )
    yield* wait
    expect(a.container.textContent).toBe("uno")
    expect(b.container.textContent).toBe("uno")
  }).pipe(Effect.scoped),
)

it.live("a tab does not post back what it received", () =>
  Effect.gen(function* () {
    const a = yield* tab("notes-b")
    const b = yield* tab("notes-b")
    const inA = a.registered(["probe"])
    const inB = b.registered(["probe"])
    yield* Reactivity.invalidate(["probe"]).pipe(Effect.provide(a.reactivity))
    yield* wait
    // A ran once (its own), B once (received); no echo ran A twice.
    expect([inA(), inB()]).toEqual([1, 1])
  }).pipe(Effect.scoped),
)

it.live("tabs on another channel, or a closed tab, are not reached", () =>
  Effect.gen(function* () {
    const a = yield* tab("notes-c")
    const other = yield* tab("notes-other")
    const closed = yield* Scope.make()
    const gone = yield* tab("notes-c").pipe(Scope.provide(closed))
    const inOther = other.registered(["probe"])
    const inGone = gone.registered(["probe"])
    yield* Scope.close(closed, Exit.void)
    yield* Reactivity.invalidate(["probe"]).pipe(Effect.provide(a.reactivity))
    yield* wait
    expect([inOther(), inGone()]).toEqual([0, 0])
  }).pipe(Effect.scoped),
)

it.live("what a tab receives is in its event log", () =>
  Effect.gen(function* () {
    const a = yield* tab("notes-d")
    const scope = yield* Scope.Scope
    const services = yield* Layer.build(
      layerCrossTab("notes-d").pipe(Layer.provideMerge(EventLog.layer())),
    ).pipe(Scope.provide(scope))
    const log = Context.get(services, EventLog)
    yield* Reactivity.invalidate([key("note", 1)]).pipe(
      Effect.provide(a.reactivity),
    )
    yield* wait
    expect(
      log.entries().map((entry) => [entry.kind, entry.name, entry.detail]),
    ).toEqual([["invalidate", "tab", { from: "tab", keys: ["note:1"] }]])
  }).pipe(Effect.scoped),
)
