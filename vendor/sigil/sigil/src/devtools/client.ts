import { type Duration, Effect, Layer, Schedule, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpClient, HttpClientRequest } from "effect/http"
import { type Entry, EventLog } from "../log/log.ts"
import { Replay } from "../replay/replay.ts"
import { untrack } from "../signal/core.ts"
import { Batch, BatchReply } from "./wire.ts"

export interface ClientOptions {
  /** Where the devtools take entries: `${path}/log` of `Devtools.layer`, such as `/__sigil/log`. */
  readonly url: string
  /** This page's id in the devtools; a new one by default. */
  readonly page?: string
  /** How often new entries are sent (250 ms). */
  readonly interval?: Duration.Input
}

const encode = Schema.encodeEffect(Schema.fromJsonString(Batch))
const decodeReply = Schema.decodeUnknownEffect(BatchReply)

/**
 * The browser's side of the devtools: posts what the `EventLog` records to
 * them in batches, every `interval` even when there is nothing new, and
 * applies the travel requests agents made (`go_to`), which the reply
 * carries, to the `Replay` when there is one. A failed post keeps its entries
 * and sends them again with the next batch; the devtools ignore entries they
 * already have. Needs the `EventLog` and an `HttpClient`.
 */
export const layerClient = (
  options: ClientOptions,
): Layer.Layer<never, never, EventLog | HttpClient.HttpClient> =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const log = yield* EventLog
      const replay = yield* Effect.serviceOption(Replay)
      const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
      const runFork = Effect.runForkWith(yield* Effect.context<never>())
      const page = options.page ?? SecureRandom.uuidV4Unsafe()
      let unsent: ReadonlyArray<Entry> = untrack(log.entries)
      const unsubscribe = log.subscribe((entry) => {
        unsent = [...unsent, entry]
      })
      const send = Effect.suspend(() => {
        const entries = unsent
        return encode({
          page,
          ...(typeof location === "undefined" ? {} : { href: location.href }),
          entries,
        }).pipe(
          Effect.flatMap((body) =>
            client.execute(
              HttpClientRequest.post(options.url).pipe(
                HttpClientRequest.bodyText(body, "application/json"),
              ),
            ),
          ),
          Effect.tap(() =>
            Effect.sync(() => {
              unsent = unsent.slice(entries.length)
            }),
          ),
          Effect.flatMap((response) => response.json),
          Effect.flatMap(decodeReply),
          Effect.tap((reply) =>
            Effect.sync(() => {
              if (replay._tag === "None") return
              for (const request of reply.travel)
                runFork(
                  request.seq === undefined
                    ? replay.value.resume
                    : replay.value.goTo(request.seq),
                )
            }),
          ),
          Effect.ignore,
        )
      })
      // Runs after the sender is interrupted: one last send of what is left.
      yield* Effect.addFinalizer(() =>
        Effect.andThen(Effect.sync(unsubscribe), send),
      )
      yield* Effect.forkScoped(
        Effect.repeat(send, Schedule.spaced(options.interval ?? 250)),
      )
    }),
  )
