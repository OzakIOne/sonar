// @effect-diagnostics-next-line nodeBuiltinImport:off -- NodeHttpServer takes a Node server
import { createServer } from "node:http"
import { NodeHttpClient, NodeHttpServer } from "@effect/platform-node"
import { it } from "@effect/vitest"
import { Context, Effect, Layer, Queue, Schedule, Schema, Stream } from "effect"
import {
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServer,
  HttpServerResponse,
} from "effect/http"
import { expect } from "vitest"
import { render } from "sigil/dom"
import { component, For } from "sigil/render"
import { EventLog } from "sigil/log"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { Port } from "sigil/port"
import { Replay } from "sigil/replay"
import { Chat, chat } from "./chat.tsx"

/**
 * Ports over server-sent events, against a real Node HTTP server: the
 * server side is `Port.serve` with the same port declaration, the app side
 * `Port.layerEventSource`. The server's streams are driven by the test: each
 * connection can be sent messages and ended.
 */

/** What the server pushes: the whole board each time, numbered. */
const board = Port.make({
  name: "board",
  incoming: Schema.Struct({
    seq: Schema.Number,
    cards: Schema.Array(Schema.String),
  }),
})

interface Connection {
  readonly lastEventId: string | undefined
  readonly push: (message: unknown) => void
  readonly end: () => void
  closed: boolean
}

/** The server's side of each stream, in the order they connected. */
const connectionsOf = () => {
  const connections: Array<Connection> = []
  const events =
    <A,>() =>
    (lastEventId: string | undefined) =>
      Stream.callback<A>((queue) =>
        Effect.gen(function* () {
          const connection: Connection = {
            lastEventId,
            push: (message) => Queue.offerUnsafe(queue, message as A),
            end: () => Queue.endUnsafe(queue),
            closed: false,
          }
          connections.push(connection)
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              connection.closed = true
            }),
          )
        }),
      )
  return { connections, events }
}

const startServer = Effect.fnUntraced(function* (
  routes: Layer.Layer<never, never, HttpRouter.HttpRouter>,
) {
  const context = yield* Layer.build(
    HttpRouter.serve(routes, {
      disableLogger: true,
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0 })),
    ),
  )
  const server = Context.get(context, HttpServer.HttpServer)
  return HttpServer.formatAddress(server.address)
})

const until = Effect.fnUntraced(function* (ok: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    if (ok()) return
    yield* Effect.sleep(5)
  }
  throw new Error(`timed out waiting: ${what}`)
})

const Links = Schema.Array(Port.Status)
const BoardState = State({
  /** Away does not listen, but hears where the connection is. */
  Away: { links: Links },
  Watching: {
    cards: Schema.Array(Schema.String),
    /** Every status heard, in order: the last one is where the connection is. */
    links: Links,
  },
})
const BoardEvent = Event({
  Watch: {},
  Leave: {},
  Shown: { cards: Schema.Array(Schema.String) },
  Link: { status: Port.Status },
})

/** Watching listens to the board; both states hear the connection's status. */
const watcher = Machine.make({
  name: "board",
  state: BoardState,
  event: BoardEvent,
  initial: BoardState.Away({ links: [] }),
})
  .on(BoardState.Away, BoardEvent.Watch, ({ state }) =>
    BoardState.Watching({ cards: [], links: state.links }),
  )
  .on(BoardState.Watching, BoardEvent.Leave, ({ state }) =>
    BoardState.Away({ links: state.links }),
  )
  .spawn(BoardState.Watching, ({ self }) =>
    board.listen(self, (message) => BoardEvent.Shown({ cards: message.cards })),
  )
  .spawn([BoardState.Away, BoardState.Watching], ({ self }) =>
    board.status(self, (status) => BoardEvent.Link({ status })),
  )
  .on(BoardState.Watching, BoardEvent.Shown, ({ state, event }) =>
    BoardState.Watching({ ...state, cards: event.cards }),
  )
  .on(BoardState.Away, BoardEvent.Link, ({ state, event }) =>
    BoardState.Away({ links: [...state.links, event.status] }),
  )
  .on(BoardState.Watching, BoardEvent.Link, ({ state, event }) =>
    BoardState.Watching({ ...state, links: [...state.links, event.status] }),
  )

