import {
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  type Scope,
  Tracer,
} from "effect"
import type { Inspection, Running } from "../machine/actor.ts"
import type { AnyMachine } from "../machine/definition.ts"
import type { Tagged } from "../machine/machine.ts"
import type { AnyRoute } from "../router/route.ts"
import type { RouterShape } from "../router/router.ts"

/**
 * What the core tells the features that watch an app: the event log
 * (`sigil/log`), the replay (`sigil/replay`), WebMCP (`sigil/webmcp`) and a
 * scene (`sigil/test`). The core (actors, the router, queries, ports,
 * diagnostics) reads `Instrumentation` and imports none of them. Each
 * feature provides its hooks under its own key (`part`), so their Layers
 * compose in any order, chained or merged side by side: `Instrumentation` is
 * every part found in the services, combined. By default nothing watches:
 * every hook is absent, and the core checks for that before it allocates
 * anything.
 */

/** What an entry records. */
export type Kind =
  | "navigate"
  | "loader"
  | "reload"
  | "invalidate"
  | "actor"
  | "transition"
  | "diagnostic"
  | "port"

/** A value that survives `JSON.stringify` unchanged. */
export type Json =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<Json>
  | { readonly [key: string]: Json }

/** An entry before the log numbers it. */
export interface Recorded {
  /** `Clock` milliseconds when it was recorded. */
  readonly at: number
  readonly kind: Kind
  readonly name: string
  readonly detail: Json
  readonly traceId?: string
  readonly spanId?: string
}

/** One piece of unfinished work, as a scene describes it when it cannot settle. */
export interface Busy {
  readonly what: string
  /**
   * It waits on something outside Effect (a Promise): settling waits for it
   * in real time instead of moving the `TestClock` on.
   */
  readonly outside?: boolean
}

/** An actor about to start, as the hooks see it. */
export interface Starting {
  readonly machine: AnyMachine
  readonly name: string
  /** `useMachine`'s `tools` option. */
  readonly tools: unknown
}

/** A started actor, as the hooks see it. */
export interface Started {
  readonly actor: Running<Tagged, Tagged>
  /** Shows `state` through the handle, without touching the actor (time travel). */
  readonly show: (state: Tagged) => void
}

/** How one actor is watched. */
export interface ActorHooks {
  /** Its id in the inspections (the event log's `<name>#<n>`); its name by default. */
  readonly id?: string
  /** The state it starts from instead of its machine's initial one. */
  readonly from?: Tagged
  /** Called with each inspection, in order. */
  readonly inspect?: (event: Inspection) => void | Effect.Effect<void>
  /** Runs once it started, in its Scope: closing it stops the actor. */
  readonly started?: (
    started: Started,
  ) => Effect.Effect<void, never, Scope.Scope>
}

/** The router, once it runs, as the hooks see it. */
export interface Routing {
  readonly router: RouterShape
  /** The leaf routes that render a page. */
  readonly routes: ReadonlyArray<AnyRoute>
  /** Goes to `href`, replacing the history entry; succeeds once its page is rendered. */
  readonly show: (href: string) => Effect.Effect<void>
}

export interface InstrumentationShape {
  /** Records an entry: what `note` writes to. */
  readonly record?: (entry: Recorded) => void
  /** While true, what the user does is ignored: events sent through a handle, navigations (time travel). */
  readonly paused?: () => boolean
  /** Runs `deliver` (a message from outside, through a port) now, or later while paused. */
  readonly deliver?: (deliver: () => void) => void
  /** Each actor about to start; runs in the actor's Scope. */
  readonly actor?: (
    actor: Starting,
  ) => Effect.Effect<ActorHooks, never, Scope.Scope>
  /** The router, once it runs; runs in the router's Scope. */
  readonly router?: (
    routing: Routing,
  ) => Effect.Effect<void, never, Scope.Scope>
  /** Adds `probe`, asked for the work still going on (a scene settling); returns its removal. */
  readonly busy?: (probe: () => Busy | undefined) => () => void
}

/** Nothing watches. */
const none: InstrumentationShape = {}

/** Every feature's key, by name: one Reference per name, however often its module is evaluated. */
const parts = new Map<string, Context.Reference<InstrumentationShape>>()

/**
 * The key a feature provides its hooks under (`sigil/log`, `sigil/replay`,
 * …). Each feature has its own, so features provided side by side
 * (`Layer.mergeAll`) or one inside the other all watch.
 */
