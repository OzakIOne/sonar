import { Context, Effect, Equal, Option, type Scope } from "effect"
import { HostEffects, inertEffects } from "../render/platform.ts"
import { Instrumentation } from "../instrumentation/instrumentation.ts"
import {
  type Accessor,
  computed,
  type Owner,
  ownerNow,
  runWithOwner,
  SignalNode,
  untrack,
} from "../signal/core.ts"
import { start } from "./actor.ts"
import type {
  AnyMachine,
  EventOf,
  InputOf,
  Machine,
  ServicesOf,
} from "./definition.ts"
import { defaultKey, type KeyOf, project, type Projected } from "./project.ts"
import { type ValueMachine, valueInfo } from "./constructors.ts"
import {
  Elements,
  type Handle,
  makeElements,
  makeSenders,
  reserveElements,
  type Tagged,
} from "./machine.ts"

/**
 * Whether each event would be taken now: one accessor per event of `E`
 * (but the machine's own `$` events), notified only when its answer changes.
 */
export type Can<E extends Tagged> = {
  readonly [
    K in E["_tag"] as K extends `$${string}` ? never : K
  ]: Accessor<boolean>
}

/** Fine-grained readers of `From`: the state of a machine, the value of a value machine. */
export interface Readers<From> {
  /**
   * `f` of it, as an accessor that notifies only when its value changes
   * (`Equal.equals` by default: structurally equal data is equal). For a few
   * values: a count, a flag, a title.
   */
  readonly select: <A>(
    f: (from: From) => A,
    equals?: (a: A, b: A) => boolean,
  ) => Accessor<A>
  /**
   * `f` of it (all of it by default) as a projection: a read-only tree whose
   * every property read subscribes to that property alone, arrays matched by
   * `key` (an item's `id`, else its index). For large state: a transition
   * that changes one row writes one row.
   */
  readonly project: <A = From>(
    f?: (from: From) => A,
    options?: { readonly key?: KeyOf },
  ) => Accessor<Projected<A>>
  /**
   * Waits until it satisfies `predicate`, as the handle shows it: succeeds at
   * once when it does now, else with the first one shown that does.
   * Interrupting it stops waiting. For an Effect that waits on a machine's
   * answer, such as a `Router.block` asking a `Leaving` state:
   * `form.until((state) => state._tag !== "Leaving")`.
   */
  readonly until: {
    <B extends From>(refinement: (from: From) => from is B): Effect.Effect<B>
    (predicate: (from: From) => boolean): Effect.Effect<From>
  }
}

/**
 * sigil's handle: the renderer-neutral `Handle`, plus fine-grained readers of
 * the actor's state and `can`. The actor is the only writer; these only read.
 */
export interface MachineHandle<S extends Tagged, E extends Tagged>
  extends Handle<S, E>, Readers<S> {
  /** Whether each event would be taken in the current state: `disabled={() => !chat.can.Say()}`. */
  readonly can: Can<E>
}

/** The handle of a value machine: `select` and `project` read its value, and `value` is it. */
export interface ValueHandle<S extends Tagged, E extends Tagged, V>
  extends Handle<S, E>, Readers<V> {
  readonly can: Can<E>
  /** The value, notified only when it changes. */
  readonly value: Accessor<V>
}

/** The handle of a value machine with `task`: its value, and its task. */
export interface WorkingValueHandle<
  S extends Tagged,
  E extends Tagged,
  V,
  In,
  A,
  Err,
> extends ValueHandle<S, E, V> {
  /** Whether the task runs (the state is `Running`). */
  readonly running: Accessor<boolean>
  /** What the last run returned, while `Done`. */
  readonly result: Accessor<A | undefined>
  /** What the last run failed with, while `Failed`. */
  readonly error: Accessor<Err | undefined>
  /** Starts the task on the current value and `input`; ignored while it runs. */
  readonly run: [In] extends [void] ? () => void : (input: In) => void
  /** Goes back to `Idle` after `Done` or `Failed`, keeping the value. */
  readonly reset: () => void
}

/** The handle of a value machine of `V` whose task is `W` (`never` without one). */
export type ValueHandleOf<S extends Tagged, E extends Tagged, V, W> = [
  W,
] extends [never]
  ? ValueHandle<S, E, V>
  : W extends {
        readonly input: infer In
        readonly result: infer A
        readonly error: infer Err
      }
    ? WorkingValueHandle<S, E, V, In, A, Err>
    : never

