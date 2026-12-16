import {
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  FiberHandle,
  Layer,
  Result,
  type Schedule,
  Schema,
} from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { Socket } from "effect/socket"
import { SIGIL_PORT_REJECTED, diagnose } from "../diagnostics/index.ts"
import {
  Instrumentation,
  type InstrumentationShape,
  type Json,
  note,
  noteWith,
  part,
} from "../instrumentation/instrumentation.ts"
import {
  lost,
  readEvents,
  reconnectDefault,
  reconnecting,
  type Status,
} from "./connection.ts"

/**
 * Ports, after Elm's: the one typed door between an app and the outside world
 * (a WebSocket, a third-party widget, the page that embeds the app,
 * `postMessage`). A port has a name and two Schemas: `incoming`, what the
 * outside sends in, and `outgoing`, what the app sends out. Both encode to
 * JSON values, the form messages travel and are recorded in.
 *
 * Inside, machines own the state: a state listens with
 * `port.listen(self, (message) => Event.X(…))` in its `.spawn` (the
 * subscription lasts as long as the state), hears where the connection is
 * with `port.status(self, (status) => Event.Y(…))`, and a task sends with
 * `yield* port.send(message)`. All need the port's `Connected<Name>`
 * service, so a port nothing connects fails to compile where the app is
 * assembled. Outside, `Port.app(...ports)` connects them to JS land
 * (`app.ports.chat.subscribe(fn)`, `app.ports.chat.send(json)`),
 * `Port.layerSocket(port)` to an Effect `Socket` and
 * `Port.layerEventSource(port, url)` to server-sent events (what the server
 * serves with `Port.serve`).
 *
 * Every incoming message is decoded with `incoming`: one it rejects is
 * reported as `SIGIL_PORT_REJECTED` and dropped, so it never reaches state.
 * With an `EventLog`, every message in and out is a `port` entry (`direction`
 * and the Schema-encoded `message`). While the replay travels, incoming
 * messages are held and delivered on `resume`, in the order they came;
 * travelling runs no task, so nothing is sent again.
 */

/** The service that connects the port `Name` to the outside: what `listen` and `send` need. */
declare const ConnectedId: unique symbol
export interface Connected<Name extends string> {
  readonly [ConnectedId]: Name
}

/** What a port connection does, given to its adapter. */
interface Channel<In, InE, OutE> {
  /** Decodes `message` from the outside and delivers it to the listening states; false when rejected. */
  readonly deliver: (message: unknown) => boolean
  /** Reports a message that is not even JSON. */
  readonly reject: (why: string) => void
  /** Calls `listener` with each delivered message; returns the unsubscribe. */
  readonly listen: (listener: (message: In) => void) => () => void
  /** Adds where outgoing messages go; returns the removal. */
  readonly sink: (sink: (message: OutE) => Effect.Effect<void>) => () => void
  /** Sends an encoded message to every sink, recorded. */
  readonly send: (message: OutE) => Effect.Effect<void>
  readonly encodeIn: (message: In) => InE
  /** Calls `listener` with the current status, then with each change; returns the unsubscribe. */
  readonly watch: (listener: (status: Status) => void) => () => void
  /** Sets the status, told to the watchers (held while the replay travels). */
  readonly report: (status: Status) => void
  /** Calls `listener` with true when a first state listens and false when the last one stops. */
  readonly onListening: (listener: (listening: boolean) => void) => void
}

/** The part of a machine's `self` (state work's) that `listen` sends with. */
export interface Listener<E> {
  readonly client: { readonly send: (event: E) => void }
}

export interface Port<
  Name extends string,
  In,
  InE extends Json,
  Out,
  OutE extends Json,
