// @effect-diagnostics-next-line nodeBuiltinImport:off -- NodeHttpServer takes a Node server
import { createServer } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { it } from "@effect/vitest"
import { Context, Effect, Fiber, Layer, Schema } from "effect"
import {
  FetchHttpClient,
  HttpClient,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import { component, provideService, Show } from "sigil/render"
import { useMachine, valueMachine } from "sigil/machine"
import { Query, QueryClient } from "sigil/query"
import { History, Outlet, Route, Router, RouterView } from "sigil/router"
import { renderPage, singleFlight, Live } from "sigil/server"
// test driver: whether a component is shown, written from outside any component
import { signal } from "../src/signal/core.ts"

/**
 * End-to-end cancellation through a real HTTP server: the browser side asks
 * with Effect's `HttpClient` (fetch), the server is Effect's `NodeHttpServer`
 * whose handlers wait until interrupted. When the component, the route match
 * or the machine state that asked goes away, the browser fiber is interrupted,
 * fetch aborts the request, the socket closes, and the server interrupts the
 * handler's fiber.
 */

interface Calls {
  /** Requests the server started, by name. */
  readonly started: Array<string>
  /** Requests whose handler fiber was interrupted, by name. */
  readonly interrupted: Array<string>
  /** Requests answered, by name. */
  readonly answered: Array<string>
}

class Calls_ extends Context.Service<Calls_, Calls>()("test/cancel/Calls") {}

/** `GET /slow/:name` waits until `release` holds the name, then answers it. */
const released = new Set<string>()

const slow = HttpRouter.add(
  "GET",
  "/slow/:name",
  Effect.gen(function* () {
    const calls = yield* Calls_
    const { name } = yield* HttpRouter.schemaPathParams(
      Schema.Struct({ name: Schema.String }),
    )
    calls.started.push(name)
    return yield* Effect.gen(function* () {
      while (!released.has(name)) yield* Effect.sleep(2)
      calls.answered.push(name)
      return HttpServerResponse.text(name)
    }).pipe(
      Effect.onInterrupt(() => Effect.sync(() => calls.interrupted.push(name))),
    )
  }).pipe(Effect.orDie),
)

/** The server: a real Node HTTP server on a free port. Returns its origin. */
const startServer = Effect.fnUntraced(function* (
  routes: typeof serverRoutes | Layer.Layer<never>,
) {
  released.clear()
  const calls: Calls = { started: [], interrupted: [], answered: [] }
  const context = yield* Layer.build(
    HttpRouter.serve(Layer.mergeAll(slow, routes, HttpRouter.cors()), {
      disableLogger: true,
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0 })),
      Layer.provide(Layer.succeed(Calls_, calls)),
      Layer.provideMerge(Live.layer()),
    ),
  )
  const server = Context.get(context, HttpServer.HttpServer)
  return { calls, origin: HttpServer.formatAddress(server.address) }
})

/** Waits until `ok()` holds, for at most a second. */
const until = Effect.fnUntraced(function* (ok: () => boolean, what: string) {
  for (let i = 0; i < 200; i++) {
    if (ok()) return
    yield* Effect.sleep(5)
  }
  throw new Error(`timed out waiting: ${what}`)
})

/** The browser's HttpClient: fetch. */
const browser = Layer.mergeAll(
  FetchHttpClient.layer,
  QueryClient.layer.pipe(Layer.provideMerge(Reactivity.layer)),
)

const getText = (url: string) =>
  HttpClient.get(url).pipe(
    Effect.flatMap((response) => response.text),
    Effect.orDie,
  )

/** Where the browser side asks: set by each test once its server listens. */
let origin = ""

const slowQuery = Query.make({
  name: "slow",
  arg: Schema.String,
  lookup: (name: string) => getText(`${origin}/slow/${name}`),
})

const QueryReader = component((props: { readonly name: string }) =>
  Effect.map(
    slowQuery.use(() => props.name),
    (result) => h.span(() => result()._tag),
  ),
)

