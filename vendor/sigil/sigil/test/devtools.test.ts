import { it } from "@effect/vitest"
import { Context, Effect, Layer, Schedule, Schema } from "effect"
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpRouter,
  HttpServerResponse,
} from "effect/http"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { Devtools } from "sigil/devtools"
import { PageEntry, PageSummary } from "../src/devtools/devtools.ts"
import { h, render } from "sigil/dom"
import { provideService } from "sigil/render"
import { follow } from "sigil/live"
import { EventLog } from "sigil/log"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { Replay } from "sigil/replay"
import { History, Outlet, Route, Router, RouterView } from "sigil/router"
import { Live } from "sigil/server"

/** The router's default `reloadDelay`: invalidations within it reload a match once. */
const reloadDelay = 32

const origin = "http://app.local"
const titles = new Map([[1, "one"]])
const key = Route.keys<{ readonly note: number }>()

const rootRoute = Route.root({})
const noteRoute = Route.make(rootRoute, {
  id: "note",
  path: "notes/:id",
  params: { id: Schema.FiniteFromString },
  // Slower than `slowBeforeLoadMs`: the page reports SIGIL_LOADER_WATERFALL.
  beforeLoad: () => Effect.as(Effect.sleep(5), undefined),
  loader: ({ params }) => Effect.sync(() => titles.get(params.id) ?? "?"),
  reactivityKeys: ({ params }) => [key("note", params.id)],
})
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
const lampRoute = Route.make(rootRoute, { id: "lamp", path: "lamp" })

const pages = [
  Route.page(rootRoute, () => h.main(Outlet())),
  Route.page(noteRoute, (note) => h.h1(() => note.data())),
  Route.page(lampRoute, () =>
    Effect.map(useMachine(lamp), (handle) =>
      h.button(
        { id: "lamp", onClick: () => handle.send.Switch() },
        () => handle.state()._tag,
      ),
    ),
  ),
] as const

/**
 * The server: the live channel, a write that invalidates `note:1`, and the
 * devtools. While `devtools.down`, the log intake answers 503.
 */
const devtools = { down: false, refused: 0 }
const makeServer = () =>
  HttpRouter.toWebHandler(
    Layer.mergeAll(
      Live.route("/live"),
      HttpRouter.add(
        "POST",
        "/write",
        Effect.as(
          Reactivity.invalidate([key("note", 1)]),
          HttpServerResponse.empty({ status: 204 }),
        ),
      ),
      Devtools.layer(),
    ).pipe(Layer.provideMerge(Live.layer({ retry: 20 }))),
    { disableLogger: true },
  )

/** An HttpClient whose fetch calls the server's web handler. */
const clientLayer = (handler: (request: Request) => Promise<Response>) =>
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, (input, init) => {
        const request = new Request(input, init)
        if (!devtools.down || !request.url.endsWith("/__sigil/log"))
          return handler(request)
        devtools.refused++
        return Promise.resolve(new Response("down", { status: 503 }))
      }),
    ),
  )

/** A browser page at /notes/1 sending its log to the devtools and following the live channel. */
const page = Effect.gen(function* () {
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
  yield* follow(`${origin}/live`, { reconnect: Schedule.spaced(20) }).pipe(
    Effect.provideService(Router, router),
    Effect.forkScoped,
  )
  return container
})

const pageLayer = Devtools.layerClient({
  url: `${origin}/__sigil/log`,
  page: "tab-1",
  interval: 20,
}).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      History.layerMemory("/notes/1"),
      Reactivity.layer,
      EventLog.layer(),
    ),
  ),
)

const Json = Schema.fromJsonString(Schema.Unknown)
const encodeJson = Schema.encodeEffect(Json)
const Entries = Schema.Struct({ entries: Schema.Array(PageEntry) })
const resultOf = <A, I>(schema: Schema.Codec<A, I>) =>
  Schema.Struct({ result: schema })
const Content = resultOf(Schema.Struct({ structuredContent: Schema.Unknown }))