> {
  readonly name: Name
  readonly incoming: Schema.Codec<In, InE>
  readonly outgoing: Schema.Codec<Out, OutE>
  /** @internal the connection's service key. */
  readonly key: Context.Service<Connected<Name>, Channel<In, InE, OutE>>
  /** Sends `message` out, encoded with `outgoing`: an Effect for a machine's task. */
  readonly send: (message: Out) => Effect.Effect<void, never, Connected<Name>>
  /**
   * Sends `toEvent(message)` to `self` for each message that comes in, until
   * interrupted: yield it in a state's `.spawn`, so leaving the state stops
   * listening. `toEvent` returns `undefined` for a message this state does
   * not want, which is skipped. A message that comes while no state listens
   * is dropped.
   */
  readonly listen: <E>(
    self: Listener<E>,
    toEvent: (message: In) => E | undefined,
  ) => Effect.Effect<never, never, Connected<Name>>
  /**
   * Sends `message` and waits for its answer: the first incoming message
   * that `reply` maps to a value (`undefined` for any other), such as the one
   * that carries the id the message was sent with. It listens before it
   * sends, waits for the connection to be `Open`, and fails with
   * `PortTimeout` when no answer comes within `timeout` (10 s). For a task:
   * `yield* chat.request(Send({ id, text }), { reply: (m) => m.id === id ? m : undefined })`.
   */
  readonly request: <A>(
    message: Out,
    options: RequestOptions<In, A>,
  ) => Effect.Effect<A, PortTimeout, Connected<Name>>
  /**
   * Sends `toEvent(status)` to `self` with the connection's current status,
   * then with each change, until interrupted: yield it in a state's
   * `.spawn`, so the state holds where the connection is (`Connecting`,
   * `Open`, `Reconnecting`, `Closed`) and views read it from the machine.
   */
  readonly status: <E>(
    self: Listener<E>,
    toEvent: (status: Status) => E,
  ) => Effect.Effect<never, never, Connected<Name>>
}

/** How `request` recognizes its answer, and how long it waits for it. */
export interface RequestOptions<In, A> {
  /** The answer to this request from an incoming message, or `undefined` for a message that is not it. */
  readonly reply: (message: In) => A | undefined
  /** How long to wait for the answer, from the send: 10 seconds by default. */
  readonly timeout?: Duration.Input
}

/** A port's `request` got no answer in time. */
export class PortTimeout extends Schema.TaggedError<PortTimeout>()(
  "PortTimeout",
  { port: Schema.String, message: Schema.String },
) {}

/** Any port, including one with no outgoing messages (`never` is not `any`'s). */
/* eslint-disable typescript/no-explicit-any -- a port's message types are invariant */
export type AnyPort =
  Port<any, any, any, any, any> | Port<any, any, any, never, never>
/* eslint-enable typescript/no-explicit-any */

/** The JS side of a port: what the page around the app holds. */
export interface PortHandle<InE, OutE> {
  /**
   * Sends `message` into the app. It is decoded with the port's `incoming`
   * Schema: false when it is rejected (and reported as `SIGIL_PORT_REJECTED`).
   * Messages sent before the app runs are held until it does.
   */
  readonly send: (message: InE) => boolean
  /** Calls `listener` with each message the app sends out, encoded; returns the unsubscribe. */
  readonly subscribe: (listener: (message: OutE) => void) => () => void
}

/** The handles of `ports`, by port name. */
/* eslint-disable typescript/no-explicit-any -- a port's message types are invariant */
export type Handles<Ports extends ReadonlyArray<AnyPort>> = {
  readonly [P in Ports[number] as P["name"]]: P extends Port<
    any,
    any,
    infer InE,
    any,
    infer OutE
  >
    ? PortHandle<InE, OutE>
    : never
}
/* eslint-enable typescript/no-explicit-any */

type ConnectedOf<Ports extends ReadonlyArray<AnyPort>> = Connected<
  Ports[number]["name"]
>

/**
 * A port: its `name`, what comes in (`incoming`) and what goes out
 * (`outgoing`; none when left out, such as a port the server pushes values
 * through). Both Schemas must encode to JSON values. Few ports, rich
 * messages: make each a tagged union.
 */
export const make = <
  const Name extends string,
  In,
  InE extends Json,
  Out = never,
  OutE extends Json = never,
