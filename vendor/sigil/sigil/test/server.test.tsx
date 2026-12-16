import { it } from "@effect/vitest"
import { Context, Effect, Layer, Schedule, Schema, Scope } from "effect"
import {
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { start } from "sigil/dom"
import { follow, origin, originHeader } from "sigil/live"
import { History, Outlet, Route, Router, RouterState } from "sigil/router"
import { Live, renderPage, singleFlight, stateScript } from "sigil/server"

/** The router's default `reloadDelay`: invalidations within it reload a match once. */
const reloadDelay = 32

/**
 * One app, run on a server (HttpRouter, `renderPage`, `Live`) and in a
 * browser (happy-dom, `Router`, `follow`), talking over a fetch-shaped
 * HttpClient that calls the server's web handler.
 */

const key = Route.keys<{ readonly notes: void; readonly note: number }>()

/** The database both sides see; on a real app the browser's side would call an API. */
const db = new Map<number, string>()
const reset = () => {
  db.clear()
  db.set(1, "one")
  db.set(2, "two")
}

class Notes extends Context.Service<
  Notes,
  {
    readonly list: Effect.Effect<ReadonlyArray<string>>
    readonly get: (id: number) => Effect.Effect<string, "missing">
    readonly rename: (id: number, title: string) => Effect.Effect<void>
  }
>()("test/Notes") {
  /** The server's: writes invalidate their keys through `Reactivity`. */
  static readonly server = Layer.effect(
    Notes,
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity
      return Notes.of({
        list: Effect.sync(() => [...db.values()]),
        get: (id) =>
          Effect.suspend(() => {
            const title = db.get(id)
            return title === undefined
              ? Effect.fail("missing" as const)
              : Effect.succeed(title)
          }),
        rename: (id, title) =>
          reactivity.mutation(
            [key("note", id), key("notes")],
            Effect.sync(() => void db.set(id, title)),
          ),
      })
    }),
  )

  /** The browser's: counts the loads that reach the backend. */
  static readonly browser = (loads: Array<string>) =>
    Layer.succeed(
      Notes,
      Notes.of({
        list: Effect.sync(() => {
          loads.push("list")
          return [...db.values()]
        }),
        get: (id) =>
          Effect.suspend(() => {
            loads.push(`note ${id}`)
            const title = db.get(id)
            return title === undefined
              ? Effect.fail("missing" as const)
              : Effect.succeed(title)
          }),
        rename: () => Effect.die("the browser writes through the server"),
      }),
    )
}

const rootRoute = Route.root({
  meta: () => ({ title: "notes" }),
  notFoundComponent: () => <p>gone</p>,
  errorComponent: () => <p>broken</p>,
})
const listRoute = Route.make(rootRoute, {
  path: "notes",
  loader: () => Notes.use((notes) => notes.list),
  schema: Schema.Array(Schema.String),
  reactivityKeys: () => [key("notes")],
})
const noteRoute = Route.make(listRoute, {
  path: ":id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) =>
    Notes.use((notes) => notes.get(params.id)).pipe(
      Effect.mapError(() => Route.notFound()),
    ),
  schema: Schema.String,
  reactivityKeys: ({ params }) => [key("note", params.id)],
  meta: ({ data }) => (data === undefined ? {} : { title: data }),
})
const oldRoute = Route.make(rootRoute, {
  path: "old",
  beforeLoad: () =>
    Effect.fail(Route.redirect(noteRoute, { params: { id: 1 } })),
})
const brokenRoute = Route.make(rootRoute, {
  path: "broken",
  loader: () => Effect.fail("down"),
})

const pages = [
  Route.page(rootRoute, () => (
    <main>
      <Outlet />
    </main>
  )),
  Route.page(listRoute, (list) => (
    <section>
      <ul>{() => list.data().join(",")}</ul>
      <Outlet />
    </section>
  )),
  Route.page(noteRoute, (note) => <h1>{() => note.data()}</h1>),
  Route.page(oldRoute, () => <p>old</p>),
  Route.page(brokenRoute, () => <p>never</p>),
] as const

const options = { root: rootRoute, pages }

/** The server's services without HTTP, for `renderPage` alone. */
const serverServices = Notes.server.pipe(Layer.provideMerge(Reactivity.layer))

const encodeState = Schema.encodeEffect(Schema.fromJsonString(RouterState))
const decodeState = Schema.decodeEffect(Schema.fromJsonString(RouterState))

/**
 * The server: the live channel at /live, a page render at /page/*, and a
 * single-flight rename at POST /rename/:id?title=…&href=…
 */
