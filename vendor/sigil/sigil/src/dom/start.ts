import { Cause, Effect, Exit, Schema, type Scope } from "effect"
import { RouterView } from "../router/components.ts"
import { internalsOf, Router, stateId } from "../router/router.ts"
import { CauseJson, type Settled } from "../server/wire.ts"
import { render } from "./host.ts"
import { hydrateAfter } from "./hydrate.ts"

/** What a streamed page's inline script (`renderDocument`) keeps until `start` takes over. */
interface Streaming {
  /** The deferred fields that settled before `start`, in order. */
  readonly d: Array<Settled>
  /** Where the next ones go once the page is hydrated. */
  h: ((settled: ReadonlyArray<Settled>) => void) | null
}

const decodeCause = Schema.decodeUnknownExit(CauseJson)

/**
 * Starts a routed app in the browser, in `container`, for the lifetime of the
 * Scope. In a page a server rendered (`renderDocument`), the router already
 * took the server's state, so this waits until it has settled on that state
 * and hydrates `RouterView()`, the view the server drew, adopting its nodes;
 * elsewhere it renders `RouterView()`. Provide the router with `Router.layer`:
 *
 *   Layer.effectDiscard(start(document.getElementById("app")!)).pipe(
 *     Layer.provide(Router.layer({ root, pages })), …)
 *
 * While the page still streams, the deferred fields that arrived are given to
 * the router in the step that hydrates (the page shows them already), and
 * those that arrive later update the hydrated view.
 */
export const start = (
  container: Element,
): Effect.Effect<void, never, Router | Scope.Scope> =>
  Effect.gen(function* () {
    if (document.getElementById(stateId) === null)
      return yield* render(RouterView(), container)
    const router = yield* Router
    yield* router.settled
    const { settleDeferred } = internalsOf(router)
    const give = (settled: ReadonlyArray<Settled>) => {
      for (const each of settled) {
        if ("value" in each) {
          settleDeferred(each.id, each.key, {
            _tag: "Success",
            value: each.value,
          })
          continue
        }
        const cause = decodeCause(each.cause)
        settleDeferred(each.id, each.key, {
          _tag: "Failure",
          cause: Exit.isSuccess(cause) ? cause.value : Cause.die(each.cause),
        })
      }
    }
    const streaming = (globalThis as { $sigil?: Streaming }).$sigil
    yield* hydrateAfter(RouterView(), container, () => {
      if (streaming === undefined) return
      give(streaming.d.splice(0))
      streaming.h = give
    })
  })