>(options: {
  readonly name: Name
  readonly incoming: Schema.Codec<In, InE>
  readonly outgoing?: Schema.Codec<Out, OutE>
}): Port<Name, In, InE, Out, OutE> => {
  const key = Context.Service<Connected<Name>, Channel<In, InE, OutE>>(
    `sigil/port/${options.name}`,
  )
  const outgoing =
    options.outgoing ?? (Schema.Never as unknown as Schema.Codec<Out, OutE>)
  const encode = Schema.encodeSync(outgoing)
  /** Runs `subscribe` (it returns the unsubscribe) until interrupted. */
  const holding = (
    subscribe: (channel: Channel<In, InE, OutE>) => () => void,
  ) =>
    Effect.flatMap(key, (channel) =>
      Effect.acquireUseRelease(
        Effect.sync(() => subscribe(channel)),
        () => Effect.never,
        (stop) => Effect.sync(stop),
      ),
    )
  return {
    name: options.name,
    incoming: options.incoming,
    outgoing,
    key,
    send: (message) =>
      Effect.flatMap(key, (channel) =>
        Effect.suspend(() => channel.send(encode(message))),
      ),
    listen: (self, toEvent) =>
      holding((channel) =>
        channel.listen((message) => {
          const event = toEvent(message)
          if (event !== undefined) self.client.send(event)
        }),
      ),
    request: (message, { reply, timeout = "10 seconds" }) =>
      Effect.flatMap(key, (channel) =>
        Effect.scoped(
          Effect.gen(function* () {
            const answer = yield* Deferred.make<unknown>()
            const open = yield* Deferred.make<void>()
            // Listening first: an answer that comes at once is not missed (and an event source opens).
            yield* Effect.acquireRelease(
              Effect.sync(() =>
                channel.listen((incoming) => {
                  const value = reply(incoming)
                  if (value !== undefined)
                    Deferred.doneUnsafe(answer, Exit.succeed(value))
                }),
              ),
              (stop) => Effect.sync(stop),
            )
            yield* Effect.acquireRelease(
              Effect.sync(() =>
                channel.watch((status) => {
                  if (status === "Open") Deferred.doneUnsafe(open, Exit.void)
                }),
              ),
              (stop) => Effect.sync(stop),
            )
            yield* Deferred.await(open)
            yield* Effect.suspend(() => channel.send(encode(message)))
            return yield* Deferred.await(answer)
          }),
        ).pipe(
          Effect.timeoutOrElse({
            duration: timeout,
            orElse: () =>
              Effect.fail(
                new PortTimeout({
                  port: options.name,
                  message: `no answer within ${Duration.format(Duration.fromInputUnsafe(timeout))}`,
                }),
              ),
          }),
        ),
      ) as never,
    status: (self, toEvent) =>
      holding((channel) =>
        channel.watch((status) => self.client.send(toEvent(status))),
      ),
  }
}

/** A port's connection, watched by what watched the app where its Layer was built. */
const connect = <In, InE extends Json, OutE extends Json>(
  port: { readonly name: string; readonly incoming: Schema.Codec<In, InE> },
  hooks: InstrumentationShape,
  whenLive: (deliver: () => void) => void,
  initial: Status,
): Channel<In, InE, OutE> => {
  const decode = Schema.decodeResult(port.incoming)
  const encodeIn = Schema.encodeSync(port.incoming)
  const listeners = new Set<(message: In) => void>()
  const sinks = new Set<(message: OutE) => Effect.Effect<void>>()
  const watchers = new Set<(status: Status) => void>()
  const listening = new Set<(listening: boolean) => void>()
  let status = initial
  const run = Effect.runSyncWith(
    Context.make(captured, hooks) as Context.Context<never>,
  )
  const reject = (why: string) =>
    run(diagnose(SIGIL_PORT_REJECTED, { where: `port "${port.name}": ${why}` }))
  return {
    deliver: (message) => {
      const decoded = decode(message as InE)
      if (Result.isFailure(decoded)) {
        reject(decoded.failure.message)
        return false
      }
      const value = decoded.success
      whenLive(() => {
        run(
          note("port", port.name, {
            direction: "in",
            message: encodeIn(value),
          }),
        )
        for (const listener of Array.from(listeners)) listener(value)
      })
      return true
    },
    reject,
    listen: (listener) => {
      // Each subscription is its own entry, so one state listening twice counts twice.
      const entry = (message: In) => listener(message)
      listeners.add(entry)
      if (listeners.size === 1) for (const tell of listening) tell(true)
      return () => {
        if (listeners.delete(entry) && listeners.size === 0)
          for (const tell of listening) tell(false)
      }
    },
    watch: (watcher) => {
      const entry = (next: Status) => watcher(next)
      watchers.add(entry)
      entry(status)
      return () => watchers.delete(entry)
    },
    report: (next) => {
      if (next === status) return
      status = next
      whenLive(() => {
        for (const watcher of Array.from(watchers)) watcher(next)
      })
    },
    onListening: (listener) => {
      listening.add(listener)
    },
    sink: (sink) => {
      sinks.add(sink)
      return () => sinks.delete(sink)
    },
    send: (message) =>
      Effect.andThen(
        // Recorded in the sender's span, in the log the port was connected with.
        noteWith(hooks, "port", port.name, { direction: "out", message }),
        Effect.forEach([...sinks], (sink) => sink(message), { discard: true }),
      ),
    encodeIn,
  }
}