/** A JSON-RPC client of the MCP endpoint, speaking the 2025-11-25 Streamable HTTP transport. */
const mcpClient = (client: HttpClient.HttpClient) => {
  let session: string | undefined
  let id = 0
  const post = Effect.fnUntraced(function* (body: object) {
    const response = yield* client.execute(
      HttpClientRequest.post(`${origin}/__sigil/mcp`).pipe(
        HttpClientRequest.setHeaders({
          accept: "application/json, text/event-stream",
          ...(session === undefined
            ? {}
            : {
                "mcp-session-id": session,
                "mcp-protocol-version": "2025-11-25",
              }),
        }),
        HttpClientRequest.bodyText(
          yield* encodeJson({ jsonrpc: "2.0", ...body }),
          "application/json",
        ),
      ),
    )
    session = response.headers["mcp-session-id"] ?? session
    const text = yield* response.text
    // A JSON body, or server-sent events whose data is the JSON-RPC message.
    return text.trimStart().startsWith("{")
      ? text
      : (text
          .split("\n")
          .find((line) => line.startsWith("data:"))
          ?.slice(5) ?? "null")
  })
  const request = <A, I>(
    method: string,
    params: object,
    schema: Schema.Codec<A, I>,
  ) =>
    post({ id: ++id, method, params }).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(schema))),
    )
  return {
    initialize: Effect.gen(function* () {
      const init = yield* request(
        "initialize",
        {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "test", version: "0" },
        },
        resultOf(
          Schema.Struct({ serverInfo: Schema.Struct({ name: Schema.String }) }),
        ),
      )
      yield* post({ method: "notifications/initialized" })
      return init.result
    }),
    tools: Effect.map(
      request(
        "tools/list",
        {},
        resultOf(
          Schema.Struct({
            tools: Schema.Array(Schema.Struct({ name: Schema.String })),
          }),
        ),
      ),
      (reply) => reply.result.tools.map((tool) => tool.name),
    ),
    call: <A, I>(name: string, args: object, schema: Schema.Codec<A, I>) =>
      request("tools/call", { name, arguments: args }, Content).pipe(
        Effect.flatMap((reply) =>
          Schema.decodeUnknownEffect(schema)(reply.result.structuredContent),
        ),
      ),
  }
}

const shown = (entries: ReadonlyArray<PageEntry>) =>
  entries.map((entry) => `${entry.kind} ${entry.name}`)

it.live(
  "a page's log reaches the devtools, and the MCP tools answer from it",
  () =>
    Effect.gen(function* () {
      titles.set(1, "one")
      devtools.down = true
      devtools.refused = 0
      const web = makeServer()
      yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()))

      // Built in the test's Scope: the page and its log sender live until the test ends.
      const services = yield* Layer.build(
        pageLayer.pipe(Layer.provideMerge(clientLayer(web.handler))),
      )
      const container = yield* page.pipe(Effect.provide(services))
      expect(container.querySelector("h1")!.textContent).toBe("one")
      // The intake is down: the page keeps its entries and sends them again.
      yield* Effect.sleep(80)
      expect(devtools.refused).toBeGreaterThan(1)
      devtools.down = false
      yield* Effect.sleep(20)

      // A server write: its keys reach the page through the live channel.
      titles.set(1, "uno")
      yield* Effect.promise(() =>
        web.handler(new Request(`${origin}/write`, { method: "POST" })),
      )
      yield* Effect.sleep(reloadDelay + 100)
      expect(container.querySelector("h1")!.textContent).toBe("uno")

      const client = yield* HttpClient.HttpClient.pipe(Effect.provide(services))
      // GET ${path}/log: every entry once, none lost while the intake was down.
      const raw = yield* client
        .get(`${origin}/__sigil/log`)
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Entries)))
      expect(shown(raw.entries)).toEqual([
        "navigate start",
        "diagnostic SIGIL_LOADER_WATERFALL",
        "loader note",
        "navigate commit",
        "invalidate live",
        "reload note",
        "loader note",
      ])
      expect(raw.entries.map((entry) => entry.seq)).toEqual([
        1, 2, 3, 4, 5, 6, 7,
      ])

      const mcp = mcpClient(client)
      expect((yield* mcp.initialize).serverInfo.name).toBe("sigil-devtools")
      expect([...(yield* mcp.tools)].sort()).toEqual([
        "get_diagnostics",
        "get_log",
        "get_recording",
        "get_trace",
        "go_to",
        "list_pages",
      ])

      const listed = yield* mcp.call(
        "list_pages",
        {},
        Schema.Struct({ pages: Schema.Array(PageSummary) }),
      )
      expect(listed.pages).toMatchObject([
        { page: "tab-1", entries: 7, lastSeq: 7 },
      ])

      const live = yield* mcp.call(
        "get_log",
        { page: "tab-1", kinds: ["invalidate", "reload"] },
        Entries,
      )
      expect(live.entries.map((entry) => [entry.kind, entry.detail])).toEqual([
        ["invalidate", { from: "live", keys: ["note:1"] }],
        ["reload", { match: "note|[1]|", shown: true }],
      ])
      const later = yield* mcp.call("get_log", { since: 5, limit: 1 }, Entries)
      expect(later.entries.map((entry) => entry.seq)).toEqual([6])

      const start = raw.entries[0]!
      const trace = yield* mcp.call(
        "get_trace",
        { traceId: start.traceId },
        Entries,
      )
      expect(shown(trace.entries)).toEqual([
        "navigate start",
        "diagnostic SIGIL_LOADER_WATERFALL",
        "loader note",
        "navigate commit",
      ])

      const diagnostics = yield* mcp.call(
        "get_diagnostics",
        {},
        Schema.Struct({ diagnostics: Schema.Array(Schema.Unknown) }),
      )
      expect(diagnostics.diagnostics).toMatchObject([
        {
          page: "tab-1",
          code: "SIGIL_LOADER_WATERFALL",
          level: "Warning",
          where: expect.stringContaining('beforeLoad of "/notes/:id"'),
          what: expect.stringContaining("took longer than `slowBeforeLoadMs`"),
          fix: expect.stringContaining("load data in `loader`"),
          traceId: start.traceId,
        },
      ])
    }).pipe(Effect.scoped),
)

