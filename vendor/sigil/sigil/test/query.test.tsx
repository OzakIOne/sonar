import { it } from "@effect/vitest"
import {
  Context,
  Effect,
  Fiber,
  Layer,
  PubSub,
  Schedule,
  Schema,
  Stream,
} from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { TestClock } from "effect/testing"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import { component, provideService } from "sigil/render"
import { Online } from "sigil/online"
import { Query, QueryClient } from "sigil/query"
import { History, Outlet, Route, Router, RouterView } from "sigil/router"
import { watch } from "sigil/signal"
// test driver: an argument the test changes from outside the component
import { signal } from "../src/signal/core.ts"

/** The router's default `reloadDelay`: invalidations within it reload a match once. */
const reloadDelay = 32

const key = Route.keys<{ readonly note: number }>()
const db = new Map<number, string>()
const lookups: Array<number> = []
const backend = { delay: 0, down: false }

class Notes extends Context.Service<
  Notes,
  { readonly get: (id: number) => Effect.Effect<string, "down"> }
>()("test/query/Notes") {
  static readonly layer = Layer.succeed(
    Notes,
    Notes.of({
      get: Effect.fnUntraced(function* (id: number) {
        lookups.push(id)
        // Read when the request starts, as a server would answer it.
        const title = db.get(id) ?? "?"
        if (backend.delay > 0) yield* Effect.sleep(backend.delay)
        if (backend.down) return yield* Effect.fail("down" as const)
        return title
      }),
    }),
  )
}

/** One query, read by a loader and by components. */
const noteQuery = Query.make({
  name: "note",
  arg: Schema.Number,
  lookup: (id: number) => Notes.use((notes) => notes.get(id)),
  keys: (id) => [key("note", id)],
  staleTime: 60_000,
  gcTime: 50,
})

const show = (result: AsyncResult.AsyncResult<string, "down">) =>
  AsyncResult.isSuccess(result)
    ? result.value
    : result._tag === "Failure"
      ? "failed"
      : "…"

/** A component that reads note `id()` on its own. */
const Title = component((props: { readonly id: () => number }) =>
  Effect.map(noteQuery.use(props.id), (note) => h.span(() => show(note()))),
)

const reset = () => {
  db.clear()
  db.set(1, "one")
  db.set(2, "two")
  lookups.length = 0
  backend.delay = 0
  backend.down = false
}

const services = QueryClient.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(Reactivity.layer, Notes.layer)),
)

const wait = (ms: number) => TestClock.adjust(ms)

