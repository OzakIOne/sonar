/* eslint-disable typescript/no-explicit-any -- the indexes hold every transition of a machine; the builder
   methods type each one exactly */
import { type Duration, Effect, type Scope } from "effect"
import type { Tagged } from "./machine.ts"
import type { Variants } from "./schema.ts"

/**
 * A statechart: Schema states and events, the transitions between states,
 * and the work states own. `Machine.make` starts one; each builder method
 * adds to it and returns it. The definition is data: sigil's actor
 * (actor.ts) runs it, `simulate` runs its transitions alone.
 *
 * ```ts
 * const machine = Machine.make({ state: DialogState, event: DialogEvent, initial: DialogState.Closed })
 *   .on(DialogState.Closed, DialogEvent.Open, () => DialogState.Open)
 *   .on(DialogState.Open, DialogEvent.Close, () => DialogState.Closed)
 *   .spawn(DialogState.Open, () => trapFocus)
 * ```
 */

/** A state or an event named by its variant: the value (no fields) or the constructor. */
export interface Ref<Tag extends string = string> {
  readonly _tag: Tag
}

/** One state, or several. */
export type Refs<Tag extends string> = Ref<Tag> | ReadonlyArray<Ref<Tag>>

/** The variants of `U` that `refs` names. */
export type Named<U extends Tagged, R> =
  R extends ReadonlyArray<infer One>
    ? Extract<U, { readonly _tag: One extends Ref<infer T> ? T : never }>
    : Extract<U, { readonly _tag: R extends Ref<infer T> ? T : never }>

/** What a transition reads. */
export interface TransitionContext<S, E> {
  readonly state: S
  readonly event: E
}

/** A transition's handler: the next state, or an Effect of it that cannot fail. */
export type Handler<S, E, Next, R> = (
  context: TransitionContext<S, E>,
) => Next | Effect.Effect<Next, never, R>

/** A guard: whether the transition is taken, or an Effect of that. */
export type Guard<S, E, R> = (
  context: TransitionContext<S, E>,
) => boolean | Effect.Effect<boolean, never, R>

/**
 * The running machine, for its own work: `send` queues an event behind the
 * one being processed (an Effect, for state work), `client` is the same
 * actor for callbacks outside Effect.
 */
export interface Self<S, E> {
  readonly send: (event: E) => Effect.Effect<void>
  readonly client: {
    readonly send: (event: E) => void
    readonly getSnapshot: () => S
    /** Calls `listener` with each state written after this call; returns the unsubscribe. */
    readonly subscribe: (listener: (state: S) => void) => () => void
  }
}

/** What state work and background work read. */
export interface WorkContext<S, Whole, E> {
  /** The state entered (for background work: the state when the actor started). */
  readonly state: S
  readonly self: Self<Whole, E>
}

/** What one item's work reads: the item, the state when it joined the list, and the machine. */
export interface ItemContext<S, Whole, E, Item> extends WorkContext<
  S,
  Whole,
  E
> {
  readonly item: Item
}

/**
 * Work for each item of a list the state holds (`.each`): `items` picks the
 * list from the state, `key` tells its items apart. An item that joins the
 * list starts its `run`; one that leaves it is interrupted; one that stays
 * keeps running (or stays done). What `run` returns is an event (nothing:
 * none), `onFailure` of what it fails with.
 */
export interface EachOptions<S, Whole, E, Item, Err, R> {
  /** The items that get work, in the order they start. */
  readonly items: (state: S) => ReadonlyArray<Item>
  /** What tells items apart: an item whose key stays in the list keeps its work. */
  readonly key: (item: Item) => string | number
  readonly run: (
    context: ItemContext<S, Whole, E, Item>,
  ) => Effect.Effect<E | void, Err, R>
  /** Names its work in inspection (the scene's report of running work). */
  readonly name?: string
  readonly onFailure?: (
    error: Err,
    context: ItemContext<S, Whole, E, Item>,
  ) => E
}

/**
 * A task's handlers, from what it returned or failed with to the event it
 * sends. `onSuccess` is required unless the task returns an event,
 * `onFailure` unless it cannot fail (the overloads of `task` pick by plain
 * assignability, so the run's types are inferred before the handlers').
 */
