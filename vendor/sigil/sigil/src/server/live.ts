import {
  Context,
  Duration,
  Effect,
  Layer,
  PubSub,
  Random,
  Schema,
  Stream,
} from "effect"
import { Sse } from "effect/encoding"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { flatten, type KeysInput } from "../live/keys.ts"
import { Invalidation, originHeader } from "../live/live.ts"

/**
 * The server side of live queries: every key the server's `Reactivity`
 * invalidates is published to the browsers that follow the live channel
 * (`sigil/live`'s `follow`), as an `invalidate` server-sent event.
 *
 * `Live.layer` provides `Live` and the `Reactivity` the app's services use,
 * so `Reactivity.mutation(keys, write)` is all a write needs. Event ids are
 * `<epoch>-<n>`: a reconnection with `Last-Event-ID` gets the events it
 * missed from the last `buffer` ones; an id from another epoch (the server
 * restarted) or one too old gets `reset`, and the browser reloads everything.
 */

interface Published {
  readonly n: number
  readonly keys: ReadonlyArray<string>
  readonly origin: string | undefined
}

/** The page a write came from (`originHeader`); its echo is ignored by that page. */
export const LiveOrigin = Context.Reference<string | undefined>(
  "sigil/server/LiveOrigin",
  { defaultValue: () => undefined },
)

/** Where `singleFlight` collects the keys a write invalidates. */
export const CapturedKeys = Context.Reference<Set<string> | undefined>(
  "sigil/server/CapturedKeys",
  { defaultValue: () => undefined },
)

const encode = Schema.encodeSync(Schema.fromJsonString(Invalidation))

export class Live extends Context.Service<
  Live,
  {
    /** The id of the last event: what a server render embeds for its page to follow from. */
    readonly lastEventId: Effect.Effect<string>
    readonly publish: (
      keys: ReadonlyArray<string>,
      origin?: string,
    ) => Effect.Effect<void>
    /** The `text/event-stream` body for a browser whose last event was `lastEventId`. */
    readonly events: (lastEventId: string | undefined) => Stream.Stream<string>
  }
>()("sigil/server/Live") {
  /**
   * `Live` and the `Reactivity` that publishes what it invalidates (and
   * collects it for `singleFlight`). `buffer` is how many events a
   * reconnection can catch up on; `retry` the reconnection delay sent to
   * browsers.
   */
  static readonly layer = (
    options: {
      readonly buffer?: number
      readonly retry?: Duration.Input
    } = {},
  ): Layer.Layer<Live | Reactivity.Reactivity> =>
    Layer.effectContext(
      Effect.gen(function* () {
        const capacity = options.buffer ?? 1000
        const retry = Duration.fromInputUnsafe(options.retry ?? "1 second")
        const epoch = Math.abs(yield* Random.nextInt).toString(36)
        const pubsub = yield* PubSub.unbounded<Published>()
        const recent: Array<Published> = []
        let n = 0
        const idOf = (n: number) => `${epoch}-${n}`
        const publishUnsafe = (
          keys: ReadonlyArray<string>,
          origin: string | undefined,
        ) => {
          if (keys.length === 0) return
          const event: Published = { n: ++n, keys, origin }
          recent.push(event)
          if (recent.length > capacity) recent.shift()
          PubSub.publishUnsafe(pubsub, event)
        }
        const write = (event: Published) =>
          Sse.encoder.write({
            _tag: "Event",
            event: "invalidate",
            id: idOf(event.n),
            data: encode({
              keys: event.keys,
              ...(event.origin === undefined ? {} : { origin: event.origin }),
            }),
          })
        const live = Live.of({
          lastEventId: Effect.sync(() => idOf(n)),
          publish: (keys, origin) =>
            Effect.sync(() => publishUnsafe(keys, origin)),
          events: (lastEventId) =>
            Stream.unwrap(
              Effect.gen(function* () {
                // Subscribe before reading the buffer, so nothing falls between them.
                const subscription = yield* PubSub.subscribe(pubsub)
                const head = Sse.encoder.write(
                  new Sse.Retry({ duration: retry, lastEventId: undefined }),
                )
                // A first connection learns the current id, so its reconnection can catch up.
                let replay: Array<string> = [
                  Sse.encoder.write({
                    _tag: "Event",
                    event: "ready",
                    id: idOf(n),
                    data: encode({ keys: [] }),
                  }),
                ]
                let after = n
                if (lastEventId !== undefined) {
                  const [from, count] = lastEventId.split("-")
                  const last = Number(count)
                  const oldest = recent[0]?.n ?? n + 1
                  if (
                    from === epoch &&
                    Number.isInteger(last) &&
                    last <= n &&
                    last >= oldest - 1
                  ) {
                    replay = recent.filter((e) => e.n > last).map(write)
                  } else {
                    replay = [
                      Sse.encoder.write({
                        _tag: "Event",
                        event: "reset",
                        id: idOf(n),
                        data: encode({ keys: [] }),
                      }),
                    ]
                  }
                }
                after = n
                return Stream.concat(
                  Stream.fromIterable([head, ...replay]),
                  Stream.fromSubscription(subscription).pipe(
                    Stream.filter((event) => event.n > after),
                    Stream.map(write),
                  ),
                )
              }),
            ),
        })
        const base = yield* Reactivity.make
        const invalidate = (keys: KeysInput) =>
          Effect.contextWith((services: Context.Context<never>) => {
            const flat = flatten(keys)
            const captured = Context.get(services, CapturedKeys)
            if (captured !== undefined)
              for (const key of flat) captured.add(key)
            publishUnsafe(flat, Context.get(services, LiveOrigin))
            return base.invalidate(keys)
          })
        const reactivity = Reactivity.Reactivity.of({
          ...base,
          invalidateUnsafe: (keys) => {
            publishUnsafe(flatten(keys), undefined)
            base.invalidateUnsafe(keys)
          },
          invalidate,
          mutation: (keys, effect) => Effect.tap(effect, invalidate(keys)),
        })
        return Context.make(Live, live).pipe(
          Context.add(Reactivity.Reactivity, reactivity),
        )
      }),
    )

  /** `GET path`: the live channel. Add it to the app's `HttpRouter`. */
  static readonly route = (
    path: HttpRouter.PathInput,
  ): Layer.Layer<never, never, HttpRouter.HttpRouter | Live> =>
    HttpRouter.add(
      "GET",
      path,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const live = yield* Live
        return HttpServerResponse.stream(
          live.events(request.headers["last-event-id"]).pipe(Stream.encodeText),
          {
            contentType: "text/event-stream",
            headers: { "cache-control": "no-cache" },
          },
        )
      }),
    ) as Layer.Layer<never, never, HttpRouter.HttpRouter | Live>

  /** Runs a request handler with the page it came from (`originHeader`), for the echo. */
  static readonly withOrigin = <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R | HttpServerRequest.HttpServerRequest> =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      return yield* Effect.provideService(
        effect,
        LiveOrigin,
        request.headers[originHeader],
      )
    })
}