it.effect(
  "a component's query loads once, then reloads in place when its key is invalidated",
  () =>
    Effect.gen(function* () {
      reset()
      const container = document.createElement("div")
      backend.delay = 5
      yield* render(Title({ id: () => 1 }), container)
      expect(container.textContent).toBe("…")
      yield* wait(20)
      const text = container.querySelector("span")!.firstChild
      expect(container.textContent).toBe("one")

      db.set(1, "uno")
      yield* Reactivity.invalidate([key("note", 1)])
      yield* wait(1)
      // The old value stays while it reloads.
      expect(container.textContent).toBe("one")
      yield* wait(20)
      expect(container.textContent).toBe("uno")
      expect(container.querySelector("span")!.firstChild).toBe(text)
      expect(lookups).toEqual([1, 1])
    }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect(
  "components reading the same argument share one lookup and one result",
  () =>
    Effect.gen(function* () {
      reset()
      backend.delay = 20
      const container = document.createElement("div")
      yield* render(
        h.div(Title({ id: () => 1 }), Title({ id: () => 1 })),
        container,
      )
      yield* wait(40)
      expect(container.textContent).toBe("oneone")
      expect(lookups).toEqual([1])
    }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("a component follows its argument", () =>
  Effect.gen(function* () {
    reset()
    const id = signal(1)
    const container = document.createElement("div")
    yield* render(Title({ id }), container)
    yield* wait(5)
    id.set(2)
    yield* wait(5)
    expect(container.textContent).toBe("two")
    // Back to 1: still fresh, no lookup.
    id.set(1)
    yield* wait(5)
    expect(container.textContent).toBe("one")
    expect(lookups).toEqual([1, 2])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect(
  "a new argument with nothing cached shows the previous result, waiting",
  () =>
    Effect.gen(function* () {
      reset()
      backend.delay = 10
      const id = signal(1)
      const seen: Array<string> = []
      const Probe = component(() =>
        Effect.map(noteQuery.use(id), (note) => {
          watch(() => {
            const result = note()
            seen.push(`${show(result)}${result.waiting ? " (waiting)" : ""}`)
          })
          return h.span(() => show(note()))
        }),
      )
      const container = document.createElement("div")
      yield* render(Probe(), container)
      yield* wait(20)
      id.set(2)
      yield* wait(1)
      expect(container.textContent).toBe("one")
      yield* wait(20)
      expect(container.textContent).toBe("two")
      expect(seen).toEqual(["… (waiting)", "one", "one (waiting)", "two"])
    }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("a result nobody shows is not reloaded, but its next read is", () =>
  Effect.gen(function* () {
    reset()
    const id = signal(1)
    const container = document.createElement("div")
    yield* render(Title({ id }), container)
    yield* wait(5)
    id.set(2)
    yield* wait(5)
    yield* Reactivity.invalidate([key("note", 1)])
    yield* wait(5)
    expect(lookups).toEqual([1, 2])
    db.set(1, "uno")
    id.set(1)
    yield* wait(5)
    expect(container.textContent).toBe("uno")
    expect(lookups).toEqual([1, 2, 1])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect(
  "a failed lookup is a Failure; an unused result is collected after gcTime",
  () =>
    Effect.gen(function* () {
      reset()
      backend.down = true
      const client = yield* QueryClient
      const container = document.createElement("div")
      yield* Effect.scoped(render(Title({ id: () => 1 }), container))
      expect(client.size()).toBe(1)
      yield* wait(80)
      expect(client.size()).toBe(0)
      const shown = document.createElement("div")
      yield* render(Title({ id: () => 1 }), shown)
      yield* wait(5)
      expect(shown.textContent).toBe("failed")
    }).pipe(Effect.scoped, Effect.provide(services)),
)

const rootRoute = Route.root()
const noteRoute = Route.make(rootRoute, {
  path: "notes/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) => noteQuery.get(params.id),
  reactivityKeys: ({ params }) => noteQuery.keys(params.id),
  staleTime: 60_000,
})

it.effect(
  "a loader and a component on its page share the result; one key reloads both",
  () =>
    Effect.gen(function* () {
      reset()
      const container = document.createElement("div")
      const router = yield* Layer.build(
        Router.layer({
          root: rootRoute,
          pages: [
            Route.page(rootRoute, () => h.main(Outlet())),
            Route.page(noteRoute, (note) =>
              h.article(
                h.h1(() => note.data()),
                Title({ id: () => note.params.id }),
              ),
            ),
          ],
        }),
      ).pipe(Effect.map(Context.get(Router)))
      yield* router.settled
      yield* render(provideService(RouterView(), Router, router), container)
      yield* wait(5)
      expect(container.querySelector("h1")!.textContent).toBe("one")
      expect(container.querySelector("span")!.textContent).toBe("one")
      // The component found the loader's result: one lookup for both.
      expect(lookups).toEqual([1])

      db.set(1, "uno")
      yield* Reactivity.invalidate([key("note", 1)])
      yield* wait(reloadDelay + 20)
      expect(container.querySelector("h1")!.textContent).toBe("uno")
      expect(container.querySelector("span")!.textContent).toBe("uno")
      expect(lookups).toEqual([1, 1])
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(History.layerMemory("/notes/1"), services)),
    ),
)

it.effect(
  "an invalidation during a load reloads once that load lands; its old answer is never shown",
  () =>
    Effect.gen(function* () {
      reset()
      const container = document.createElement("div")
      yield* render(Title({ id: () => 1 }), container)
      yield* wait(5)
      expect(container.textContent).toBe("one")
      backend.delay = 20
      // A reload starts, then a write lands while it is on its way.
      yield* Reactivity.invalidate([key("note", 1)])
      yield* wait(5)
      db.set(1, "uno")
      yield* Reactivity.invalidate([key("note", 1)])
      yield* wait(25)
      // The first reload's answer is dropped: the page did not go back to it.
      expect(container.textContent).toBe("one")
      yield* wait(25)
      expect(container.textContent).toBe("uno")
      expect(lookups).toEqual([1, 1, 1])
    }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect(
  "a loader waiting on a load that was invalidated gets the new answer",
  () =>
    Effect.gen(function* () {
      reset()
      backend.delay = 20
      const fiber = yield* Effect.forkChild(noteQuery.get(1))
      yield* wait(5)
      db.set(1, "uno")
      yield* Reactivity.invalidate([key("note", 1)])
      yield* wait(100)
      expect(yield* Fiber.join(fiber)).toBe("uno")
    }).pipe(Effect.scoped, Effect.provide(services)),
)

/** A query whose argument is a filter: an object and a set, where JSON.stringify gets keys wrong. */
const filterQuery = Query.make({
  name: "filter",
  arg: Schema.Struct({
    tag: Schema.String,
    ids: Schema.ReadonlySet(Schema.Number),
  }),
  lookup: (filter) =>
    Effect.sync(() => {
      lookups.push(filter.ids.size)
      return `${filter.tag}:${[...filter.ids].join("+")}`
    }),
  staleTime: 60_000,
})

it.effect("results are cached by the argument's Schema encoding", () =>
  Effect.gen(function* () {
    reset()
    const a = yield* filterQuery.get({ tag: "x", ids: new Set([1]) })
    // Another set: JSON.stringify writes every set as {}, the Schema does not.
    const b = yield* filterQuery.get({ tag: "x", ids: new Set([2, 3]) })
    expect([a, b]).toEqual(["x:1", "x:2+3"])
    // The same filter written in another key order is the same entry.
    const c = yield* filterQuery.get({ ids: new Set([1]), tag: "x" })
    expect(c).toBe("x:1")
    expect(lookups).toEqual([1, 2])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

let failures = 0
const flakyQuery = Query.make({
  name: "flaky",
  arg: Schema.Number,
  lookup: (id: number) =>
    Effect.suspend(() => {
      lookups.push(id)
      return failures-- > 0
        ? Effect.fail("down" as const)
        : Effect.succeed(`note ${id}`)
    }),
  retry: Schedule.recurs(2),
})

it.effect("a failed lookup is retried with the query's Schedule", () =>
  Effect.gen(function* () {
    reset()
    failures = 2
    expect(yield* flakyQuery.get(1)).toBe("note 1")
    expect(lookups).toEqual([1, 1, 1])
    failures = 3
    lookups.length = 0
    expect(yield* Effect.flip(flakyQuery.get(2))).toBe("down")
    expect(lookups).toEqual([2, 2, 2])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  })
  document.dispatchEvent(new Event("visibilitychange"))
}

const staleQuery = Query.make({
  name: "stale",
  arg: Schema.Number,
  lookup: (id: number) => Notes.use((notes) => notes.get(id)),
  staleTime: 30,
})

it.effect(
  "a shown result that went stale looks up again when the tab comes back",
  () =>
    Effect.gen(function* () {
      reset()
      const container = document.createElement("div")
      const Stale = component(() =>
        Effect.map(
          staleQuery.use(() => 1),
          (note) => h.span(() => show(note())),
        ),
      )
      yield* render(Stale(), container)
      yield* wait(5)
      setVisibility("hidden")
      db.set(1, "uno")
      // Still fresh: coming back does not look up.
      setVisibility("visible")
      yield* wait(5)
      expect(lookups).toEqual([1])
      yield* wait(40)
      setVisibility("hidden")
      setVisibility("visible")
      yield* wait(5)
      expect(lookups).toEqual([1, 1])
      expect(container.textContent).toBe("uno")
    }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect(
  "back online, every shown result looks up again, even a fresh one",
  () =>
    Effect.gen(function* () {
      reset()
      const container = document.createElement("div")
      yield* render(Title({ id: () => 1 }), container)
      yield* wait(5)
      db.set(1, "uno")
      window.dispatchEvent(new Event("online"))
      yield* wait(5)
      expect(container.textContent).toBe("uno")
      expect(lookups).toEqual([1, 1])
    }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect(
  "a reconnect reported by the Online service looks shown results up again",
  () =>
    Effect.gen(function* () {
      reset()
      const reconnects = yield* PubSub.unbounded<void>()
      const online = Layer.succeed(Online, {
        wait: Effect.void,
        reconnects: Stream.fromPubSub(reconnects),
      })
      yield* Effect.gen(function* () {
        const container = document.createElement("div")
        yield* render(Title({ id: () => 1 }), container)
        yield* wait(5)
        db.set(1, "uno")
        yield* PubSub.publish(reconnects, undefined)
        yield* wait(5)
        expect(container.textContent).toBe("uno")
        expect(lookups).toEqual([1, 1])
      }).pipe(Effect.provide(services.pipe(Layer.provide(online))))
    }).pipe(Effect.scoped),
)
