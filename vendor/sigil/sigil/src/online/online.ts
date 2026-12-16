import { Context, Effect, Stream } from "effect"

/**
 * Whether the device can reach the network: what an outbox waits for before
 * it sends, and what tells queries to look their shown results up again.
 * One service, so a test or a server replaces it once for both.
 */
export interface Connectivity {
  /** Completes once the device can reach the network: at once when it can. */
  readonly wait: Effect.Effect<void>
  /** One element each time the network comes back. */
  readonly reconnects: Stream.Stream<void>
}

const inBrowser = () => typeof window !== "undefined"

/** Online in a page without `window` (a server, a test); else `navigator.onLine` and the `online` event. */
const browserOnline: Connectivity = {
  wait: Effect.callback<void>((resume) => {
    if (!inBrowser() || navigator.onLine !== false) {
      resume(Effect.void)
      return
    }
    const online = () => resume(Effect.void)
    window.addEventListener("online", online, { once: true })
    return Effect.sync(() => window.removeEventListener("online", online))
  }),
  reconnects: Stream.suspend(() =>
    inBrowser()
      ? Stream.map(Stream.fromEventListener(window, "online"), () => undefined)
      : Stream.never,
  ),
}

/**
 * The device's connectivity, read by `Outbox` and `QueryClient`. The
 * browser's by default; provide another to drive it in tests (a `Latch`'s
 * `await` is a `wait`, a `PubSub`'s stream is `reconnects`).
 */
export const Online = Context.Reference<Connectivity>("sigil/Online", {
  defaultValue: () => browserOnline,
})