const Page = Schema.Struct({
  status: Schema.Number,
  html: Schema.String,
  state: RouterState,
})

const serverRoutes = Layer.mergeAll(
  Live.route("/live"),
  HttpRouter.add(
    "GET",
    "/page",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const href =
        new URL(request.url, "http://server.local").searchParams.get("href") ??
        "/"
      const page = yield* renderPage(href, options)
      return HttpServerResponse.text(
        yield* Schema.encodeEffect(Schema.fromJsonString(Page))(page),
      )
    }),
  ),
  HttpRouter.add(
    "POST",
    "/rename/:id",
    Live.withOrigin(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://server.local")
        const id = Number(url.pathname.split("/").at(-1))
        const result = yield* singleFlight(
          Notes.use((notes) =>
            notes.rename(id, url.searchParams.get("title") ?? ""),
          ),
          { ...options, href: url.searchParams.get("href") ?? "/" },
        )
        return HttpServerResponse.text(yield* encodeState(result.state))
      }),
    ),
  ),
)

const makeServer = () =>
  HttpRouter.toWebHandler(
    serverRoutes.pipe(
      Layer.provideMerge(Notes.server),
      Layer.provideMerge(Live.layer({ retry: 20 })),
    ),
    { disableLogger: true },
  )

/** A fetch-shaped HttpClient that calls `handler`; `drop()` cuts every open response. */
const clientOf = (server: {
  current: (request: Request) => Promise<Response>
}) => {
  const drops = new Set<() => void>()
  /** The response's body, through a stream the test can cut. */
  const cuttable = (response: Response, signal: AbortSignal) => {
    const reader = response.body!.getReader()
    let controller!: ReadableStreamController<Uint8Array>
    const drop = () => {
      drops.delete(drop)
      controller.error(new Error("connection lost"))
      void reader.cancel()
    }
    signal.addEventListener("abort", () => void reader.cancel())
    return new Response(
      new ReadableStream<Uint8Array>({
        start: (c) => {
          controller = c
          drops.add(drop)
        },
        pull: (c) =>
          reader.read().then(
            (chunk) => {
              if (!chunk.done) {
                c.enqueue(chunk.value)
                return
              }
              drops.delete(drop)
              c.close()
            },
            () => {
              drops.delete(drop)
            },
          ),
        cancel: () => {
          drops.delete(drop)
          return reader.cancel()
        },
      }),
      { status: response.status, headers: response.headers },
    )
  }
  const client = HttpClient.make((request, url, signal) =>
    Effect.promise(() =>
      server.current(
        new Request(url, {
          method: request.method,
          headers: request.headers,
          signal,
        }),
      ),
    ).pipe(
      Effect.map((response) =>
        HttpClientResponse.fromWeb(request, cuttable(response, signal)),
      ),
    ),
  )
  return { client, drop: () => [...drops].forEach((drop) => drop()) }
}

/** The browser: a router at `url` rendered in a container, following the live channel. */
const browser = Effect.fnUntraced(function* (
  url: string,
  args: {
    readonly client: HttpClient.HttpClient
    readonly state?: RouterState
    readonly container?: HTMLElement
    readonly reloadDelay?: number
  },
) {
  const loads: Array<string> = []
  const scope = yield* Scope.Scope
  const services = yield* Layer.build(
    Layer.mergeAll(
      History.layerMemory(url),
      Reactivity.layer,
      Notes.browser(loads),
    ),
  ).pipe(Scope.provide(scope))
  const container = args.container ?? document.createElement("div")
  // The page the server sent carries its state, as `renderDocument` writes it.
  if (args.state !== undefined) {
    const holder = document.createElement("div")
    holder.innerHTML = stateScript(args.state)
    const script = holder.firstElementChild!
    document.body.append(script)
    yield* Effect.addFinalizer(() => Effect.sync(() => script.remove()))
  }
  const router = yield* Layer.build(
    Router.layer({
      ...options,
      defaults: { reloadDelay: args.reloadDelay ?? reloadDelay },
    }),
  ).pipe(Effect.map(Context.get(Router)), Effect.provide(services))
  // A server-rendered container is adopted; an empty one is rendered.
  yield* start(container).pipe(
    Effect.provideService(Router, router),
    Effect.provide(services),
  )
  yield* router.settled
  const live = (lastEventId?: string) =>
    follow("/live", { reconnect: Schedule.spaced(20), lastEventId }).pipe(
      Effect.provideService(Router, router),
      Effect.provideService(HttpClient.HttpClient, args.client),
      Effect.provide(services),
      Effect.forkScoped,
    )
  return {
    container,
    router,
    loads,
    live,
    history: Context.get(services, History),
  }
})