const Board = component(() =>
  Effect.gen(function* () {
    const handle = yield* useMachine(watcher)
    const cards = handle.select((state) =>
      state._tag === "Watching" ? state.cards : [],
    )
    const link = handle.select((state) => state.links.at(-1) ?? "")
    return (
      <section>
        <p id="link">{link}</p>
        <ul>
          <For each={cards}>{(card) => <li>{card}</li>}</For>
        </ul>
        <button id="watch" onClick={() => handle.send.Watch()}>
          Watch
        </button>
        <button id="leave" onClick={() => handle.send.Leave()}>
          Leave
        </button>
      </section>
    )
  }),
)

/** The app: the board port over the server's events, recorded in an event log. */
const boardApp = (
  url: string,
  reconnect: Schedule.Schedule<unknown, unknown> = Schedule.spaced("40 millis"),
) =>
  Port.layerEventSource(board, url, { reconnect }).pipe(
    Layer.provide(NodeHttpClient.layerNodeHttp),
    Layer.provideMerge(Layer.fresh(Replay.layer)),
    Layer.provideMerge(EventLog.layer()),
  )

/** A container in the document, removed after the test, and how the test reads and clicks in it. */
const page_ = Effect.gen(function* () {
  const container = document.createElement("div")
  document.body.append(container)
  yield* Effect.addFinalizer(() => Effect.sync(() => container.remove()))
  const click = (id: string) =>
    container.querySelector<HTMLElement>(`#${id}`)!.click()
  const text = (selector: string) =>
    [...container.querySelectorAll(selector)].map((el) => el.textContent)
  return { container, click, text }
})

/** The statuses the board machine heard, from its transitions in the event log. */
const links = Effect.gen(function* () {
  const log = yield* EventLog
  return log
    .entries()
    .filter(
      (entry) =>
        entry.kind === "transition" &&
        (entry.detail as { event: string }).event === "Link",
    )
    .map(
      (entry) =>
        (entry.detail as { fields: { status: Port.Status } }).fields.status,
    )
})

it.live(
  "the connection is open while a state listens: status and values reach the machine",
  () =>
    Effect.gen(function* () {
      const server = connectionsOf()
      const origin = yield* startServer(
        Port.serve(board, { path: "/board", events: server.events() }),
      )
      yield* Effect.gen(function* () {
        const { container, ...page } = yield* page_
        yield* render(Board(), container)
        // Nothing listens yet: no connection.
        yield* Effect.sleep(30)
        expect(server.connections).toHaveLength(0)
        expect(page.text("#link")).toEqual(["Closed"])

        page.click("watch")
        yield* until(() => page.text("#link")[0] === "Open", "Open")
        expect(server.connections).toHaveLength(1)
        server.connections[0]!.push({ seq: 1, cards: ["todo", "doing"] })
        yield* until(() => page.text("li").length === 2, "the first board")
        expect(page.text("li")).toEqual(["todo", "doing"])
        server.connections[0]!.push({ seq: 2, cards: ["done"] })
        yield* until(() => page.text("li")[0] === "done", "the next board")

        // Leaving the last listening state closes the connection.
        page.click("leave")
        yield* until(
          () => server.connections[0]!.closed,
          "the server to see it go",
        )
        yield* until(() => page.text("#link")[0] === "Closed", "Closed")

        // The status is a machine event like any: the recording has each one.
        expect(yield* links).toEqual(["Closed", "Connecting", "Open", "Closed"])
        expect(
          (yield* EventLog)
            .entries()
            .filter((entry) => entry.kind === "port")
            .map((entry) => entry.detail),
        ).toEqual([
          { direction: "in", message: { seq: 1, cards: ["todo", "doing"] } },
          { direction: "in", message: { seq: 2, cards: ["done"] } },
        ])
      }).pipe(Effect.scoped, Effect.provide(boardApp(`${origin}/board`)))
    }).pipe(Effect.scoped),
)