/** What watches the app where a connection's Layer is built, kept for the connection's own work. */
const captured = part("sigil/port")

/** The services a connection records with, read where its Layer is built. */
const now = (deliver: () => void) => deliver()

const servicesOf = Effect.map(Instrumentation, (hooks) => ({
  hooks,
  whenLive: hooks.deliver ?? now,
}))

/**
 * Connects `ports` to JS land, like an Elm app's `app.ports`: provide
 * `layer` to the app (inside the `EventLog` and `Replay` it records in), and
 * the page around it uses `ports.<name>.subscribe(fn)` for what the app
 * sends out and `ports.<name>.send(json)` for what goes in.
 */
export const app = <const Ports extends ReadonlyArray<AnyPort>>(
  ...ports: Ports
): {
  readonly ports: Handles<Ports>
  readonly layer: Layer.Layer<ConnectedOf<Ports>>
} => {
  const slots = ports.map((declared) => {
    // Every port, whatever its message types, is connected the same way.
    const port = declared as Port<string, unknown, Json, unknown, Json>
    const subscribers = new Set<(message: unknown) => void>()
    const held: Array<unknown> = []
    let channel: Channel<unknown, Json, Json> | undefined
    const handle: PortHandle<unknown, unknown> = {
      send: (message) => {
        if (channel !== undefined) return channel.deliver(message)
        held.push(message)
        return true
      },
      subscribe: (listener) => {
        subscribers.add(listener)
        return () => subscribers.delete(listener)
      },
    }
    const open = Effect.gen(function* () {
      const { hooks, whenLive } = yield* servicesOf
      const connected = connect(port, hooks, whenLive, "Open")
      const unsink = connected.sink((message) =>
        Effect.sync(() => {
          for (const subscriber of Array.from(subscribers)) subscriber(message)
        }),
      )
      channel = connected
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          unsink()
          if (channel === connected) channel = undefined
        }),
      )
      for (const message of held.splice(0)) connected.deliver(message)
      return Context.make(port.key, connected)
    })
    return { name: port.name, handle, open }
  })
  return {
    ports: Object.fromEntries(
      slots.map((slot) => [slot.name, slot.handle]),
    ) as Handles<Ports>,
    layer: Layer.effectContext(
      Effect.map(
        Effect.forEach(slots, (slot) => slot.open),
        (contexts) => {
          let all = Context.empty() as Context.Context<unknown>
          for (const context of contexts) all = Context.merge(all, context)
          return all
        },
      ),
    ) as Layer.Layer<ConnectedOf<Ports>>,
  }
}

const JsonText = Schema.fromJsonString(Schema.Json)
const parseJson = Schema.decodeResult(JsonText)
const stringify = Schema.encodeSync(JsonText)

/** Parses `text` as JSON and delivers it; text that is not JSON is reported like a rejected message. */
const deliverText = (
  channel: Channel<unknown, Json, Json>,
  what: string,
  text: string,
) => {
  const message = parseJson(text)
  if (Result.isFailure(message))
    channel.reject(`${what} that is not JSON: ${text}`)
  else channel.deliver(message.success)
}

/** How a connection to the outside opens again after it closes. */
export interface ReconnectOptions {
  /**
   * The wait between attempts: 250 ms doubling up to 10 s by default. It
   * starts over once a connection opens; when it ends, the port stops
   * reconnecting and its status is `Closed`.
   */
  readonly reconnect?: Schedule.Schedule<unknown, unknown>
}

/**
 * Connects `port` to the current `Socket` (`Socket.layerWebSocket(url)`):
 * each text frame that comes in is parsed as JSON and decoded with
 * `incoming`; each message the app sends goes out as one JSON text frame.
 * The socket is read while the Layer's Scope is open; a frame that is not
 * JSON is reported like a rejected message. A connection that closes or
 * fails to open is opened again (`reconnect`), and messages sent meanwhile
 * wait for it; the port's status is `Connecting` until the first one opens,
 * then `Open` and `Reconnecting`. Like the socket, a port delivers at most
 * once: a message sent while the server is closing the connection is lost
 * (an outbox is the way to deliver a write).
 */
export const layerSocket = <
  Name extends string,
  In,
  InE extends Json,
  Out,
  OutE extends Json,
