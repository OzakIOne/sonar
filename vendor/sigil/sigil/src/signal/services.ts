import type { Context, Effect } from "effect"

/**
 * What runs Effects under an owner: the Context (services and Scope) of the
 * nearest component and a way to run a component body. Every owner inherits
 * its parent's. Kept in its own module with a type-only Effect import, so an
 * app that only uses signals does not bundle Effect.
 */
export interface Runtime {
  readonly context: Context.Context<never>
  /**
   * Runs a component body synchronously to an Exit under a child owner with
   * its own Scope (a child of this Context's Scope), then `build`s its value,
   * or what the nearest `ErrorBoundary` renders for its failure. Removing the
   * component closes its Scope; closing the render's Scope waits for it.
   */
  readonly runBody: <B>(
    name: string,
    body: Effect.Effect<unknown, unknown, never>,
    build: (child: unknown) => B,
  ) => B
  /** The same runtime with a changed Context, for a subtree. */
  readonly provide: (
    f: (context: Context.Context<never>) => Context.Context<never>,
  ) => Runtime
  /** The same runtime with `services` added, replacing those it already has. */
  readonly merge: (services: Context.Context<never>) => Runtime
}