it.live(
  "two machines that listen share one connection, closed when the last one leaves; a state that left hears no more",
  () =>
    Effect.gen(function* () {
      const server = connectionsOf()
      const origin = yield* startServer(
        Port.serve(board, { path: "/board", events: server.events() }),
      )
      yield* Effect.gen(function* () {
        const one = yield* page_
        const two = yield* page_
        yield* render(Board(), one.container)
        yield* render(Board(), two.container)
        one.click("watch")
        yield* until(() => one.text("#link")[0] === "Open", "Open")
        two.click("watch")
        yield* until(() => two.text("#link")[0] === "Open", "Open in two")
        server.connections[0]!.push({ seq: 1, cards: ["x"] })
        yield* until(() => two.text("li").length === 1, "the board in two")
        expect(one.text("li")).toEqual(["x"])
        // The second listener did not open another connection.
        expect(server.connections).toHaveLength(1)

        // One leaves: the other still listens, so the connection stays.
        one.click("leave")
        yield* Effect.sleep(30)
        expect(server.connections[0]!.closed).toBe(false)
        expect(two.text("#link")).toEqual(["Open"])
        two.click("leave")
        yield* until(() => server.connections[0]!.closed, "the close")

        // Watching again opens a new connection; each state heard each status once.
        one.click("watch")
        yield* until(() => one.text("#link")[0] === "Open", "Open again")
        expect(server.connections).toHaveLength(2)
        const heard = (yield* EventLog)
          .entries()
          .filter(
            (entry) =>
              entry.kind === "transition" &&
              (entry.detail as { event: string }).event === "Link",
          )
          .map((entry) => {
            const detail = entry.detail as {
              actor: string
              to: string
              fields: { status: Port.Status }
            }
            return `${detail.actor} ${detail.to}: ${detail.fields.status}`
          })
        const of = (actor: string) =>
          heard.filter((line) => line.startsWith(`${actor} `))
        // Each state hears the current status when it starts, then each change while it lasts.
        expect(of("board#1")).toEqual([
          "board#1 Away: Closed",
          "board#1 Watching: Connecting",
          "board#1 Watching: Open",
          "board#1 Away: Open",
          "board#1 Away: Closed",
          "board#1 Watching: Connecting",
          "board#1 Watching: Open",
        ])
        expect(of("board#2")).toEqual([
          "board#2 Away: Closed",
          "board#2 Away: Connecting",
          "board#2 Away: Open",
          "board#2 Watching: Open",
          "board#2 Away: Closed",
          "board#2 Away: Connecting",
          "board#2 Away: Open",
        ])
      }).pipe(Effect.scoped, Effect.provide(boardApp(`${origin}/board`)))
    }).pipe(Effect.scoped),
)

it.live(
  "a stream the server ends reconnects with Last-Event-ID, and the machine hears Reconnecting",
  () =>
    Effect.gen(function* () {
      const server = connectionsOf()
      const origin = yield* startServer(
        Port.serve(board, {
          path: "/board",
          events: server.events(),
          id: (message) => String(message.seq),
        }),
      )
      yield* Effect.gen(function* () {
        const { container, ...page } = yield* page_
        yield* render(Board(), container)
        page.click("watch")
        yield* until(() => server.connections.length === 1, "a connection")
        expect(server.connections[0]!.lastEventId).toBeUndefined()
        server.connections[0]!.push({ seq: 7, cards: ["a"] })
        yield* until(() => page.text("li").length === 1, "the board")

        // The server hangs up: Reconnecting, then a new connection that says where it was.
        server.connections[0]!.end()
        yield* until(
          () => page.text("#link")[0] === "Reconnecting",
          "Reconnecting",
        )
        yield* until(
          () => server.connections.length === 2,
          "a second connection",
        )
        expect(server.connections[1]!.lastEventId).toBe("7")
        yield* until(() => page.text("#link")[0] === "Open", "Open again")
        server.connections[1]!.push({ seq: 8, cards: ["a", "b"] })
        yield* until(() => page.text("li").length === 2, "the board after it")

        // The Schedule allows one retry, and starts over once a connection opens: it hangs up again, it comes back again.
        server.connections[1]!.end()
        yield* until(
          () => server.connections.length === 3,
          "a third connection",
        )
        expect(server.connections[2]!.lastEventId).toBe("8")
        yield* until(() => page.text("#link")[0] === "Open", "Open again")
        expect(yield* links).toEqual([
          "Closed",
          "Connecting",
          "Open",
          "Reconnecting",
          "Open",
          "Reconnecting",
          "Open",
        ])
      }).pipe(
        Effect.scoped,
        Effect.provide(
          boardApp(
            `${origin}/board`,
            Schedule.max([Schedule.spaced("40 millis"), Schedule.recurs(1)]),
          ),
        ),
      )
    }).pipe(Effect.scoped),
)