export const part = (key: string): Context.Reference<InstrumentationShape> => {
  let found = parts.get(key)
  if (found === undefined)
    parts.set(
      key,
      (found = Context.Reference<InstrumentationShape>(key, {
        defaultValue: () => none,
      })),
    )
  return found
}

/** The parts found in `context`, to pass on. */
const carried = (context: Context.Context<never>): Context.Context<never> => {
  let out = Context.empty() as Context.Context<never>
  for (const key of parts.values()) {
    const hooks = Context.get(context, key)
    if (hooks !== none) out = Context.add(out, key, hooks)
  }
  return out
}

/**
 * What a feature's Layer provides: `hooks` under its `key`, and the parts it
 * was given, passed on. So features compose in any order: merged side by
 * side, or chained with `Layer.provide` (which keeps only the last Layer's
 * services) as well as `Layer.provideMerge`.
 */
export const contribute = <E, R>(
  key: string,
  hooks: Effect.Effect<InstrumentationShape, E, R>,
): Effect.Effect<Context.Context<never>, E, R> =>
  Effect.flatMap(Effect.context<never>(), (context) =>
    Effect.map(hooks, (own) => Context.add(carried(context), part(key), own)),
  )

/**
 * `hooks` under `key`, after the ones `context` already holds under it: a
 * feature provided again inside itself (a hot boundary inside another) adds
 * to the outer one instead of replacing it.
 */
export const nested = (
  context: Context.Context<never>,
  key: string,
  hooks: InstrumentationShape,
): Context.Context<never> => {
  const reference = part(key)
  const outer = Context.get(context, reference)
  return Context.make(
    reference,
    outer === none ? hooks : combine(outer, hooks),
  ) as Context.Context<never>
}

/** A Layer that provides `hooks` under the feature `key` (see `contribute`). */
export const layer = <E, R>(
  key: string,
  hooks: Effect.Effect<InstrumentationShape, E, R>,
): Layer.Layer<never, E, R> => Layer.effectContext(contribute(key, hooks))

const both = <A extends ReadonlyArray<unknown>>(
  first: ((...args: A) => void) | undefined,
  second: ((...args: A) => void) | undefined,
): ((...args: A) => void) | undefined =>
  first === undefined
    ? second
    : second === undefined
      ? first
      : (...args) => {
          first(...args)
          second(...args)
        }

const andThen = <A>(
  first: ((a: A) => Effect.Effect<void, never, Scope.Scope>) | undefined,
  second: ((a: A) => Effect.Effect<void, never, Scope.Scope>) | undefined,
) =>
  first === undefined
    ? second
    : second === undefined
      ? first
      : (a: A) => Effect.andThen(first(a), second(a))

const inspectBoth =
  (
    first: (event: Inspection) => void | Effect.Effect<void>,
    second: (event: Inspection) => void | Effect.Effect<void>,
  ) =>
  (event: Inspection): void | Effect.Effect<void> => {
    const one = first(event)
    const two = second(event)
    return Effect.isEffect(one)
      ? Effect.isEffect(two)
        ? Effect.andThen(one, two)
        : one
      : two
  }

const hooksBoth = (first: ActorHooks, second: ActorHooks): ActorHooks => {
  const id = first.id ?? second.id
  const from = first.from ?? second.from
  const inspect =
    first.inspect === undefined
      ? second.inspect
      : second.inspect === undefined
        ? first.inspect
        : inspectBoth(first.inspect, second.inspect)
  const started = andThen(first.started, second.started)
  return {
    ...(id === undefined ? {} : { id }),
    ...(from === undefined ? {} : { from }),
    ...(inspect === undefined ? {} : { inspect }),
    ...(started === undefined ? {} : { started }),
  }
}

/** `outer`'s hooks, then `inner`'s. */
const combine = (
  outer: InstrumentationShape,
  inner: InstrumentationShape,
): InstrumentationShape => {
  const record = both(outer.record, inner.record)
  const paused =
    outer.paused === undefined
      ? inner.paused
      : inner.paused === undefined
        ? outer.paused
        : () => outer.paused!() || inner.paused!()
  const deliver =
    outer.deliver === undefined
      ? inner.deliver
      : inner.deliver === undefined
        ? outer.deliver
        : (run: () => void) => outer.deliver!(() => inner.deliver!(run))
  const actor =
    outer.actor === undefined
      ? inner.actor
      : inner.actor === undefined
        ? outer.actor
        : (starting: Starting) =>
            Effect.zipWith(
              outer.actor!(starting),
              inner.actor!(starting),
              hooksBoth,
            )
  const router = andThen(outer.router, inner.router)
  const busy =
    outer.busy === undefined
      ? inner.busy
      : inner.busy === undefined
        ? outer.busy
        : (probe: () => Busy | undefined) => {
            const one = outer.busy!(probe)
            const two = inner.busy!(probe)
            return () => {
              one()
              two()
            }
          }
  return {
    ...(record === undefined ? {} : { record }),
    ...(paused === undefined ? {} : { paused }),
    ...(deliver === undefined ? {} : { deliver }),
    ...(actor === undefined ? {} : { actor }),
    ...(router === undefined ? {} : { router }),
    ...(busy === undefined ? {} : { busy }),
  }
}