>(
  port: Port<Name, In, InE, Out, OutE>,
  options: ReconnectOptions = {},
): Layer.Layer<Connected<Name>, never, Socket.Socket> =>
  Layer.effect(
    port.key,
    Effect.gen(function* () {
      const { hooks, whenLive } = yield* servicesOf
      const socket = yield* Socket.Socket
      const channel = connect<In, InE, OutE>(
        port,
        hooks,
        whenLive,
        "Connecting",
      )
      const writer = yield* socket.writer
      channel.sink((message) =>
        writer
          .write(stringify(message))
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning(`port "${port.name}": write failed`, cause),
            ),
          ),
      )
      // One connection: opened, then read until it closes.
      const connection = (opened: Effect.Effect<void>) =>
        Effect.scoped(
          Effect.gen(function* () {
            const pull = yield* Socket.readerString(socket)
            yield* opened
            while (true)
              for (const frame of yield* pull)
                deliverText(channel as never, "a frame", frame)
          }),
        ).pipe(lost(`port "${port.name}"`))
      yield* Effect.forkScoped(
        reconnecting(
          connection,
          options.reconnect ?? reconnectDefault,
          channel.report,
        ),
      )
      return channel
    }),
  )

/** What `layerEventSource` takes besides the URL: `post` is required when the port has outgoing messages. */
export type EventSourceOptions<Out> = ReconnectOptions & {
  /**
   * The id sent as `Last-Event-ID` on the first connection, such as the one
   * a server render embedded, so the server sends what came after it.
   */
  readonly lastEventId?: string
} & ([Out] extends [never]
    ? { readonly post?: never }
    : {
        /** Where each outgoing message is POSTed, as JSON. */
        readonly post: string
      })

/**
 * Connects `port` to the server-sent events of `url` (what `Port.serve`
 * serves): each event's `data` is parsed as JSON and decoded with
 * `incoming`. The connection is open while a state listens: the first
 * `listen` opens it and leaving the last listening state closes it (the
 * status is `Closed` meanwhile). A connection that closes or fails is opened
 * again (`reconnect`) with the id of the last event as `Last-Event-ID`, so
 * the server can send what was missed; the status goes `Connecting`, `Open`,
 * `Reconnecting`. Each outgoing message is POSTed to `post` as JSON; a POST
 * that fails is logged and lost, as with a socket. Needs an `HttpClient`.
 */
export const layerEventSource = <
  Name extends string,
  In,
  InE extends Json,
  Out,
  OutE extends Json,
>(
  port: Port<Name, In, InE, Out, OutE>,
  url: string,
  ...[options]: [Out] extends [never]
    ? [options?: EventSourceOptions<Out>]
    : [options: EventSourceOptions<Out>]
): Layer.Layer<Connected<Name>, never, HttpClient.HttpClient> =>
  Layer.effect(
    port.key,
    Effect.gen(function* () {
      const settings: {
        readonly reconnect?: Schedule.Schedule<unknown, unknown>
        readonly lastEventId?: string
        readonly post?: string
      } = options ?? {}
      const { hooks, whenLive } = yield* servicesOf
      const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
      const channel = connect<In, InE, OutE>(port, hooks, whenLive, "Closed")
      const post = settings.post
      if (post !== undefined)
        channel.sink((message) =>
          client
            .execute(
              HttpClientRequest.post(post).pipe(
                HttpClientRequest.bodyJsonUnsafe(message),
              ),
            )
            .pipe(
              Effect.asVoid,
              Effect.catchCause((cause) =>
                Effect.logWarning(`port "${port.name}": POST failed`, cause),
              ),
            ),
        )
      const cursor = { lastEventId: settings.lastEventId }
      const connection = (opened: Effect.Effect<void>) =>
        readEvents({
          client,
          url,
          cursor,
          opened,
          onEvent: (event) =>
            Effect.sync(() =>
              deliverText(channel as never, "an event", event.data),
            ),
        }).pipe(lost(`port "${port.name}"`))
      const follow = reconnecting(
        connection,
        settings.reconnect ?? reconnectDefault,
        channel.report,
      )
      // One reading fiber at most: starting one interrupts the one before.
      const run = yield* FiberHandle.makeRuntime<never>()
      channel.onListening((listening) => {
        if (listening) run(follow)
        else {
          run(Effect.void)
          channel.report("Closed")
        }
      })
      return channel
    }),
  )