it.live(
  "while travelling, status changes are held until resume, like messages",
  () =>
    Effect.gen(function* () {
      const server = connectionsOf()
      const origin = yield* startServer(
        Port.serve(board, { path: "/board", events: server.events() }),
      )
      yield* Effect.gen(function* () {
        const { container, ...page } = yield* page_
        yield* render(Board(), container)
        page.click("watch")
        yield* until(() => page.text("#link")[0] === "Open", "Open")
        const replay = yield* Replay
        const open = (yield* EventLog)
          .entries()
          .findLast(
            (entry) =>
              entry.kind === "transition" &&
              (entry.detail as { event: string }).event === "Link",
          )!
        yield* replay.goTo(open.seq)
        // The connection drops and comes back while the past is on screen: the machine hears none of it.
        server.connections[0]!.end()
        yield* until(
          () => server.connections.length === 2,
          "a second connection",
        )
        yield* Effect.sleep(30)
        expect(yield* links).toEqual(["Closed", "Connecting", "Open"])
        yield* replay.resume
        yield* until(() => page.text("#link")[0] === "Open", "Open")
        expect(yield* links).toEqual([
          "Closed",
          "Connecting",
          "Open",
          "Reconnecting",
          "Open",
        ])
      }).pipe(Effect.scoped, Effect.provide(boardApp(`${origin}/board`)))
    }).pipe(Effect.scoped),
)

it.live(
  "a server that is down is retried until it answers: Connecting, then Open",
  () =>
    Effect.gen(function* () {
      const server = connectionsOf()
      let refused = 0
      // A 503 for the first two requests, then the port.
      const flaky = HttpRouter.middleware(
        (app) =>
          Effect.suspend(() =>
            refused++ < 2
              ? Effect.succeed(HttpServerResponse.empty({ status: 503 }))
              : app,
          ),
        { global: true },
      )
      const origin = yield* startServer(
        Layer.mergeAll(
          Port.serve(board, { path: "/board", events: server.events() }),
          flaky,
        ),
      )
      yield* Effect.gen(function* () {
        const { container, ...page } = yield* page_
        yield* render(Board(), container)
        page.click("watch")
        yield* until(() => page.text("#link")[0] === "Open", "Open")
        expect(refused).toBe(3)
        expect(yield* links).toEqual(["Closed", "Connecting", "Open"])
      }).pipe(Effect.scoped, Effect.provide(boardApp(`${origin}/board`)))
    }).pipe(Effect.scoped),
)

it.live(
  "when the reconnect Schedule ends, the port stops trying and its status is Closed",
  () =>
    Effect.gen(function* () {
      let requests = 0
      const down = HttpRouter.add(
        "GET",
        "/board",
        Effect.sync(() => {
          requests++
          return HttpServerResponse.empty({ status: 503 })
        }),
      )
      const origin = yield* startServer(down)
      const app = Port.layerEventSource(board, `${origin}/board`, {
        reconnect: Schedule.max([
          Schedule.spaced("10 millis"),
          Schedule.recurs(2),
        ]),
      }).pipe(
        Layer.provide(NodeHttpClient.layerNodeHttp),
        Layer.provideMerge(Layer.fresh(Replay.layer)),
        Layer.provideMerge(EventLog.layer()),
      )
      yield* Effect.gen(function* () {
        const { container, ...page } = yield* page_
        yield* render(Board(), container)
        page.click("watch")
        yield* until(() => requests === 3, "three requests")
        yield* until(() => page.text("#link")[0] === "Closed", "Closed")
        // The first attempt and two more.
        expect(yield* links).toEqual(["Closed", "Connecting", "Closed"])
        yield* Effect.sleep(50)
        expect(requests).toBe(3)
      }).pipe(Effect.scoped, Effect.provide(app))
    }).pipe(Effect.scoped),
)

it.live(
  "data the incoming Schema rejects, or that is not JSON, is reported and dropped",
  () =>
    Effect.gen(function* () {
      // A server that does not use the port's Schema.
      const raw = HttpRouter.add(
        "GET",
        "/board",
        HttpServerResponse.text(
          [
            // Read and ignored: the port's Schedule decides when to reconnect.
            "retry: 3000",
            "data: not json",
            'data: {"seq":1,"cards":"nope"}',
            'data: {"seq":2,"cards":["c"]}',
          ].join("\n\n") + "\n\n",
          { contentType: "text/event-stream" },
        ),
      )
      const origin = yield* startServer(raw)
      yield* Effect.gen(function* () {
        const { container, ...page } = yield* page_
        yield* render(Board(), container)
        page.click("watch")
        yield* until(() => page.text("li")[0] === "c", "the valid board")
        const rejected = (yield* EventLog)
          .entries()
          .filter((entry) => entry.kind === "diagnostic")
          .map((entry) => (entry.detail as { where: string }).where)
        expect(rejected[0]).toBe(
          'port "board": an event that is not JSON: not json',
        )
        expect(rejected[1]).toContain('port "board": Expected array')
      }).pipe(Effect.scoped, Effect.provide(boardApp(`${origin}/board`)))
    }).pipe(Effect.scoped),
)

