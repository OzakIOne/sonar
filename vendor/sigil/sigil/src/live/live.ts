import { Effect, type Schedule, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpClient } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { note } from "../instrumentation/instrumentation.ts"
import {
  readEvents,
  reconnectDefault,
  reconnecting,
} from "../port/connection.ts"
import { internalsOf, Router } from "../router/router.ts"

/**
 * The browser side of live queries. The server's live channel
 * (`sigil/server`'s `Live`) sends the reactivity keys each write invalidated
 * as server-sent events; `follow` invalidates them here, so every loader that
 * reads one reloads in place.
 *
 * Events carry ids; a first connection gets a `ready` event with the current
 * one. After a lost connection, `follow` reconnects with `Last-Event-ID`
 * (the same reconnection as a port's `layerEventSource`) and the server
 * replays the keys sent meanwhile; when it no longer has them (it
 * restarted, or too many events passed) it sends `reset` and `follow`
 * reloads every keyed loader (`router.refresh`).
 */

/** The data of an `invalidate` event; `reset` carries no keys. */
export const Invalidation = Schema.Struct({
  keys: Schema.Array(Schema.String),
  origin: Schema.optional(Schema.String),
})
export type Invalidation = typeof Invalidation.Type

/** The request header that names the page a write came from. */
export const originHeader = "x-sigil-origin"

/**
 * This page's id. Send it as `originHeader` with a write whose keys this page
 * already handled (it invalidated them, or applied the write's
 * `RouterState`): `follow` then ignores the echo of that write.
 *
 * Made on the first call, then the same for the page's life: importing this
 * module generates nothing, so a server runtime that forbids random values in
 * its global scope (Cloudflare Workers) can load it.
 */
let made: string | undefined
export const origin = (): string => (made ??= SecureRandom.uuidV4Unsafe())

export interface FollowOptions {
  /**
   * Where to replay from: by default the live id of the server render the
   * router started from (`RouterState.live`), so no write since is missed.
   */
  readonly lastEventId?: string | undefined
  /** The wait between reconnection attempts: 250 ms doubling up to 10 s by default, starting over once connected. */
  readonly reconnect?: Schedule.Schedule<unknown, unknown>
}

/**
 * Follows the live channel at `url` for as long as it runs: fork it in the
 * Scope of the app (`Effect.forkScoped`). Needs the `Router`, the
 * `Reactivity` it listens to, and an `HttpClient`.
 */
export const follow = (
  url: string,
  options: FollowOptions = {},
): Effect.Effect<
  void,
  Schema.SchemaError,
  HttpClient.HttpClient | Reactivity.Reactivity | Router
> =>
  Effect.gen(function* () {
    const router = yield* Router
    const reactivity = yield* Reactivity.Reactivity
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const decode = Schema.decodeUnknownEffect(
      Schema.fromJsonString(Invalidation),
    )
    const cursor = {
      lastEventId: options.lastEventId ?? internalsOf(router).servedLive,
    }
    const connection = (opened: Effect.Effect<void>) =>
      readEvents({
        client,
        url,
        cursor,
        opened,
        onEvent: Effect.fnUntraced(function* (event) {
          if (event.event === "reset")
            return yield* Effect.andThen(
              note("invalidate", "reset", { from: "live", keys: [] }),
              router.refresh,
            )
          if (event.event !== "invalidate") return
          const data = yield* decode(event.data)
          if (data.origin === origin()) return
          yield* note("invalidate", "live", { from: "live", keys: data.keys })
          yield* reactivity.invalidate(data.keys)
        }),
      }).pipe(
        // A lost connection is opened again; data that does not decode ends `follow`.
        Effect.catchTag(["HttpClientError", "SseError"], (error) =>
          Effect.logDebug("sigil/live: connection lost, reconnecting", error),
        ),
      )
    yield* reconnecting(
      connection,
      options.reconnect ?? reconnectDefault,
      () => {},
    )
  })
