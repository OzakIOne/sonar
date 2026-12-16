import { Cause, Context, Effect, Exit, Fiber, FiberSet, Scope } from "effect"
import { diagnose } from "../diagnostics/index.ts"
import { SIGIL_COMPONENT_FAILED } from "../diagnostics/codes.ts"
import { dual } from "effect/Function"
import {
  getOwner,
  onCleanup,
  type Owner,
  owner,
  OwnerNode,
  runWithOwner,
  setFiberOwner,
  signal,
  untrack,
} from "../signal/core.ts"
import type { Runtime } from "../signal/services.ts"
import {
  type AnyContent,
  type Child,
  type ErrorsOf,
  type HostNode,
  type Host,
  mountUnsafe,
  nodes,
  type ServicesOf,
  type Tag,
  type TagOf,
  view,
  type View,
  withRuntime,
} from "./view.ts"

/**
 * What a component renders when its body fails (or waits). Provide one for a
 * subtree with `provideService(ErrorBoundary, ...)`; the root route's
 * `errorComponent` is one. With none, the component renders nothing and the
 * failure is logged.
 */
export const ErrorBoundary = Context.Reference<
  | ((failure: {
      readonly cause: Cause.Cause<unknown>
      readonly component: string
    }) => Child)
  | undefined
>("sigil/ErrorBoundary", { defaultValue: () => undefined })

/**
 * Where a typed failure of a component body goes: set by the nearest
 * `recover`. Defects (and bodies that wait) still go to `ErrorBoundary`.
 */
const Recover = Context.Reference<((error: unknown) => void) | undefined>(
  "sigil/Recover",
  { defaultValue: () => undefined },
)

/** The owner of the component whose fibers run with this Context. */
const ComponentOwner = Context.Reference<Owner | undefined>(
  "sigil/ComponentOwner",
  { defaultValue: () => undefined },
)

setFiberOwner(() => Fiber.getCurrent()?.getRef(ComponentOwner))

/** Reports a failed body that no `ErrorBoundary` handles. */
type Report = (
  component: string,
  cause: Cause.Cause<unknown>,
  context: Context.Context<never>,
) => void

/** What every runtime of one render shares. */
interface Render {
  /** Keeps the rest of a removed component's teardown, so the root Scope can wait for it. */
  readonly closing: (finalizers: Effect.Effect<void>) => void
  readonly report: Report
}

/**
 * A runtime whose component Scopes are children of the Scope in `context`.
 * Removing a component closes its Scope without waiting (the UI never waits
 * for teardown); `closing` keeps the rest of that work, so whoever owns the
 * root Scope can wait for it. One object per component: its methods are on
 * the prototype.
 */
class ComponentRuntime implements Runtime {
  readonly context: Context.Context<never>
  readonly render: Render
  constructor(context: Context.Context<never>, render: Render) {
    this.context = context
    this.render = render
  }

  provide(
    f: (context: Context.Context<never>) => Context.Context<never>,
  ): Runtime {
    return new ComponentRuntime(f(this.context), this.render)
  }

  merge(services: Context.Context<never>): Runtime {
    return new ComponentRuntime(
      Context.merge(this.context, services),
      this.render,
    )
  }

  runBody<B>(
    name: string,
    body: Effect.Effect<unknown, unknown, never>,
    build: (child: unknown) => B,
  ): B {
    const { context, render } = this
    const scope = Scope.forkUnsafe(Context.getUnsafe(context, Scope.Scope))
    const self = new Component(getOwner(), scope, render)
    const own = Context.add(
      Context.add(context, Scope.Scope, scope),
      ComponentOwner,
      self,
    )
    self.runtime = new ComponentRuntime(own, render)
    return runWithOwner(self, () =>
      untrack(() => {
        const exit = Effect.runSyncExitWith(own)(body)
        if (Exit.isSuccess(exit)) return build(exit.value)
        const recovering = Context.get(context, Recover)
        const error = Cause.findError(exit.cause)
        if (recovering !== undefined && error._tag === "Success") {
          recovering(error.success)
          return build(null)
        }
        const boundary = Context.get(context, ErrorBoundary)
        if (boundary !== undefined)
          return build(boundary({ cause: exit.cause, component: name }))
        render.report(name, exit.cause, own)
        return build(null)
      }),
    )
  }
}

/**
 * A component's owner: a child of the owner that built it, whose disposal
 * closes the component's Scope after everything inside it is disposed.
 */
class Component extends OwnerNode {
  readonly scope: Scope.Closeable
  readonly render: Render
  constructor(
    parent: Owner | undefined,
    scope: Scope.Closeable,
    render: Render,
  ) {
    super(parent)
    this.scope = scope
    this.render = render
  }
  teardown(): void {
    const rest = Scope.closeUnsafe(this.scope, Exit.void)
    if (rest !== undefined) this.render.closing(Effect.uninterruptible(rest))
  }
}