it.live(
  "the intake keeps each entry once and refuses what is not a batch",
  () =>
    Effect.gen(function* () {
      devtools.down = false
      const web = makeServer()
      yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()))
      const client = yield* HttpClient.HttpClient.pipe(
        Effect.provide(clientLayer(web.handler)),
      )
      const post = (body: unknown) =>
        encodeJson(body).pipe(
          Effect.flatMap((text) =>
            client.execute(
              HttpClientRequest.post(`${origin}/__sigil/log`).pipe(
                HttpClientRequest.bodyText(text, "application/json"),
              ),
            ),
          ),
          Effect.map((response) => response.status),
        )
      const entry = (seq: number) => ({
        seq,
        at: seq,
        kind: "transition",
        name: "save",
        detail: { from: "Idle", to: "Saving" },
      })
      // A post that arrived but whose answer was lost is sent again with the next entries.
      expect(yield* post({ page: "x", entries: [entry(1)] })).toBe(200)
      expect(yield* post({ page: "x", entries: [entry(1), entry(2)] })).toBe(
        200,
      )
      expect(yield* post({ page: "x", entries: [{ seq: "one" }] })).toBe(400)
      const raw = yield* client
        .get(`${origin}/__sigil/log`)
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Entries)))
      expect(raw.entries.map((entry) => entry.seq)).toEqual([1, 2])
    }).pipe(Effect.scoped),
)

it.live(
  "an agent reads a page's recording and makes it travel through the MCP tools",
  () =>
    Effect.gen(function* () {
      devtools.down = false
      const web = makeServer()
      yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()))
      const services = yield* Layer.build(
        Devtools.layerClient({
          url: `${origin}/__sigil/log`,
          page: "tab-2",
          interval: 20,
        }).pipe(
          Layer.provideMerge(Replay.layer),
          Layer.provideMerge(
            Layer.mergeAll(
              History.layerMemory("/lamp"),
              Reactivity.layer,
              EventLog.layer(),
            ),
          ),
          Layer.provideMerge(clientLayer(web.handler)),
        ),
      )
      const container = yield* page.pipe(Effect.provide(services))
      const lampButton = () => container.querySelector<HTMLElement>("#lamp")!
      lampButton().click()
      lampButton().click()
      expect(lampButton().textContent).toBe("Off")
      yield* Effect.sleep(60)

      const client = yield* HttpClient.HttpClient.pipe(Effect.provide(services))
      const mcp = mcpClient(client)
      yield* mcp.initialize
      const session = yield* mcp.call(
        "get_recording",
        { page: "tab-2" },
        Schema.Struct({ entries: Schema.Array(Schema.Unknown) }),
      )
      const transitions = (
        session.entries as ReadonlyArray<{
          readonly seq: number
          readonly kind: string
          readonly detail: unknown
        }>
      ).filter((entry) => entry.kind === "transition")
      expect(transitions.map((entry) => entry.detail)).toMatchObject([
        { actor: "lamp#1", event: "Switch", state: { _tag: "On" } },
        { actor: "lamp#1", event: "Switch", state: { _tag: "Off" } },
      ])

      const queued = Schema.Struct({ queued: Schema.Boolean })
      expect(
        yield* mcp.call(
          "go_to",
          { page: "tab-2", seq: transitions[0]!.seq },
          queued,
        ),
      ).toEqual({ queued: true })
      yield* Effect.sleep(80)
      expect(lampButton().textContent).toBe("On")
      // The page is read-only while it shows the past.
      lampButton().click()
      expect(lampButton().textContent).toBe("On")

      yield* mcp.call("go_to", { page: "tab-2" }, queued)
      yield* Effect.sleep(80)
      expect(lampButton().textContent).toBe("Off")
      expect(
        (yield* mcp.call("go_to", { page: "nobody", seq: 1 }, queued)).queued,
      ).toBe(false)
    }).pipe(Effect.scoped),
)