interface TestServer {
  readonly current: (request: Request) => Promise<Response>
  readonly restart: Effect.Effect<void>
  readonly write: (id: number, title: string) => Effect.Effect<void>
  readonly render: (href: string) => Effect.Effect<typeof Page.Type>
}

/** Runs a test against a fresh server and database. */
const run = Effect.fnUntraced(function* <A, E>(
  effect: (server: TestServer) => Effect.Effect<A, E, Scope.Scope>,
) {
  reset()
  let web = makeServer()
  const call = (request: Request) =>
    Effect.promise(() => web.handler(request).then((r) => r.text()))
  const server = {
    current: (request: Request) => web.handler(request),
    restart: Effect.promise(() => web.dispose()).pipe(
      Effect.andThen(
        Effect.sync(() => {
          web = makeServer()
        }),
      ),
    ),
    /** A write that happens on the server, from another user. */
    write: (id: number, title: string) =>
      Effect.asVoid(
        call(
          new Request(
            `http://server.local/rename/${id}?title=${title}&href=/`,
            { method: "POST" },
          ),
        ),
      ),
    /** The server render of `href`, as a page request would get it. */
    render: (href: string) =>
      call(new Request(`http://server.local/page?href=${href}`)).pipe(
        Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Page))),
        Effect.orDie,
      ),
  }
  yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()))
  return yield* effect(server)
}, Effect.scoped)

const wait = (ms: number) => Effect.sleep(ms)
const text = (container: HTMLElement) => ({
  list: container.querySelector("ul")?.textContent,
  note: container.querySelector("h1")?.textContent,
})

it.effect(
  "renderPage: the page's HTML, its title and the data to hand over",
  () =>
    run(() =>
      Effect.gen(function* () {
        const page = yield* renderPage("/notes/1", options)
        expect(page.status).toBe(200)
        expect(page.head.title).toBe("one")
        const container = document.createElement("div")
        container.innerHTML = page.html
        expect(text(container)).toEqual({ list: "one,two", note: "one" })
        expect(page.state.matches.map((match) => match.data)).toEqual([
          ["one", "two"],
          "one",
        ])
        expect(stateScript({ matches: [], keys: ["</script>"] })).not.toContain(
          '</script>"',
        )
      }).pipe(Effect.provide(serverServices)),
    ),
)

it.effect("renderPage: a redirect is a 302, not a second navigation", () =>
  Effect.gen(function* () {
    const page = yield* renderPage("/old", options)
    expect(page).toMatchObject({ status: 302, location: "/notes/1", html: "" })
  }).pipe(Effect.provide(serverServices)),
)

it.effect(
  "renderPage: 404 for an unknown URL and a loader's NotFound, 500 for a failure",
  () =>
    run(() =>
      Effect.gen(function* () {
        const unknown = yield* renderPage("/nowhere", options)
        expect(unknown.status).toBe(404)
        expect(unknown.html).toContain("gone")
        const missing = yield* renderPage("/notes/9", options)
        expect(missing.status).toBe(404)
        expect(missing.html).toContain("gone")
        const broken = yield* renderPage("/broken", options)
        expect(broken.status).toBe(500)
        expect(broken.html).toContain("broken")
      }).pipe(Effect.provide(serverServices)),
    ),
)

it.live("a write on the server updates every following page", () =>
  run((server) =>
    Effect.gen(function* () {
      const { client } = clientOf(server)
      const page = yield* browser("/notes/1", { client })
      yield* page.live()
      yield* wait(30)
      page.loads.length = 0
      yield* server.write(1, "uno")
      yield* wait(80)
      expect(text(page.container)).toEqual({ list: "uno,two", note: "uno" })
      expect(page.loads.toSorted()).toEqual(["list", "note 1"])
    }),
  ),
)

it.live("after a lost connection, the writes made meanwhile are replayed", () =>
  run((server) =>
    Effect.gen(function* () {
      const connection = clientOf(server)
      const page = yield* browser("/notes/1", { client: connection.client })
      yield* page.live()
      yield* wait(30)
      connection.drop()
      // Only note 2 changes while the page is offline.
      yield* server.write(2, "deux")
      page.loads.length = 0
      yield* wait(150)
      // The replayed keys reload the list; note 1 is not touched (a refresh would reload it).
      expect(text(page.container)).toEqual({ list: "one,deux", note: "one" })
      expect(page.loads).toEqual(["list"])
    }),
  ),
)