it.live(
  "a chat over SSE and POST: one port declaration on both sides, no middleware",
  () =>
    Effect.gen(function* () {
      const server = connectionsOf()
      const received: Array<unknown> = []
      const origin = yield* startServer(
        Port.serve(chat, {
          path: "/chat",
          events: server.events(),
          // Each line said is sent back to everyone, from "echo".
          receive: (message) =>
            Effect.sync(() => {
              received.push(message)
              for (const connection of server.connections)
                if (!connection.closed)
                  connection.push({
                    _tag: "Said",
                    from: "echo",
                    text: message.text,
                  })
            }),
        }),
      )
      const app = Port.layerEventSource(chat, `${origin}/chat`, {
        post: `${origin}/chat`,
      }).pipe(
        Layer.provide(NodeHttpClient.layerNodeHttp),
        Layer.provideMerge(Layer.fresh(Replay.layer)),
        Layer.provideMerge(EventLog.layer()),
      )
      yield* Effect.gen(function* () {
        const { container, ...page } = yield* page_
        yield* render(Chat(), container)
        yield* until(() => server.connections.length === 1, "a connection")
        page.click("say")
        yield* until(() => page.text("li").length === 2, "the echo")
        // The echo can come back before the POST is answered.
        expect(page.text("li").toSorted()).toEqual(["echo: hello", "me: hello"])
        expect(received).toEqual([{ _tag: "Say", text: "hello" }])
      }).pipe(Effect.scoped, Effect.provide(app))

      // The server decodes a POST with the port's outgoing Schema: anything else is a 400.
      const client = yield* HttpClient.HttpClient
      const status = (body: unknown) =>
        client
          .execute(
            HttpClientRequest.post(`${origin}/chat`).pipe(
              HttpClientRequest.bodyJsonUnsafe(body),
            ),
          )
          .pipe(Effect.map((response) => response.status))
      expect(yield* status({ _tag: "Shout", text: "hi" })).toBe(400)
      expect(yield* status({ _tag: "Say", text: "hi" })).toBe(204)
      expect(received).toHaveLength(2)
    }).pipe(Effect.scoped, Effect.provide(NodeHttpClient.layerNodeHttp)),
)

it.live(
  "a request over SSE and POST opens the stream, waits until it is open, then posts and reads its answer",
  () =>
    Effect.gen(function* () {
      const server = connectionsOf()
      const origin = yield* startServer(
        Port.serve(chat, {
          path: "/chat",
          events: server.events(),
          // The answer goes only to the streams open when the POST comes.
          receive: (message) =>
            Effect.sync(() => {
              for (const connection of server.connections)
                if (!connection.closed)
                  connection.push({
                    _tag: "Said",
                    from: "echo",
                    text: message.text,
                  })
            }),
        }),
      )
      // The stream's GET is slow to reach the server; a POST sent before it opens would be answered to no one.
      const slowGet = Layer.effect(
        HttpClient.HttpClient,
        Effect.map(HttpClient.HttpClient, (client) =>
          HttpClient.transform(client, (response, request) =>
            request.method === "GET"
              ? Effect.delay(response, "150 millis")
              : response,
          ),
        ),
      ).pipe(Layer.provide(NodeHttpClient.layerNodeHttp))
      const app = Port.layerEventSource(chat, `${origin}/chat`, {
        post: `${origin}/chat`,
      }).pipe(Layer.provide(slowGet))
      // Nothing listens before: the request alone opens the stream.
      const echo = yield* chat
        .request(
          { _tag: "Say", text: "hello" },
          {
            reply: (message) =>
              message._tag === "Said" && message.text === "hello"
                ? message.from
                : undefined,
            timeout: "2 seconds",
          },
        )
        .pipe(Effect.provide(app))
      expect(echo).toBe("echo")
      expect(server.connections).toHaveLength(1)
    }).pipe(Effect.scoped),
)