const save = valueMachine({
  name: "save",
  schema: Schema.String,
  initial: "task",
  task: {
    success: Schema.String,
    run: ({ value }) => getText(`${origin}/slow/${value}`),
  },
})

const Saver = component(() =>
  Effect.gen(function* () {
    const saving = yield* useMachine(save)
    saving.run()
    return h.span(() => (saving.running() ? "saving" : "idle"))
  }),
)

it.live(
  "removing a component interrupts its query's request on the server",
  () =>
    Effect.gen(function* () {
      const server = yield* startServer(Layer.empty)
      origin = server.origin
      const shown = signal(true)
      const container = document.createElement("div")
      yield* render(
        h.div(
          Show({ when: shown, children: () => QueryReader({ name: "q" }) }),
        ),
        container,
      )
      yield* until(() => server.calls.started.includes("q"), "query started")
      shown.set(false)
      yield* until(
        () => server.calls.interrupted.includes("q"),
        "query interrupted on the server",
      )
      expect(server.calls.answered).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(browser)),
)

it.live(
  "a lookup shared by two components runs until the last one is removed",
  () =>
    Effect.gen(function* () {
      const server = yield* startServer(Layer.empty)
      origin = server.origin
      const first = signal(true)
      const second = signal(true)
      const container = document.createElement("div")
      yield* render(
        h.div(
          Show({ when: first, children: () => QueryReader({ name: "s" }) }),
          Show({ when: second, children: () => QueryReader({ name: "s" }) }),
        ),
        container,
      )
      yield* until(() => server.calls.started.includes("s"), "query started")
      first.set(false)
      yield* Effect.sleep(50)
      // One reader is left: the request goes on.
      expect(server.calls.interrupted).toEqual([])
      second.set(false)
      yield* until(
        () => server.calls.interrupted.includes("s"),
        "query interrupted once nobody reads it",
      )
      expect(server.calls.started).toEqual(["s"])
    }).pipe(Effect.scoped, Effect.provide(browser)),
)

it.live(
  "an argument that changes to an equal one keeps its lookup running",
  () =>
    Effect.gen(function* () {
      const server = yield* startServer(Layer.empty)
      origin = server.origin
      const tick = signal(0)
      const Reader = component(() =>
        Effect.map(
          slowQuery.use(() => (tick(), "same")),
          (result) => h.span(() => result()._tag),
        ),
      )
      yield* render(Reader(), document.createElement("div"))
      yield* until(() => server.calls.started.includes("same"), "started")
      tick.set(1)
      yield* Effect.sleep(50)
      expect(server.calls.interrupted).toEqual([])
      expect(server.calls.started).toEqual(["same"])
    }).pipe(Effect.scoped, Effect.provide(browser)),
)

it.live(
  "a settled query result stays cached after its component is removed",
  () =>
    Effect.gen(function* () {
      const server = yield* startServer(Layer.empty)
      origin = server.origin
      released.add("done")
      const shown = signal(true)
      const container = document.createElement("div")
      yield* render(
        h.div(
          Show({ when: shown, children: () => QueryReader({ name: "done" }) }),
        ),
        container,
      )
      yield* until(() => container.textContent === "Success", "query answered")
      shown.set(false)
      const client = yield* QueryClient
      expect(client.size()).toBe(1)
      expect(server.calls.interrupted).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(browser)),
)

it.live(
  "removing a component interrupts its machine's task and its request on the server",
  () =>
    Effect.gen(function* () {
      const server = yield* startServer(Layer.empty)
      origin = server.origin
      const shown = signal(true)
      const container = document.createElement("div")
      yield* render(
        h.div(Show({ when: shown, children: () => Saver() })),
        container,
      )
      yield* until(() => server.calls.started.includes("task"), "task started")
      expect(container.textContent).toBe("saving")
      shown.set(false)
      yield* until(
        () => server.calls.interrupted.includes("task"),
        "task interrupted on the server",
      )
    }).pipe(Effect.scoped, Effect.provide(browser)),
)

const rootRoute = Route.root()
const homeRoute = Route.make(rootRoute, { path: "home" })
const loaderRoute = Route.make(rootRoute, {
  path: "loader",
  loader: () => getText(`${origin}/slow/loader`),
})
const queryRoute = Route.make(rootRoute, {
  path: "query",
  loader: () => slowQuery.get("loader-query"),
})
/** Each load asks `reload-<n>`: the first is answered, later ones wait. */
let reloads = 0
const reloadKey = Route.keys<{ readonly page: void }>()
const reloadOptions = {
  loader: () =>
    Effect.suspend(() => getText(`${origin}/slow/reload-${reloads++}`)),
  reactivityKeys: () => [reloadKey("page")],
}
/** Stale at once: going back to it reloads in the background. */
const reloadRoute = Route.make(rootRoute, { path: "reload", ...reloadOptions })
/** Fresh for a minute: only its key reloads it. */
const keyedRoute = Route.make(rootRoute, {
  path: "keyed",
  staleTime: 60_000,
  ...reloadOptions,
})
const pages = [
  Route.page(rootRoute, () => h.main(Outlet())),
  Route.page(homeRoute, () => h.p("home")),
  Route.page(loaderRoute, (match) => h.p(() => match.data())),
  Route.page(queryRoute, (match) => h.p(() => match.data())),
  Route.page(reloadRoute, (match) => h.p(() => match.data())),
  Route.page(keyedRoute, (match) => h.p(() => match.data())),
] as const

for (const [route, name] of [
  [loaderRoute, "loader"],
  [queryRoute, "loader-query"],
] as const)
  it.live(
    `navigating away from ${route.href()} interrupts its loader's request on the server`,
    () =>
      Effect.gen(function* () {
        const server = yield* startServer(Layer.empty)
        origin = server.origin
        const router = yield* Layer.build(
          Router.layer({ root: rootRoute, pages }),
        ).pipe(Effect.map(Context.get(Router)))
        const container = document.createElement("div")
        yield* render(provideService(RouterView(), Router, router), container)
        yield* until(
          () => server.calls.started.includes(name),
          "loader started",
        )
        yield* router.navigate(homeRoute)
        yield* router.settled
        expect(container.textContent).toBe("home")
        yield* until(
          () => server.calls.interrupted.includes(name),
          "loader interrupted on the server",
        )
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(browser, History.layerMemory(route.href()))),
      ),
  )

for (const [how, route] of [
  ["revalidation", reloadRoute],
  ["keyed reload", keyedRoute],
] as const)
  it.live(
    `navigating away from a shown page interrupts its ${how} on the server`,
    () =>
      Effect.gen(function* () {
        const server = yield* startServer(Layer.empty)
        origin = server.origin
        reloads = 0
        released.add("reload-0")
        const router = yield* Layer.build(
          Router.layer({ root: rootRoute, pages }),
        ).pipe(Effect.map(Context.get(Router)))
        const container = document.createElement("div")
        yield* render(provideService(RouterView(), Router, router), container)
        yield* router.settled
        expect(container.textContent).toBe("reload-0")
        if (how === "revalidation") {
          // Back to a stale page: it shows the cached data and reloads in the background.
          yield* router.navigate(homeRoute)
          yield* router.settled
          yield* router.navigate(route)
          yield* router.settled
          expect(container.textContent).toBe("reload-0")
        } else yield* Reactivity.invalidate([reloadKey("page")])
        yield* until(
          () => server.calls.started.includes("reload-1"),
          `${how} started`,
        )
        yield* router.navigate(homeRoute)
        yield* router.settled
        yield* until(
          () => server.calls.interrupted.includes("reload-1"),
          `${how} interrupted on the server`,
        )
        // The answer from before the invalidation is not kept as fresh: coming back loads again.
        yield* router.navigate(route)
        yield* until(
          () => server.calls.started.includes("reload-2"),
          "the next visit loads again",
        )
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(browser, History.layerMemory(route.href()))),
      ),
  )

it.live(
  "a query lookup a loader still waits on keeps running when a component reading it leaves",
  () =>
    Effect.gen(function* () {
      const server = yield* startServer(Layer.empty)
      origin = server.origin
      const shown = signal(true)
      const container = document.createElement("div")
      yield* render(
        h.div(
          Show({
            when: shown,
            children: () => QueryReader({ name: "loader-query" }),
          }),
        ),
        container,
      )
      yield* until(
        () => server.calls.started.includes("loader-query"),
        "query started",
      )
      // The /query loader joins the same lookup, then the component leaves.
      const router = yield* Layer.build(
        Router.layer({ root: rootRoute, pages }),
      ).pipe(Effect.map(Context.get(Router)))
      yield* Effect.sleep(20)
      shown.set(false)
      yield* Effect.sleep(50)
      expect(server.calls.interrupted).toEqual([])
      released.add("loader-query")
      yield* router.settled
      expect(router.matches().at(-1)!.data.peek()).toBe("loader-query")
      expect(server.calls.started).toEqual(["loader-query"])
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(browser, History.layerMemory("/query"))),
    ),
)

/** Server pieces: a loader that waits until interrupted, run by `renderPage` and `singleFlight`. */
const serverLog: Array<string> = []
const serverRoot = Route.root()
const waitingKey = Route.keys<{ readonly waiting: void }>()
const waitingRoute = Route.make(serverRoot, {
  path: "waiting",
  reactivityKeys: () => [waitingKey("waiting")],
  loader: () =>
    Effect.never.pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => serverLog.push("loader interrupted")),
      ),
    ),
})
const serverPages = [
  Route.page(serverRoot, () => h.main(Outlet())),
  Route.page(waitingRoute, () => h.p("waiting")),
] as const

