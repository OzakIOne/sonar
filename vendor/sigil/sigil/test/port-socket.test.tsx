// @effect-diagnostics-next-line nodeBuiltinImport:off -- NodeHttpServer takes a Node server
import { createServer } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { it } from "@effect/vitest"
import { Context, Effect, Layer, Schedule, Schema } from "effect"
import {
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http"
import { Socket } from "effect/socket"
import { expect } from "vitest"
import { render } from "sigil/dom"
import { EventLog } from "sigil/log"
import { Actor, Event, Machine, State } from "sigil/machine"
import { Port } from "sigil/port"
import { Replay } from "sigil/replay"
import { Chat, chat } from "./chat.tsx"

/**
 * The chat port connected to a real WebSocket: Effect's `NodeHttpServer`
 * upgrades `/chat` and answers each `Say` with a `Said` from "echo"; the app
 * side is `Port.layerSocket(chat)` over `Socket.layerWebSocket`. Saying
 * "garbage" makes the server answer with a frame that is not JSON, then with
 * a message the Schema rejects, then with a valid one. Saying "bye" makes it
 * close the connection after its answer.
 */
const Say = Schema.fromJsonString(
  Schema.TaggedStruct("Say", { text: Schema.String }),
)
const Said = Schema.fromJsonString(
  Schema.TaggedStruct("Said", {
    from: Schema.String,
    text: Schema.optionalKey(Schema.String),
  }),
)
const said = Schema.encodeSync(Said)

let connections = 0
const echo = HttpRouter.add(
  "GET",
  "/chat",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const socket = yield* request.upgrade
    connections++
    const writer = yield* socket.writer
    const pull = yield* Socket.readerString(socket)
    while (true)
      for (const frame of yield* pull) {
        const { text } = yield* Schema.decodeEffect(Say)(frame)
        if (text === "garbage") {
          yield* writer.write("not json")
          yield* writer.write(said({ _tag: "Said", from: "echo" }))
        }
        yield* writer.write(said({ _tag: "Said", from: "echo", text }))
        // The server hangs up: the app's next message goes over a new connection.
        if (text === "bye") return
      }
  }).pipe(
    Effect.scoped,
    Effect.ignoreCause,
    Effect.as(HttpServerResponse.empty()),
  ),
)

const startServer = Effect.gen(function* () {
  const context = yield* Layer.build(
    HttpRouter.serve(echo, {
      disableLogger: true,
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0 })),
    ),
  )
  const server = Context.get(context, HttpServer.HttpServer)
  return HttpServer.formatAddress(server.address).replace("http:", "ws:")
})

const until = Effect.fnUntraced(function* (ok: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    if (ok()) return
    yield* Effect.sleep(5)
  }
  throw new Error(`timed out waiting: ${what}`)
})

it.live("a machine talks to a real WebSocket server through the port", () =>
  Effect.gen(function* () {
    const origin = yield* startServer
    const app = Port.layerSocket(chat).pipe(
      Layer.provide(Socket.layerWebSocket(`${origin}/chat`)),
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
      Layer.provideMerge(Layer.fresh(Replay.layer)),
      Layer.provideMerge(EventLog.layer()),
    )
    yield* Effect.gen(function* () {
      const container = document.createElement("div")
      document.body.append(container)
      yield* Effect.addFinalizer(() => Effect.sync(() => container.remove()))
      yield* render(Chat(), container)
      const lines = () =>
        [...container.querySelectorAll("li")].map((li) => li.textContent)
      const say = (text: string) => {
        container.querySelector<HTMLInputElement>("#text")!.value = text
        container.querySelector<HTMLElement>("#say")!.click()
      }
      say("hello")
      yield* until(
        () => lines().includes("echo: hello"),
        "the echo to come back",
      )
      expect(lines()).toEqual(["me: hello", "echo: hello"])
      // A frame that is not JSON and a message the Schema rejects are reported and dropped.
      say("garbage")
      yield* until(() => lines().includes("echo: garbage"), "the third answer")
      expect(lines()).toEqual([
        "me: hello",
        "echo: hello",
        "me: garbage",
        "echo: garbage",
      ])
      const rejected = (yield* EventLog)
        .entries()
        .filter((entry) => entry.kind === "diagnostic")
        .map((entry) => (entry.detail as { where: string }).where)
      expect(rejected).toHaveLength(2)
      expect(rejected[0]).toContain("not JSON")
      expect(rejected[1]).toContain('port "chat": Missing key')
      const log = yield* EventLog
      expect(
        log
          .entries()
          .filter((entry) => entry.kind === "port")
          .map((entry) => entry.detail),
      ).toEqual([
        { direction: "out", message: { _tag: "Say", text: "hello" } },
        {
          direction: "in",
          message: { _tag: "Said", from: "echo", text: "hello" },
        },
        { direction: "out", message: { _tag: "Say", text: "garbage" } },
        {
          direction: "in",
          message: { _tag: "Said", from: "echo", text: "garbage" },
        },
      ])
    }).pipe(Effect.scoped, Effect.provide(app))
  }).pipe(Effect.scoped),
)