/* eslint-disable typescript/no-explicit-any -- matching any machine's slots */
/** The handle `Actor.make` and `useMachine` return for a machine `M`. */
export type HandleOf<M> =
  M extends ValueMachine<infer S, infer E, any, any, infer V, infer W>
    ? ValueHandleOf<S, E, V, W>
    : M extends Machine<infer S, infer E, any, any>
      ? MachineHandle<S, E>
      : never
/* eslint-enable typescript/no-explicit-any */

/** How a machine's WebMCP tools are described to agents, given to `useMachine` as `tools`. */
export interface ToolsOptions<Tag extends string = string> {
  /** What the machine is for; starts every description of its tools. */
  readonly description?: string
  /** Per event: its tool's description, or `false` to keep it from agents. */
  readonly events?: { readonly [K in Tag]?: string | false }
  /** The `run` tool's description, or `false` to keep it from agents. */
  readonly run?: string | false
}

export interface UseMachineOptions<I, P = never, Tag extends string = string> {
  /** The machine's input, when its `initial` takes one. */
  readonly input?: I
  /** Services the actor needs beyond the ones it is started with, such as a component's options. */
  readonly provide?: Context.Context<P>
  /** Base for element ids; defaults to a unique `<machine name>-<n>`. */
  readonly id?: string
  /**
   * How its WebMCP tools are described to agents, or `false` for none. With
   * `WebMcp.layer` provided, every running machine's events are tools.
   */
  readonly tools?: ToolsOptions<Exclude<Tag, `$${string}`>> | false
}

/** Whether `event` would be taken in `state`: a transition for it, and a guard that passes where it is cheap to ask. */
const takes = (machine: AnyMachine, state: Tagged, tag: string): boolean => {
  const candidates = machine.transitionsOf(state._tag, tag)
  // A variant with fields is a constructor: its guard reads fields this question does not have.
  const variant = (machine.eventSchema as unknown as Record<string, unknown>)[
    tag
  ]
  for (const candidate of candidates) {
    if (candidate.guard === undefined || typeof variant === "function")
      return true
    try {
      const passed = candidate.guard({ state, event: variant })
      if (passed === true || Effect.isEffect(passed)) return true
    } catch {
      return true
    }
  }
  return false
}

/** `can`'s accessors, made on first read: one prototype per machine, a getter per event. */
const canPrototypes = new WeakMap<object, object>()
const canOf = (handle: LiveBase<Tagged, Tagged>): object => {
  const machine = handle._machine
  let prototype = canPrototypes.get(machine)
  if (prototype === undefined) {
    prototype = {}
    for (const tag of Object.keys(machine.eventSchema.variants)) {
      if (tag.startsWith("$")) continue
      Object.defineProperty(prototype, tag, {
        get(this: { readonly handle: LiveBase<Tagged, Tagged> }) {
          const accessor = this.handle._own((state) =>
            takes(machine, state, tag),
          )
          Object.defineProperty(this, tag, { value: accessor })
          return accessor
        },
      })
    }
    canPrototypes.set(machine, prototype)
  }
  return Object.assign(Object.create(prototype) as object, { handle })
}

/**
 * The handle's methods live on a prototype, and what it makes for a reader
 * (`elements`, `send`, `can`, a value machine's accessors) is made on first
 * read: a live machine holds its state signal and little else.
 */