export interface TaskOptions<S, Whole, E, A, Err> {
  /** Names the task in inspection (the scene's report of running work). */
  readonly name?: string
  readonly onSuccess?: (value: A, context: WorkContext<S, Whole, E>) => E
  readonly onFailure?: (error: Err, context: WorkContext<S, Whole, E>) => E
}

type With<O, K extends keyof O> = O & Required<Pick<O, K>>

/** A run that returns an event: checked against the events directly, so an `any` handler cannot skip it. */
type EventRun<A, Err, R, E> = Effect.Effect<A, Err, R> &
  Effect.Effect<E, Err, R>

/** @internal A transition as the actor runs it. */
export interface Transition {
  readonly handler: (context: TransitionContext<any, any>) => unknown
  readonly guard:
    ((context: TransitionContext<any, any>) => unknown) | undefined
  readonly reenter: boolean
}

/**
 * @internal Work a state owns, or the machine for the actor's life: `run`
 * forked in the state's Scope; a task's result becomes `onSuccess` /
 * `onFailure`'s event, dropped once its state entry ended.
 */
export interface Work {
  /** Typed by the builder; the actor runs it with the services the machine needs. */
  readonly run: (
    context: WorkContext<any, any, any>,
  ) => Effect.Effect<unknown, unknown, never>
  readonly task:
    | {
        readonly name: string | undefined
        /** A `.timeout`: a timer, not work a scene waits for. */
        readonly timer: boolean
        readonly onSuccess:
          | ((value: any, context: WorkContext<any, any, any>) => Tagged)
          | undefined
        readonly onFailure:
          | ((error: any, context: WorkContext<any, any, any>) => Tagged)
          | undefined
      }
    | undefined
  /** `.each`: the state's list, and what tells its items apart; `run` runs once per item. */
  readonly each?: {
    readonly items: (state: any) => ReadonlyArray<unknown>
    readonly key: (item: any) => string | number
  }
}

const none: ReadonlyArray<never> = []

/** A work's run, as the actor holds it: the builder typed its context and services. */
const erase = (run: unknown): Work["run"] => run as Work["run"]

const refs = <T>(one: T | ReadonlyArray<T>): ReadonlyArray<T> =>
  Array.isArray(one) ? one : [one as T]

/** A machine with states `S`, events `E`, services `R` and the input `I` its initial state is made from. */
export class Machine<S extends Tagged, E extends Tagged, R = never, I = void> {
  declare readonly "~types": {
    readonly services: (_: never) => R
    readonly input: (_: I) => void
  }
  /** Names its actors: in element ids, the event log, the replay and WebMCP tool names. */
  readonly name: string
  readonly stateSchema: Variants<any> & { readonly Type: S }
  readonly eventSchema: Variants<any> & { readonly Type: E }
  /** @internal */ readonly _initial: S | ((input: I) => S)
  /** @internal By state tag, then event tag. */
  readonly _transitions = new Map<string, Map<string, Array<Transition>>>()
  /** @internal `onAny`, by event tag: tried after the state's own. */
  readonly _any = new Map<string, Array<Transition>>()
  /** @internal Eventless transitions, by state tag. */
  readonly _immediate = new Map<string, Array<Transition>>()
  /** @internal State work, by state tag. */
  readonly _work = new Map<string, Array<Work>>()
  /** @internal Work for the actor's life. */
  readonly _background: Array<Work> = []
  /** @internal Events postponed, by state tag. */
  readonly _postponed = new Map<string, Set<string>>()
  /** @internal */ readonly _final = new Set<string>()
  /** @internal The states with `.each` work: a transition that stays in one updates its items. */
  _each: Set<string> | undefined = undefined

  constructor(
    name: string,
    stateSchema: Variants<any> & { readonly Type: S },
    eventSchema: Variants<any> & { readonly Type: E },
    initial: S | ((input: I) => S),
  ) {
    this.name = name
    this.stateSchema = stateSchema
    this.eventSchema = eventSchema
    this._initial = initial
  }