it.live(
  "a server that lost the history sends reset: every keyed loader reloads",
  () =>
    run((server) =>
      Effect.gen(function* () {
        const connection = clientOf(server)
        const page = yield* browser("/notes/1", { client: connection.client })
        yield* page.live()
        yield* wait(30)
        yield* server.write(2, "deux")
        yield* wait(80)
        yield* server.restart
        connection.drop()
        db.set(1, "uno") // a change the new server never published
        page.loads.length = 0
        yield* wait(150)
        expect(text(page.container)).toEqual({ list: "uno,deux", note: "uno" })
        expect(page.loads.toSorted()).toEqual(["list", "note 1"])
      }),
    ),
)

it.live(
  "server render, then the browser takes over without loading again",
  () =>
    run((server) =>
      Effect.gen(function* () {
        const rendered = yield* server.render("/notes/1")
        const { client } = clientOf(server)
        const container = document.createElement("div")
        container.innerHTML = rendered.html
        const heading = container.querySelector("h1")!
        const item = container.querySelector("ul")!.firstChild
        const page = yield* browser("/notes/1", {
          client,
          state: rendered.state,
          container,
        })
        // The server's nodes are the page's nodes now.
        expect(page.container.querySelector("h1")).toBe(heading)
        expect(page.container.querySelectorAll("h1")).toHaveLength(1)
        expect(page.container.querySelector("ul")!.firstChild).toBe(item)
        // No loader ran in the browser for the first page.
        expect(page.loads).toEqual([])
        expect(text(page.container)).toEqual({ list: "one,two", note: "one" })
        // Later navigations are the browser's.
        page.history.push("/notes/2")
        yield* page.router.settled
        expect(page.loads).toEqual(["note 2"])
        expect(text(page.container).note).toBe("two")
      }),
    ),
)

it.live(
  "a live query with SSR: writes between the render and the connection are not lost",
  () =>
    run((server) =>
      Effect.gen(function* () {
        const rendered = yield* server.render("/notes/1")
        expect(rendered.state.live).toBeDefined()
        // Someone writes while the page is on its way to the browser.
        yield* server.write(1, "uno")
        const { client } = clientOf(server)
        const container = document.createElement("div")
        container.innerHTML = rendered.html
        const page = yield* browser("/notes/1", {
          client,
          state: rendered.state,
          container,
        })
        expect(text(page.container).note).toBe("one")
        // `follow` replays from the live id of the state the router started from.
        yield* page.live()
        yield* wait(80)
        expect(text(page.container)).toEqual({ list: "uno,two", note: "uno" })
      }),
    ),
)

it.live(
  "a single-flight write brings the new data: the browser loads nothing",
  () =>
    run((server) =>
      Effect.gen(function* () {
        const { client } = clientOf(server)
        // No collect window: the echo arrives after the write's own invalidation.
        const page = yield* browser("/notes/1", { client, reloadDelay: 0 })
        yield* page.live()
        yield* wait(30)
        page.loads.length = 0
        const response = yield* client.execute(
          HttpClientRequest.post(
            `http://server.local/rename/1?title=uno&href=/notes/1`,
          ).pipe(HttpClientRequest.setHeader(originHeader, origin())),
        )
        const state = yield* decodeState(yield* response.text)
        expect(state.keys.toSorted()).toEqual(["note:1", "notes"])
        expect(state.matches.map((match) => match.data)).toEqual([
          ["uno", "two"],
          "uno",
        ])
        yield* page.router.apply(state)
        expect(text(page.container)).toEqual({ list: "uno,two", note: "uno" })
        // Neither the write's invalidation nor its echo over the live channel reloads.
        yield* wait(100)
        expect(page.loads).toEqual([])
        expect(text(page.container)).toEqual({ list: "uno,two", note: "uno" })
      }),
    ),
)

it.live("the live channel skips the echo of this page's own writes", () =>
  run((server) =>
    Effect.gen(function* () {
      const { client } = clientOf(server)
      const page = yield* browser("/notes/1", { client })
      yield* page.live()
      yield* wait(30)
      page.loads.length = 0
      const rename = (title: string, from: string) =>
        client.execute(
          HttpClientRequest.post(
            `http://server.local/rename/1?title=${title}&href=/notes/1`,
          ).pipe(HttpClientRequest.setHeader(originHeader, from)),
        )
      // This page sent it: it handled the keys itself, the echo is ignored.
      yield* rename("uno", origin())
      yield* wait(80)
      expect(page.loads).toEqual([])
      // Another page sent it: the keys reload here.
      yield* rename("eins", "another-page")
      yield* wait(80)
      expect(page.loads.toSorted()).toEqual(["list", "note 1"])
      expect(text(page.container).note).toBe("eins")
    }),
  ),
)
