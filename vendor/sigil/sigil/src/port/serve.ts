import { Cause, Effect, Layer, Schema, type Scope, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import type { Json } from "../instrumentation/instrumentation.ts"
import type { Port } from "./port.ts"

/**
 * The server side of a port, with the same declaration as the app's: what
 * the port's `incoming` Schema says comes into the app is what the server
 * sends, and what its `outgoing` Schema says goes out is what the server
 * receives. `Port.layerEventSource(port, url, { post: url })` is the app's
 * side.
 */
export type ServeOptions<In, Out, E, R, E2, R2> = {
  /** Where the port is served: `GET` for its events, `POST` for what the app sends. */
  readonly path: HttpRouter.PathInput
  /**
   * The messages for one app that connects, encoded with `incoming`.
   * `lastEventId` is the id of the last event it got before reconnecting,
   * when the messages carry ids (`id`). A stream that fails ends the
   * response, logged; the app reconnects.
   */
  readonly events: (lastEventId: string | undefined) => Stream.Stream<In, E, R>
  /** The id of each message (`id:`), which the app sends back as `Last-Event-ID` when it reconnects. */
  readonly id?: (message: In) => string
} & ([Out] extends [never]
  ? { readonly receive?: never }
  : {
      /**
       * Handles each message the app POSTs, decoded with `outgoing` (a body
       * it rejects is a 400). It answers 204, or 500 when `receive` fails.
       */
      readonly receive: (message: Out) => Effect.Effect<void, E2, R2>
    })

type Served<R> = Exclude<R, HttpServerRequest.HttpServerRequest | Scope.Scope>

/**
 * Serves `port` on the app's `HttpRouter`: `GET path` is a
 * `text/event-stream` of `events`, each message JSON encoded with the
 * port's `incoming` Schema, and `POST path` (for a port with outgoing
 * messages) decodes the body with `outgoing` and runs `receive`. Both run
 * in the request's fiber, so a client that goes away interrupts its stream.
 */
export const serve = <
  Name extends string,
  In,
  InE extends Json,
  Out,
  OutE extends Json,
  E = never,
  R = never,
  E2 = never,
  R2 = never,
>(
  port: Port<Name, In, InE, Out, OutE>,
  options: ServeOptions<In, Out, E, R, E2, R2>,
): Layer.Layer<never, never, HttpRouter.HttpRouter | Served<R | R2>> => {
  const encode = Schema.encodeSync(Schema.fromJsonString(port.incoming))
  const write = (message: In) =>
    Sse.encoder.write({
      _tag: "Event",
      event: "message",
      id: options.id?.(message),
      data: encode(message),
    })
  const get = HttpRouter.add(
    "GET",
    options.path,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const context = yield* Effect.context<R>()
      const events = options.events(request.headers["last-event-id"]).pipe(
        Stream.map(write),
        // A comment first: the response starts at once, so the app knows it is connected.
        (events) => Stream.concat(Stream.succeed(": connected\n\n"), events),
        Stream.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Stream.failCause(cause)
            : Stream.drain(
                Stream.fromEffect(
                  Effect.logError(`port "${port.name}": events failed`, cause),
                ),
              ),
        ),
        Stream.encodeText,
        Stream.provideContext(context),
      )
      return HttpServerResponse.stream(events, {
        contentType: "text/event-stream",
        headers: { "cache-control": "no-cache" },
      })
    }),
  )
  const receive = options.receive as
    ((message: Out) => Effect.Effect<void, E2, R2>) | undefined
  if (receive === undefined) return get as never
  const post = HttpRouter.add(
    "POST",
    options.path,
    HttpServerRequest.schemaBodyJson(port.outgoing).pipe(
      Effect.matchCauseEffect({
        onFailure: (cause) =>
          Effect.as(
            Effect.logDebug(`port "${port.name}": a rejected POST`, cause),
            HttpServerResponse.empty({ status: 400 }),
          ),
        onSuccess: (message) =>
          receive(message).pipe(
            Effect.as(HttpServerResponse.empty({ status: 204 })),
            Effect.catchCause((cause) =>
              Effect.as(
                Effect.logError(`port "${port.name}": receive failed`, cause),
                HttpServerResponse.empty({ status: 500 }),
              ),
            ),
          ),
      }),
    ),
  )
  return Layer.mergeAll(get, post) as never
}