  /** The state an actor starts in, before its immediate transitions. */
  initialOf(input: I): S {
    const initial = this._initial
    return typeof initial === "function"
      ? (initial as (input: I) => S)(input)
      : initial
  }

  /** @internal The transitions to try for `event` in `state`: the state's own, then `onAny`'s. */
  transitionsOf(state: string, event: string): ReadonlyArray<Transition> {
    const own = this._transitions.get(state)?.get(event)
    const any = this._any.get(event)
    if (own === undefined) return any ?? none
    return any === undefined ? own : [...own, ...any]
  }

  /** @internal */
  immediateOf(state: string): ReadonlyArray<Transition> {
    return this._immediate.get(state) ?? none
  }

  /** @internal */
  workOf(state: string): ReadonlyArray<Work> {
    return this._work.get(state) ?? none
  }

  /** @internal */
  postpones(state: string, event: string): boolean {
    return this._postponed.get(state)?.has(event) === true
  }

  /** @internal */
  isFinal(state: string): boolean {
    return this._final.has(state)
  }

  private add(
    states: Refs<string>,
    event: Ref,
    handler: Transition["handler"],
    reenter: boolean,
    guard?: Transition["guard"],
  ): this {
    for (const state of refs(states)) {
      let events = this._transitions.get(state._tag)
      if (events === undefined)
        this._transitions.set(state._tag, (events = new Map()))
      let list = events.get(event._tag)
      if (list === undefined) events.set(event._tag, (list = []))
      list.push({ handler, guard, reenter })
    }
    return this
  }

  /** In `states`, `event` goes to the state `handler` returns. The first transition whose guard passes is taken. */
  on<const N extends Refs<S["_tag"]>, V extends Ref<E["_tag"]>, R1 = never>(
    states: N,
    event: V,
    handler: Handler<Named<S, N>, Named<E, V>, S, R1>,
  ): Machine<S, E, R | R1, I> {
    return this.add(states, event, handler, false)
  }

  /** Like `on`, taken only when `guard` passes. */
  when<
    const N extends Refs<S["_tag"]>,
    V extends Ref<E["_tag"]>,
    RG = never,
    R1 = never,
  >(
    states: N,
    event: V,
    guard: Guard<Named<S, N>, Named<E, V>, RG>,
    handler: Handler<Named<S, N>, Named<E, V>, S, R1>,
  ): Machine<S, E, R | RG | R1, I> {
    return this.add(states, event, handler, false, guard)
  }

  /** Like `on`, and the state is entered again even with the same tag: its work restarts. */
  reenter<
    const N extends Refs<S["_tag"]>,
    V extends Ref<E["_tag"]>,
    R1 = never,
  >(
    states: N,
    event: V,
    handler: Handler<Named<S, N>, Named<E, V>, S, R1>,
  ): Machine<S, E, R | R1, I> {
    return this.add(states, event, handler, true)
  }

  /** Like `reenter`, taken only when `guard` passes. */
  reenterWhen<
    const N extends Refs<S["_tag"]>,
    V extends Ref<E["_tag"]>,
    RG = never,
    R1 = never,
  >(
    states: N,
    event: V,
    guard: Guard<Named<S, N>, Named<E, V>, RG>,
    handler: Handler<Named<S, N>, Named<E, V>, S, R1>,
  ): Machine<S, E, R | RG | R1, I> {
    return this.add(states, event, handler, true, guard)
  }

  /** `event` in any state that has no transition of its own for it. */
  onAny<V extends Ref<E["_tag"]>, R1 = never>(
    event: V,
    handler: Handler<S, Named<E, V>, S, R1>,
  ): Machine<S, E, R | R1, I> {
    let list = this._any.get(event._tag)
    if (list === undefined) this._any.set(event._tag, (list = []))
    list.push({ handler, guard: undefined, reenter: false })
    return this
  }

  /** On entering one of `states`, goes on to the state `handler` returns at once; views see only where it stops. */
  immediate<const N extends Refs<S["_tag"]>, R1 = never>(
    states: N,
    handler: Handler<Named<S, N>, E, S, R1>,
  ): Machine<S, E, R | R1, I> {
    for (const state of refs(states)) {
      let list = this._immediate.get(state._tag)
      if (list === undefined) this._immediate.set(state._tag, (list = []))
      list.push({ handler, guard: undefined, reenter: false })
    }
    return this
  }

