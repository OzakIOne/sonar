import { Cause, Effect, Exit, Schedule, Schema, Stream } from "effect"
import { Sse } from "effect/encoding"
import {
  type HttpClient,
  type HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http"

/**
 * @internal What every connection to the outside shares: its status, the
 * loop that opens it again after it closes, and the server-sent event
 * reader (the port's `layerEventSource` and the live channel's `follow`).
 */

/**
 * Where a port's connection is: `Closed` (nothing to read: no state listens
 * to a port that connects on demand, or its reconnect Schedule ended),
 * `Connecting` (not open yet), `Open`, `Reconnecting` (it was open and
 * closed; opening again).
 */
export const Status = Schema.Literals([
  "Closed",
  "Connecting",
  "Open",
  "Reconnecting",
])
export type Status = typeof Status.Type

/** 250 ms, doubling, at most 10 s between attempts. */
export const reconnectDefault: Schedule.Schedule<unknown, unknown> =
  Schedule.min([
    Schedule.exponential("250 millis"),
    Schedule.spaced("10 seconds"),
  ])

/**
 * Runs `connection` (it calls `opened` once it is open, and returns when it
 * closes or could not open) again and again, waiting `schedule` between
 * attempts; the Schedule starts over once a connection opens, and stops the
 * loop when it ends. `report` hears each status.
 */
export const reconnecting = Effect.fnUntraced(function* <E, R>(
  connection: (opened: Effect.Effect<void>) => Effect.Effect<void, E, R>,
  schedule: Schedule.Schedule<unknown, unknown>,
  report: (status: Status) => void,
) {
  let step = yield* Schedule.toStepWithSleep(schedule)
  let everOpened = false
  report("Connecting")
  while (true) {
    let open = false
    yield* connection(
      Effect.sync(() => {
        open = everOpened = true
        report("Open")
      }),
    )
    if (open) step = yield* Schedule.toStepWithSleep(schedule)
    report(everOpened ? "Reconnecting" : "Connecting")
    if (Exit.isFailure(yield* Effect.exit(step(undefined)))) {
      report("Closed")
      return
    }
  }
})

/** Logs a connection that broke, as a debug message: the loop opens it again. */
export const lost =
  (what: string) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A | void, never, R> =>
    Effect.catchCause(effect, (cause) =>
      Cause.hasInterruptsOnly(cause)
        ? // Nothing but interruptions: no typed failure to carry.
          Effect.failCause(cause as Cause.Cause<never>)
        : Effect.logDebug(`${what}: connection lost`, cause),
    )

/**
 * Reads the server-sent events of `url` once, with `client` (which fails on
 * a status that is not 2xx): `opened` runs when the response comes, each
 * event goes to `onEvent`, and it returns when the server ends the stream.
 * It asks with the id of the last event `cursor` saw (`Last-Event-ID`) and
 * keeps it up to date. `retry:` lines are read and ignored: the caller's
 * Schedule decides when to reconnect.
 */
export const readEvents = <E, R>(options: {
  readonly client: HttpClient.HttpClient
  readonly url: string
  readonly cursor: { lastEventId: string | undefined }
  readonly opened: Effect.Effect<void>
  readonly onEvent: (event: Sse.Event) => Effect.Effect<void, E, R>
}): Effect.Effect<
  void,
  HttpClientError.HttpClientError | Sse.SseError | E,
  R
> =>
  Effect.suspend(() => {
    const id = options.cursor.lastEventId
    const request = HttpClientRequest.get(options.url).pipe(
      HttpClientRequest.setHeader("accept", "text/event-stream"),
      id === undefined
        ? (request) => request
        : HttpClientRequest.setHeader("last-event-id", id),
    )
    let parsed: Array<Sse.AnyEvent> = []
    const parser = Sse.makeParser((event) => parsed.push(event))
    // HttpClientResponse.stream keeps the response open while the body is read.
    return HttpClientResponse.stream(
      Effect.tap(options.client.execute(request), () => options.opened),
    ).pipe(
      Stream.decodeText,
      Stream.runForEach((chunk) =>
        Effect.gen(function* () {
          const tooLarge = parser.feed(chunk)
          if (tooLarge !== undefined) return yield* tooLarge
          const batch = parsed
          parsed = []
          for (const event of batch) {
            if (event._tag === "Retry") continue
            if (event.id !== undefined) options.cursor.lastEventId = event.id
            yield* options.onEvent(event)
          }
        }),
      ),
    )
  })