const serverRoutes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/render",
    Effect.gen(function* () {
      serverLog.push("render started")
      const page = yield* renderPage("/waiting", {
        root: serverRoot,
        pages: serverPages,
      })
      return HttpServerResponse.text(page.html)
    }),
  ),
  HttpRouter.add(
    "POST",
    "/write",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const stage = new URL(request.url, "http://x").searchParams.get("stage")
      serverLog.push(`write ${stage} started`)
      const result = yield* singleFlight(
        stage === "write"
          ? Effect.never.pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => serverLog.push("write interrupted")),
              ),
            )
          : // Invalidates the page's loader, which then runs for the answer.
            Effect.flatMap(Reactivity.Reactivity, (reactivity) =>
              reactivity.invalidate([waitingKey("waiting")]),
            ),
        { root: serverRoot, pages: serverPages, href: "/waiting" },
      )
      return yield* HttpServerResponse.json(result.state)
    }).pipe(Effect.orDie),
  ),
)

const abortAfter = Effect.fnUntraced(function* (
  request: Effect.Effect<unknown, unknown, HttpClient.HttpClient>,
  started: string,
) {
  const fiber = yield* Effect.forkChild(request)
  yield* until(() => serverLog.includes(started), started)
  yield* Fiber.interrupt(fiber)
})

it.live(
  "a request that leaves interrupts renderPage's loaders on the server",
  () =>
    Effect.gen(function* () {
      serverLog.length = 0
      const server = yield* startServer(serverRoutes)
      yield* abortAfter(getText(`${server.origin}/render`), "render started")
      yield* until(
        () => serverLog.includes("loader interrupted"),
        "renderPage's loader interrupted",
      )
    }).pipe(Effect.scoped, Effect.provide(browser)),
)

for (const stage of ["write", "loaders"] as const)
  it.live(
    `a request that leaves interrupts singleFlight's ${stage} on the server`,
    () =>
      Effect.gen(function* () {
        serverLog.length = 0
        const server = yield* startServer(serverRoutes)
        yield* abortAfter(
          HttpClient.post(`${server.origin}/write?stage=${stage}`).pipe(
            Effect.orDie,
          ),
          `write ${stage} started`,
        )
        yield* until(
          () =>
            serverLog.includes(
              stage === "write" ? "write interrupted" : "loader interrupted",
            ),
          `singleFlight's ${stage} interrupted`,
        )
      }).pipe(Effect.scoped, Effect.provide(browser)),
  )