it.live("the port opens the socket again when the server closes it", () =>
  Effect.gen(function* () {
    const origin = yield* startServer
    const before = connections
    const app = Port.layerSocket(chat, {
      reconnect: Schedule.spaced("10 millis"),
    }).pipe(
      Layer.provide(Socket.layerWebSocket(`${origin}/chat`)),
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
      Layer.provideMerge(Layer.fresh(Replay.layer)),
      Layer.provideMerge(EventLog.layer()),
    )
    yield* Effect.gen(function* () {
      const container = document.createElement("div")
      document.body.append(container)
      yield* Effect.addFinalizer(() => Effect.sync(() => container.remove()))
      yield* render(Chat(), container)
      const lines = () =>
        [...container.querySelectorAll("li")].map((li) => li.textContent)
      const say = (text: string) => {
        container.querySelector<HTMLInputElement>("#text")!.value = text
        container.querySelector<HTMLElement>("#say")!.click()
      }
      say("bye")
      yield* until(() => lines().includes("echo: bye"), "the answer to bye")
      yield* until(() => connections - before === 2, "a second connection")
      say("again")
      yield* until(
        () => lines().includes("echo: again"),
        "an answer over the new connection",
      )
      expect(connections - before).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(app))
  }).pipe(Effect.scoped),
)

const LinkState = State({ Watching: { links: Schema.Array(Port.Status) } })
const LinkEvent = Event({ Link: { status: Port.Status } })

/** Holds every status of the chat port's connection, in order. */
const link = Machine.make({
  name: "link",
  state: LinkState,
  event: LinkEvent,
  initial: LinkState.Watching({ links: [] }),
})
  .spawn(LinkState.Watching, ({ self }) =>
    chat.status(self, (status) => LinkEvent.Link({ status })),
  )
  .on(LinkState.Watching, LinkEvent.Link, ({ state, event }) =>
    LinkState.Watching({ links: [...state.links, event.status] }),
  )

it.live(
  "a machine hears the socket's status: Connecting, Open, Reconnecting when the server hangs up, Open again",
  () =>
    Effect.gen(function* () {
      const origin = yield* startServer
      const app = Port.layerSocket(chat, {
        reconnect: Schedule.spaced("30 millis"),
      }).pipe(
        Layer.provide(Socket.layerWebSocket(`${origin}/chat`)),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
        Layer.provideMerge(Layer.fresh(Replay.layer)),
        Layer.provideMerge(EventLog.layer()),
      )
      yield* Effect.gen(function* () {
        const handle = yield* Actor.make(link)
        const links = () => handle.state().links
        yield* until(() => links().at(-1) === "Open", "Open")
        expect(links()).toEqual(["Connecting", "Open"])
        // "bye" makes the server close the connection after its answer.
        yield* chat.send({ _tag: "Say", text: "bye" })
        yield* until(() => links().length === 4, "Reconnecting, then Open")
        expect(links()).toEqual(["Connecting", "Open", "Reconnecting", "Open"])
      }).pipe(Effect.scoped, Effect.provide(app))
    }).pipe(Effect.scoped),
)
