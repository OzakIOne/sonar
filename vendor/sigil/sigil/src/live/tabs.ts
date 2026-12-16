import { Effect, Layer, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { note } from "../instrumentation/instrumentation.ts"
import { flatten, type KeysInput } from "./keys.ts"

const Message = Schema.Struct({ keys: Schema.Array(Schema.String) })
const decode = Schema.decodeUnknownOption(Message)

/**
 * A `Reactivity` shared by the app's tabs: every key a tab invalidates is
 * posted on the `BroadcastChannel` `name`, and the keys the other tabs post
 * are invalidated here, so a write in one tab reloads what every tab shows.
 * What a tab receives is not posted again, and is an `invalidate` entry of
 * the event log (`from: "tab"`). Where `BroadcastChannel` does not
 * exist it is the plain in-memory `Reactivity`.
 */
export const layerCrossTab = (
  name = "sigil",
): Layer.Layer<Reactivity.Reactivity> =>
  Layer.effect(
    Reactivity.Reactivity,
    Effect.gen(function* () {
      const base = yield* Reactivity.make
      if (typeof BroadcastChannel === "undefined") return base
      const channel = yield* Effect.acquireRelease(
        Effect.sync(() => new BroadcastChannel(name)),
        (channel) => Effect.sync(() => channel.close()),
      )
      const record = Effect.runSyncWith(yield* Effect.context<never>())
      channel.onmessage = (event: MessageEvent) => {
        const message = decode(event.data)
        if (message._tag === "None") return
        record(
          note("invalidate", "tab", { from: "tab", keys: message.value.keys }),
        )
        base.invalidateUnsafe(message.value.keys)
      }
      const post = (keys: KeysInput) =>
        channel.postMessage({ keys: flatten(keys) })
      return Reactivity.Reactivity.of({
        ...base,
        invalidateUnsafe: (keys) => {
          post(keys)
          base.invalidateUnsafe(keys)
        },
        invalidate: (keys) =>
          Effect.andThen(
            Effect.sync(() => post(keys)),
            base.invalidate(keys),
          ),
        mutation: (keys, effect) =>
          Effect.tap(
            effect,
            Effect.andThen(
              Effect.sync(() => post(keys)),
              base.invalidate(keys),
            ),
          ),
      })
    }),
  )