/**
 * The runtime component bodies run with: the calling Effect's services, and
 * one Scope per component, each a child of its parent component's Scope and,
 * at the top, of the calling Effect's Scope. Closing that Scope waits for
 * every component's finalizers and fibers.
 */
export const makeRuntime: Effect.Effect<Runtime, never, Scope.Scope> =
  /* @__PURE__ */ Effect.gen(function* () {
    const context = yield* Effect.context<Scope.Scope>()
    const run = yield* FiberSet.makeRuntime<never, void, never>()
    return new ComponentRuntime(context, {
      closing: (finalizers) => {
        run(finalizers)
      },
      report: (component, cause, context) =>
        Effect.runSyncWith(context)(
          diagnose(SIGIL_COMPONENT_FAILED, {
            where: `component ${component}`,
            cause,
            level: "Error",
          }),
        ),
    })
  })

/**
 * Mounts for the lifetime of the Scope. The view's services (`R` of its
 * components) are required here, so a missing one is a type error:
 * `Layer.effectDiscard(mount(host, App(), el))` is the app.
 */
export const mount = <C extends Child>(
  host: Host,
  child: C,
  container: HostNode,
): Effect.Effect<void, never, Scope.Scope | ServicesOf<C>> =>
  Effect.gen(function* () {
    const runtime = yield* makeRuntime
    const dispose = mountUnsafe(host, child, container, runtime)
    yield* Effect.addFinalizer(() => Effect.sync(dispose))
  })

/**
 * Gives the components inside `self` a service: `provideService(Theme,
 * dark)(h.div(Page()))`. It is removed from the view's requirements.
 */
export const provideService: {
  <I, S>(
    tag: Context.Key<I, S>,
    service: NoInfer<S>,
  ): <T extends Tag, R, E>(self: View<T, E, R>) => View<T, E, Exclude<R, I>>
  <T extends Tag, R, E, I, S>(
    self: View<T, E, R>,
    tag: Context.Key<I, S>,
    service: NoInfer<S>,
  ): View<T, E, Exclude<R, I>>
} = dual(
  3,
  <T extends Tag, R, E, I, S>(
    self: View<T, E, R>,
    tag: Context.Key<I, S>,
    service: S,
  ): View<T, E, Exclude<R, I>> =>
    view(() =>
      withRuntime(
        (runtime) =>
          runtime.provide((context) => Context.add(context, tag, service)),
        () => self.build(),
      ),
    ),
)

/**
 * Handles the typed errors of the component bodies inside `self`: when one
 * fails with an error, the whole of `self` is replaced by what `fallback`
 * returns for it. The errors leave the view's `E` (`fallback`'s own join it):
 * `recover(Note({ id }), (error) => h.p(error.message))`. Defects still go to
 * the nearest `ErrorBoundary`. A failure after `self` was built shows the
 * fallback a microtask later.
 */
export const recover: {
  <E, F extends AnyContent>(
    fallback: (error: E) => F,
  ): <T extends Tag, R>(
    self: View<T, E, R>,
  ) => View<T | TagOf<F>, ErrorsOf<F>, R | ServicesOf<F>>
  <T extends Tag, R, E, F extends AnyContent>(
    self: View<T, E, R>,
    fallback: (error: E) => F,
  ): View<T | TagOf<F>, ErrorsOf<F>, R | ServicesOf<F>>
} = dual(
  2,
  <T extends Tag, R, E, F extends AnyContent>(
    self: View<T, E, R>,
    fallback: (error: E) => F,
  ): View<T | TagOf<F>, ErrorsOf<F>, R | ServicesOf<F>> =>
    view(() => {
      const failed = signal<{ readonly error: E } | undefined>(undefined)
      let building = false
      const fail = (error: unknown): void => {
        if (failed.peek() !== undefined) return
        // A failure while `self` is built is read right after; a later one
        // switches the region once the update that caused it has finished.
        if (building) failed.set({ error: error as E })
        else queueMicrotask(() => failed.set({ error: error as E }))
      }
      const inner = view(() => {
        const parent = getOwner()
        if (parent?.runtime === undefined) return self.build()
        const built = owner((dispose) => {
          runWithOwner(parent, () => onCleanup(dispose))
          getOwner()!.runtime = parent.runtime!.provide((context) =>
            Context.add(context, Recover, fail),
          )
          building = true
          try {
            const built = self.build()
            if (failed.peek() === undefined) return built
          } finally {
            building = false
          }
          dispose()
          return undefined
        })
        return built ?? nodes(fallback(failed.peek()!.error))
      })
      return nodes(() => {
        const failure = failed()
        return failure === undefined ? inner : fallback(failure.error)
      })
    }),
)