class LiveBase<S extends Tagged, E extends Tagged> {
  /** @internal */ readonly _state: SignalNode<S>
  /** @internal */ readonly _send: (event: E) => void
  /** @internal */ readonly _machine: AnyMachine
  /** @internal */ readonly _elements: () => Elements["Service"]
  /** @internal Called with each state shown: projections, and `until`'s waits. */
  _listeners: Set<(next: S) => void> | undefined
  /** @internal The owner of the component that made the handle: accessors made on first read belong to it. */
  readonly _owner: Owner | undefined
  constructor(
    state: SignalNode<S>,
    send: (event: E) => void,
    machine: AnyMachine,
    elements: () => Elements["Service"],
  ) {
    this._state = state
    this._send = send
    this._machine = machine
    this._elements = elements
    this._listeners = undefined
    this._owner = ownerNow()
  }
  /** @internal `f` of the state, as an accessor notified when its value changes. */
  _select<A>(
    f: (state: S) => A,
    equals: (a: A, b: A) => boolean = Equal.equals,
  ): Accessor<A> {
    const state = this._state
    return computed(() => f(state.read()), { equals })
  }
  /** @internal `_select`, owned by the handle's component rather than by whatever first read it. */
  _own<A>(f: (state: S) => A): Accessor<A> {
    return runWithOwner(this._owner, () => untrack(() => this._select(f)))
  }
  /** @internal */
  _project<A>(f: (state: S) => A, key: KeyOf): Accessor<Projected<A>> {
    const projection = project(f(this._state.value), key)
    ;(this._listeners ??= new Set()).add((next) => projection.show(f(next)))
    return projection.value
  }
  /** @internal Waits for the first state shown (the current one included) that `test` accepts. */
  _until<A>(
    test: (state: S) => boolean,
    out: (state: S) => A,
  ): Effect.Effect<A> {
    return Effect.callback<A>((resume) => {
      const now = this._state.value
      if (test(now)) return resume(Effect.succeed(out(now)))
      const listeners = (this._listeners ??= new Set())
      const listener = (next: S) => {
        if (!test(next)) return
        listeners.delete(listener)
        resume(Effect.succeed(out(next)))
      }
      listeners.add(listener)
      return Effect.sync(() => listeners.delete(listener))
    })
  }
  declare readonly state: () => S
  matches(tag: S["_tag"]): boolean {
    return this._state.read()._tag === tag
  }
  get send(): object {
    const send = makeSenders<E>(this._machine.eventSchema, this._send)
    Object.defineProperty(this, "send", { value: send })
    return send
  }
  get can(): object {
    const can = canOf(this as unknown as LiveBase<Tagged, Tagged>)
    Object.defineProperty(this, "can", { value: can })
    return can
  }
  get elements(): Elements["Service"] {
    const elements = this._elements()
    Object.defineProperty(this, "elements", { value: elements })
    return elements
  }
  /** @internal Shows `next` through the handle. */
  _show(next: S): void {
    this._state.write(next)
    if (this._listeners !== undefined)
      for (const listener of this._listeners) listener(next)
  }
}
// `state` is called detached (`const { state } = handle`): it reads through the handle it was taken from.
Object.defineProperty(LiveBase.prototype, "state", {
  get(this: LiveBase<Tagged, Tagged>) {
    const state = this._state
    const read = () => state.read()
    Object.defineProperty(this, "state", { value: read })
    return read
  },
})

/** A machine's handle: `select` and `project` read the state. */
class LiveHandle<S extends Tagged, E extends Tagged> extends LiveBase<S, E> {
  select<A>(f: (state: S) => A, equals?: (a: A, b: A) => boolean): Accessor<A> {
    return this._select(f, equals)
  }
  project<A = S>(
    f: (state: S) => A = (s) => s as unknown as A,
    options: { readonly key?: KeyOf } = {},
  ): Accessor<Projected<A>> {
    return this._project(f, options.key ?? defaultKey)
  }
  until(test: (state: S) => boolean): Effect.Effect<S> {
    return this._until(test, identity)
  }
}

const identity = <A>(a: A): A => a

type Valued = Tagged & {
  readonly value: unknown
  readonly result?: unknown
  readonly error?: unknown
}

const lazy = <A>(self: object, name: string, value: A): A => {
  Object.defineProperty(self, name, { value })
  return value
}

const valueOf = (state: Valued) => state.value

/** A value machine's handle: `select` and `project` read the value. */
class LiveValueHandle extends LiveBase<Valued, Tagged> {
  select<A>(
    f: (value: unknown) => A,
    equals?: (a: A, b: A) => boolean,
  ): Accessor<A> {
    return this._select((state) => f(state.value), equals)
  }
  project<A>(
    f: (value: unknown) => A = (value) => value as A,
    options: { readonly key?: KeyOf } = {},
  ): Accessor<Projected<A>> {
    return this._project((state) => f(state.value), options.key ?? defaultKey)
  }
  until(test: (value: unknown) => boolean): Effect.Effect<unknown> {
    return this._until((state) => test(state.value), valueOf)
  }
  get value(): Accessor<unknown> {
    return lazy(this, "value", this._own(valueOf))
  }
}