  private own(states: Refs<string>, work: Work): this {
    for (const state of refs(states)) {
      let list = this._work.get(state._tag)
      if (list === undefined) this._work.set(state._tag, (list = []))
      list.push(work)
    }
    return this
  }

  /** Work forked when one of `states` is entered, in a Scope closed (interrupting it) when it is left. */
  spawn<const N extends Refs<S["_tag"]>, R1 = never>(
    states: N,
    run: (
      context: WorkContext<Named<S, N>, S, E>,
    ) => Effect.Effect<unknown, never, R1>,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I> {
    return this.own(states, { run: erase(run), task: undefined })
  }

  /**
   * Work that runs when one of `states` is entered and sends its result as
   * an event: what it returns, or `onSuccess` of it (a run that returns
   * nothing and has no `onSuccess` sends nothing); `onFailure` of what it
   * fails with. Leaving the state interrupts it, and an event it sends after
   * is dropped.
   */
  task<const N extends Refs<S["_tag"]>, A, Err, R1 = never>(
    states: N,
    run: (context: WorkContext<Named<S, N>, S, E>) => Effect.Effect<A, Err, R1>,
    options: With<
      TaskOptions<Named<S, N>, S, E, A, Err>,
      "onSuccess" | "onFailure"
    >,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I>
  /** The run cannot fail: `onSuccess` is required. */
  task<const N extends Refs<S["_tag"]>, A, R1 = never>(
    states: N,
    run: (
      context: WorkContext<Named<S, N>, S, E>,
    ) => Effect.Effect<A, never, R1>,
    options: With<TaskOptions<Named<S, N>, S, E, A, never>, "onSuccess">,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I>
  /** The run returns an event and can fail: `onFailure` is required. */
  task<const N extends Refs<S["_tag"]>, A, Err, R1 = never>(
    states: N,
    run: (context: WorkContext<Named<S, N>, S, E>) => EventRun<A, Err, R1, E>,
    options: With<TaskOptions<Named<S, N>, S, E, A, Err>, "onFailure">,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I>
  /** The run returns an event and cannot fail: no handler is required. */
  task<const N extends Refs<S["_tag"]>, A, R1 = never>(
    states: N,
    run: (context: WorkContext<Named<S, N>, S, E>) => EventRun<A, never, R1, E>,
    options?: TaskOptions<Named<S, N>, S, E, A, never>,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I>
  /** The run returns nothing and can fail: `onFailure` is required; its success sends no event. */
  task<const N extends Refs<S["_tag"]>, Err, R1 = never>(
    states: N,
    run: (
      context: WorkContext<Named<S, N>, S, E>,
    ) => Effect.Effect<void, Err, R1>,
    options: With<TaskOptions<Named<S, N>, S, E, void, Err>, "onFailure">,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I>
  /** The run returns nothing and cannot fail: no handler is required, and its success sends no event. */
  task<const N extends Refs<S["_tag"]>, R1 = never>(
    states: N,
    run: (
      context: WorkContext<Named<S, N>, S, E>,
    ) => Effect.Effect<void, never, R1>,
    options?: TaskOptions<Named<S, N>, S, E, void, never>,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I>
  task(states: Refs<string>, run: any, options: any = {}): any {
    return this.own(states, {
      run: erase(run),
      task: {
        name: options.name,
        timer: false,
        onSuccess: options.onSuccess,
        onFailure: options.onFailure,
      },
    })
  }

  /**
   * Work for each item of a list the state holds, kept in step with it like
   * a keyed `For`: after every transition, an item that joined `items(state)`
   * starts its `run`, one that left is interrupted, and one that stays (same
   * `key`) keeps running; a run that ended does not start again while its
   * item stays. So the state says what runs: "cancel one" is a transition
   * that takes the item out (or marks it so `items` skips it), "cancel all"
   * one that takes them all out, and a queue is `items` returning its first
   * item. Leaving the state interrupts them all. What a run returns is an
   * event (nothing: none), `onFailure` of what it fails with; both are
   * dropped once the item has left.
   */
  each<const N extends Refs<S["_tag"]>, Item, Err, R1 = never>(
    states: N,
    options: With<EachOptions<Named<S, N>, S, E, Item, Err, R1>, "onFailure">,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I>
  /** The run cannot fail: no `onFailure`. */
  each<const N extends Refs<S["_tag"]>, Item, R1 = never>(
    states: N,
    options: EachOptions<Named<S, N>, S, E, Item, never, R1>,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I>
  each(states: Refs<string>, options: any): any {
    for (const state of refs(states)) (this._each ??= new Set()).add(state._tag)
    return this.own(states, {
      run: erase(options.run),
      task: {
        name: options.name,
        timer: false,
        onSuccess: undefined,
        onFailure: options.onFailure,
      },
      each: { items: options.items, key: options.key },
    })
  }

  /** Sends `event` after `duration` in `state`; leaving it cancels, `reenter` restarts the timer. */
  timeout<const N extends Ref<S["_tag"]>>(
    state: N,
    options: {
      readonly duration:
        Duration.Input | ((state: Named<S, N>) => Duration.Input)
      readonly event: E | ((state: Named<S, N>) => E)
    },
  ): Machine<S, E, R, I> {
    const { duration, event } = options
    return this.own(state, {
      run: ({ state: entered }) =>
        Effect.sleep(
          typeof duration === "function"
            ? (duration as (state: unknown) => Duration.Input)(entered)
            : duration,
        ),
      task: {
        name: `$timeout:${state._tag}`,
        timer: true,
        onSuccess: (_, { state: entered }) =>
          typeof event === "function"
            ? (event as (state: unknown) => E)(entered)
            : event,
        onFailure: undefined,
      },
    })
  }

  /** Work for the actor's whole life, started with it and interrupted when it stops. */
  background<R1 = never>(
    run: (context: WorkContext<S, S, E>) => Effect.Effect<unknown, never, R1>,
  ): Machine<S, E, R | Exclude<R1, Scope.Scope>, I> {
    this._background.push({ run: erase(run), task: undefined })
    return this
  }

  /** `events` that arrive in `state` wait until the state changes, then are processed in order. */
  postpone(
    state: Ref<S["_tag"]>,
    events: Ref<E["_tag"]> | ReadonlyArray<Ref<E["_tag"]>>,
  ): Machine<S, E, R, I> {
    let set = this._postponed.get(state._tag)
    if (set === undefined) this._postponed.set(state._tag, (set = new Set()))
    for (const event of refs(events)) set.add(event._tag)
    return this
  }

  /** Entering `state` stops the actor. */
  final(state: Ref<S["_tag"]>): Machine<S, E, R, I> {
    this._final.add(state._tag)
    return this
  }
}

/** Any machine. */
export type AnyMachine = Machine<any, any, any, any>

/** The services a machine's transitions and work need. */
export type ServicesOf<M> =
  M extends Machine<any, any, infer R, any> ? R : never

/** The input a machine's initial state is made from. */
export type InputOf<M> = M extends Machine<any, any, any, infer I> ? I : never

/** A machine's states. */
export type StateOf<M> = M extends Machine<infer S, any, any, any> ? S : never

/** A machine's events. */
export type EventOf<M> = M extends Machine<any, infer E, any, any> ? E : never

/**
 * A machine from its states, its events and its initial state (or a
 * function of the input `Actor.make` / `useMachine` give).
 */
export function make<S extends Tagged, E extends Tagged, I = void>(options: {
  /** Names its actors: element ids, the event log, the replay, WebMCP tools. */
  readonly name: string
  readonly state: Variants<any> & { readonly Type: S }
  readonly event: Variants<any> & { readonly Type: E }
  /** The first state, or a function of the input `Actor.make` / `useMachine` give. */
  readonly initial: NoInfer<S> | ((input: I) => NoInfer<S>)
}): Machine<S, E, never, I> {
  return new Machine(
    options.name,
    options.state,
    options.event,
    options.initial as never,
  )
}
