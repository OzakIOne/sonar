import type { Cause, Scope } from "effect"
import { signal, untrack } from "../signal/core.ts"
import { ErrorBoundary as Boundary, provideService } from "./scoped.ts"
import {
  type AnyContent,
  type Child,
  type ErrorsOf,
  nodes,
  type ServicesOf,
  type Tag,
  type TagOf,
  view,
  type View,
} from "./view.ts"

/**
 * What an error fallback receives, for an `ErrorBoundary` and the root
 * route's `errorComponent` alike: the `Cause` (`Cause.findErrorOption` for a typed
 * failure, `Cause.hasDies` for a bug) and `reset`, which builds the failed
 * view again (a route's reruns its navigation).
 */
export interface ErrorProps {
  readonly cause: Cause.Cause<unknown>
  readonly reset: () => void
}

/**
 * Shows `fallback` in place of `self` when a component body inside it dies
 * (a defect, or a body that waits): `ErrorBoundary(h.div(Page()), ({ cause,
 * reset }) => h.button({ onClick: reset }, "retry"))`. Typed failures go to
 * `recover`. The nearest boundary wins; `reset` builds `self` again.
 */
export const ErrorBoundary = <T extends Tag, E, R, F extends AnyContent>(
  self: View<T, E, R>,
  fallback: (props: ErrorProps) => F,
): View<T | TagOf<F>, E | ErrorsOf<F>, R | ServicesOf<F> | Scope.Scope> =>
  view(() => {
    const builds = signal(0)
    const reset = () => builds.update((n) => n + 1)
    return nodes(() => {
      builds()
      return untrack(() =>
        provideService(
          self,
          Boundary,
          ({ cause }) => fallback({ cause, reset }) as Child,
        ),
      )
    })
  }) as never