class LiveWorkingHandle extends LiveValueHandle {
  get running(): Accessor<boolean> {
    return lazy(
      this,
      "running",
      this._own((s) => s._tag === "Running"),
    )
  }
  get result(): Accessor<unknown> {
    return lazy(
      this,
      "result",
      this._own((s) => s.result),
    )
  }
  get error(): Accessor<unknown> {
    return lazy(
      this,
      "error",
      this._own((s) => s.error),
    )
  }
  get run(): (input?: unknown) => void {
    const send = this._send
    return lazy(this, "run", (input?: unknown) =>
      send({ _tag: "$run", input } as Tagged),
    )
  }
  get reset(): () => void {
    const send = this._send
    return lazy(this, "reset", () => send({ _tag: "$reset" }))
  }
}

/**
 * Starts an actor for `machine`, owned by the current Scope, and returns its
 * handle. The actor runs with the services it is started with, its own
 * `Elements`, the renderer's `HostEffects` (none outside a view) and
 * `options.provide`, so the machine's other services become the caller's.
 * Its state is mirrored into a signal behind the handle's readers. The event
 * log records it (start, each transition, stop) under the machine's name, the
 * replay can show its past states, and with `WebMcp.layer` its events are
 * tools. Closing the Scope stops it and waits until the current state's
 * work has been interrupted. A send is processed before it returns.
 *
 * In a component body, `useMachine` is the same thing with the component's
 * Scope. Outside one, a service runs its machine with it:
 *
 * ```ts
 * const session = yield* Actor.make(sessionMachine)
 * const user = session.select((state) => state._tag === "SignedIn" ? state.user : undefined)
 * ```
 */
export const make: <M extends AnyMachine, P = never>(
  machine: M,
  options?: UseMachineOptions<InputOf<M>, P, EventOf<M>["_tag"]>,
) => Effect.Effect<
  HandleOf<M>,
  never,
  Exclude<ServicesOf<M>, Elements | HostEffects | P> | Scope.Scope
> = Effect.fnUntraced(function* (
  machine: AnyMachine,
  options: UseMachineOptions<unknown, unknown> = {},
) {
  // The renderer's platform work; none without one (a service, or a test that runs the machine alone).
  const host = Option.getOrElse(
    yield* Effect.serviceOption(HostEffects),
    () => inertEffects,
  )
  const name = machine.name
  const base = reserveElements(name, options.id)
  let elements: Elements["Service"] | undefined
  const elementsOf = () => (elements ??= makeElements(name, base))
  // What watches the app (the event log, the replay, WebMCP, a scene); by default nothing, at no cost.
  const instrumentation = yield* Instrumentation
  const hooks =
    instrumentation.actor === undefined
      ? undefined
      : yield* instrumentation.actor({ machine, name, tools: options.tools })
  // While paused (time travel), the handle shows the past: the actor's changes wait, sends are ignored.
  const paused = instrumentation.paused
  const owner = yield* Effect.context<never>()
  const actor = yield* start<Tagged, Tagged>(machine, {
    id: hooks?.id ?? name,
    input: options.input,
    hydrate: hooks?.from,
    services: () =>
      Context.merge(
        Context.add(
          Context.add(owner, Elements, elementsOf()),
          HostEffects,
          host,
        ),
        (options.provide ?? Context.empty()) as Context.Context<never>,
      ),
    inspect: hooks?.inspect,
    blocked: paused,
  })
  const state = new SignalNode<Tagged>(actor.getSnapshot())
  const send = (event: Tagged) => actor.send(event)
  const value = valueInfo(machine)
  const handle =
    value === undefined
      ? new LiveHandle<Tagged, Tagged>(state, send, machine, elementsOf)
      : new (value.working ? LiveWorkingHandle : LiveValueHandle)(
          state as unknown as SignalNode<Valued>,
          send,
          machine,
          elementsOf,
        )
  // A stopped actor tells nothing, so this subscription ends with it.
  actor.subscribe(
    paused === undefined
      ? (next) => handle._show(next as Valued)
      : (next) => {
          if (!paused()) handle._show(next as Valued)
        },
  )
  if (hooks?.started !== undefined)
    yield* hooks.started({
      actor,
      show: (next) => handle._show(next as Valued),
    })
  return handle
}) as never

/**
 * `Actor.make` in a component body, the analogue of zag's `useMachine`: the
 * actor belongs to the component's Scope (removing the component stops it),
 * runs with the component's services and the renderer's `HostEffects`, and
 * accessors the handle makes on first read belong to the component.
 */
export const useMachine = make