/** Combinations already made, so an actor start with features provided allocates no hooks. */
const combined = new WeakMap<
  InstrumentationShape,
  WeakMap<InstrumentationShape, InstrumentationShape>
>()

const combineCached = (
  outer: InstrumentationShape,
  inner: InstrumentationShape,
): InstrumentationShape => {
  let inners = combined.get(outer)
  if (inners === undefined) combined.set(outer, (inners = new WeakMap()))
  let pair = inners.get(inner)
  if (pair === undefined) inners.set(inner, (pair = combine(outer, inner)))
  return pair
}

/** The hooks of every part in `context`, combined in the order the parts were declared. */
const read = (context: Context.Context<never>): InstrumentationShape => {
  let all = none
  for (const key of parts.values()) {
    const hooks = Context.get(context, key)
    if (hooks !== none) all = all === none ? hooks : combineCached(all, hooks)
  }
  return all
}

/**
 * What watches the app: the hooks of every feature provided, combined (in
 * the order their keys were declared). With none, an empty shape.
 */
export const Instrumentation: Effect.Effect<InstrumentationShape> = Effect.map(
  Effect.context<never>(),
  read,
)

const write = (
  record: (entry: Recorded) => void,
  kind: Kind,
  name: string,
  detail: Json,
) =>
  Effect.flatMap(Clock.currentTimeMillis, (at) =>
    Effect.map(Effect.serviceOption(Tracer.ParentSpan), (span) =>
      record(
        Option.isSome(span)
          ? {
              at,
              kind,
              name,
              detail,
              traceId: span.value.traceId,
              spanId: span.value.spanId,
            }
          : { at, kind, name, detail },
      ),
    ),
  )

/** Records an entry with `hooks` (captured where a Layer was built), with the current span's ids. */
export const noteWith = (
  hooks: InstrumentationShape,
  kind: Kind,
  name: string,
  detail: Json = null,
): Effect.Effect<void> =>
  hooks.record === undefined
    ? Effect.void
    : write(hooks.record, kind, name, detail)

/** Records an entry in the event log, with the current span's ids; nothing without one. */
export const note = (
  kind: Kind,
  name: string,
  detail: Json = null,
): Effect.Effect<void> =>
  Effect.flatMap(Instrumentation, (hooks) =>
    noteWith(hooks, kind, name, detail),
  )

const outcomeOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit)
    ? "success"
    : Cause.hasInterruptsOnly(exit.cause)
      ? "interrupted"
      : "failure"

/** Runs `self` and records one entry when it ends, with `ms` and `outcome` added to `detail`. */
export const timed = <A, E, R>(
  self: Effect.Effect<A, E, R>,
  kind: Kind,
  name: string,
  detail: { readonly [key: string]: Json },
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Instrumentation, ({ record }) =>
    record === undefined
      ? self
      : Effect.flatMap(Clock.currentTimeMillis, (start) =>
          Effect.onExit(self, (exit) =>
            Effect.flatMap(Clock.currentTimeMillis, (end) =>
              write(record, kind, name, {
                ...detail,
                ms: end - start,
                outcome: outcomeOf(exit),
              }),
            ),
          ),
        ),
  )

/** Runs `self`, reported as `busy` while it runs. */
export const reporting = <A, E, R>(
  busy: Busy,
  self: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Instrumentation, (instrumentation) =>
    instrumentation.busy === undefined
      ? self
      : Effect.acquireUseRelease(
          Effect.sync(() => instrumentation.busy!(() => busy)),
          () => self,
          (unwatch) => Effect.sync(unwatch),
        ),
  )

/** Adds `probe` until the Scope closes. */
export const watchBusy = (
  probe: () => Busy | undefined,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.flatMap(Instrumentation, ({ busy }) =>
    busy === undefined
      ? Effect.void
      : Effect.acquireRelease(
          Effect.sync(() => busy(probe)),
          (unwatch) => Effect.sync(unwatch),
        ).pipe(Effect.asVoid),
  )
