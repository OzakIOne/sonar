/* eslint-disable typescript/no-explicit-any -- the machine is built from schemas whose variants are only
   known at run time; the exported types below are exact */
import { type Effect, Schema } from "effect"
import { make, type Machine } from "./definition.ts"
import { Event, State } from "./schema.ts"

/**
 * The short form of the machine most components need: one value, the events
 * that change it, and optionally one task that uses it. It returns an
 * ordinary machine, so `simulate`, the event log and the actor treat it like
 * a hand-written one; its handle reads the value (`value`, and `select` /
 * `project` of the value). When a component has states that carry different
 * data (a dialog, a wizard, a connection that retries), write the statechart
 * with `Machine.make`.
 */

/** The fields of each event, by name: `{ Typed: { name: Schema.String }, Clear: {} }`. */
export type ValueEvents = Record<string, Schema.Struct.Fields>

/** The decoded fields of one event (no index signature for an event without fields). */
type FieldsType<F> = F extends Schema.Struct.Fields
  ? Schema.Struct.Type<F>
  : never

/** How each declared event changes the value: `(value, fields) => next`, pure. */
export type ValueHandlers<V, Ev> = {
  readonly [K in keyof Ev]: (value: V, fields: FieldsType<Ev[K]>) => V
}

/** The declared events, as tagged values. */
export type ValueEvent<Ev> = {
  [K in keyof Ev & string]: { readonly _tag: K } & FieldsType<Ev[K]>
}[keyof Ev & string]

/** What a task's `run` receives: the current value, and what `handle.run` was given. */
export interface TaskContext<V, In> {
  readonly value: V
  readonly input: In
}

/** The one piece of work a value machine runs on its value. */
export interface ValueTask<V, In, A, E, R> {
  /** The Schema of what `handle.run(input)` takes; none by default (`handle.run()`). */
  readonly input?: Schema.Codec<In, unknown>
  /** The Schema of what `run` returns (`handle.result()`); `Unknown` by default. */
  readonly success?: Schema.Codec<A, unknown>
  /** The Schema of what `run` fails with (`handle.error()`); `Unknown` by default. */
  readonly error?: Schema.Codec<E, unknown>
  /** The work, on the current value and the input; it runs while the state is `Running`. */
  readonly run: (context: TaskContext<V, In>) => Effect.Effect<A, E, R>
}

/** The state of a value machine without `task`: it is always `Idle`. */
export interface ValueIdle<V> {
  readonly _tag: "Idle"
  readonly value: V
}

/**
 * The states of a value machine with `task`. Every state holds the value;
 * `Running` adds the input `run` was given, `Done` what the task returned,
 * `Failed` what it failed with.
 */
export type ValueState<V, In, A, E> =
  | ValueIdle<V>
  | { readonly _tag: "Running"; readonly value: V; readonly input: In }
  | { readonly _tag: "Done"; readonly value: V; readonly result: A }
  | { readonly _tag: "Failed"; readonly value: V; readonly error: E }

/** The machine's own events: the handle sends them through `run` and `reset`. */
export type TaskEvent<In, A, E> =
  | { readonly _tag: "$run"; readonly input: In }
  | { readonly _tag: "$succeeded"; readonly result: A }
  | { readonly _tag: "$failed"; readonly error: E }
  | { readonly _tag: "$reset" }

export const ValueTypeId = "~sigil/machine/Value" as const

/** A constructor per event of `E` but the machine's own `$` ones: the event itself when it has no fields. */
export type EventConstructors<E extends { readonly _tag: string }> = {
  readonly [K in E["_tag"] as K extends `$${string}` ? never : K]: keyof Omit<
    Extract<E, { readonly _tag: K }>,
    "_tag"
  > extends never
    ? Extract<E, { readonly _tag: K }>
    : (
        fields: Omit<Extract<E, { readonly _tag: K }>, "_tag">,
      ) => Extract<E, { readonly _tag: K }>
}

/** What a value machine holds besides its definition: whether it has a task (its handle then has `run`, …). */
export interface ValueInfo {
  readonly working: boolean
}

/** A value machine: a machine whose handle reads its value `V`, and runs its task `Work` (`never` without one). */
export interface ValueMachine<
  S extends { readonly _tag: string },
  Ev extends { readonly _tag: string },
  I,
  R,
  V,
  Work,
> extends Machine<S, Ev, R, I> {
  readonly [ValueTypeId]: ValueInfo
  /** A constructor per declared event, for tests and `simulate`: `counter.Event.Increment`, `form.Event.Typed({ name })`. */
  readonly Event: EventConstructors<Ev>
  /** Type-only, never set: the value and the task's types, for the handle. */
  readonly "~value": {
    readonly value: (_: never) => V
    readonly work: (_: never) => Work
  }
}

/**
 * The options every value machine has. `on` is required when `events`
 * declares any, and names exactly those events.
 */
export type ValueOptions<V, Ev, I> = {
  /** Names its actors: element ids, the event log, the replay, WebMCP tools. */
  readonly name: string
  /** The value's Schema: it makes the state dehydratable for server rendering. */
  readonly schema: Schema.Codec<V, unknown>
  /** The value before any event, or a function of the `useMachine` input. */
  readonly initial: V | ((input: I) => V)
  /** The events that change the value, each with its fields' Schemas. */
  readonly events?: Ev
} & ([keyof Ev] extends [never]
  ? { readonly on?: Record<string, never> }
  : {
      /** How each event changes the value (pure). */
      readonly on: ValueHandlers<V, NoInfer<Ev>>
    })

/**
 * A value and the events that change it: a flag, a counter, the text of a
 * field.
 *
 * ```ts
 * const open = valueMachine({
 *   name: "open",
 *   schema: Schema.Boolean,
 *   initial: false,
 *   events: { Toggle: {} },
 *   on: { Toggle: (open) => !open },
 * })
 * const flag = yield* useMachine(open)
 * flag.send.Toggle(); flag.value()
 * ```
 *
 * With `task`, it also runs one piece of work on the value, such as signing
 * in with the name typed: `handle.run(input)` goes from `Idle` to `Running`,
 * `task.run({ value, input })` runs, then `Done` or `Failed`. While
 * `Running`, events and `run` are ignored: the field is locked and a double
 * click signs in once. After `Done` or `Failed`, an event goes back to
 * `Idle`, and so does `handle.reset()`. Removing the component interrupts
 * the task. A machine that is only its task has no `schema` or `initial`
 * (its value is `void`).
 *
 * ```ts
 * const login = valueMachine({
 *   name: "login",
 *   schema: Schema.String,
 *   initial: "",
 *   events: { Typed: { name: Schema.String } },
 *   on: { Typed: (_, { name }) => name },
 *   task: {
 *     input: Schema.Struct({ redirectUri: Schema.String }),
 *     run: ({ value, input }) => signIn(value, input.redirectUri),
 *   },
 * })
 * form.send.Typed({ name }); form.run({ redirectUri }); form.running()
 * ```
 */
export function valueMachine<
  V,
  A,
  E,
  R,
  In = void,
  Ev extends ValueEvents = {},
  I = void,
>(
  options: ValueOptions<V, Ev, I> & {
    readonly task: ValueTask<V, In, A, E, R>
  },
): ValueMachine<
  ValueState<V, In, A, E>,
  ValueEvent<Ev> | TaskEvent<In, A, E>,
  I,
  R,
  V,
  { readonly input: In; readonly result: A; readonly error: E }
>
export function valueMachine<A, E, R, In = void>(options: {
  /** Names its actors: element ids, the event log, the replay, WebMCP tools. */
  readonly name: string
  readonly task: ValueTask<void, In, A, E, R>
}): ValueMachine<
  ValueState<void, In, A, E>,
  TaskEvent<In, A, E>,
  void,
  R,
  void,
  { readonly input: In; readonly result: A; readonly error: E }
>
export function valueMachine<V, Ev extends ValueEvents = {}, I = void>(
  options: ValueOptions<V, Ev, I>,
): ValueMachine<ValueIdle<V>, ValueEvent<Ev>, I, never, V, never>
export function valueMachine(options: {
  readonly name: string
  readonly schema?: Schema.Top
  readonly initial?: unknown
  readonly events?: ValueEvents
  readonly on?: Record<string, (value: unknown, fields: any) => unknown>
  readonly task?: ValueTask<any, any, any, any, any>
}): unknown {
  const value = options.schema ?? Schema.Void
  const declared = options.events ?? {}
  const on = options.on ?? {}
  for (const name of Object.keys(declared))
    if (typeof on[name] !== "function")
      throw new TypeError(
        `valueMachine: the event "${name}" has no handler in \`on\``,
      )
  const task = options.task
  const input = task?.input ?? Schema.Void
  const result = task?.success ?? Schema.Unknown
  const error = task?.error ?? Schema.Unknown
  const S = State(
    task === undefined
      ? { Idle: { value } }
      : {
          Idle: { value },
          Running: { value, input },
          Done: { value, result },
          Failed: { value, error },
        },
  ) as any
  const Ev = Event(
    task === undefined
      ? declared
      : {
          ...declared,
          $run: { input },
          $succeeded: { result },
          $failed: { error },
          $reset: {},
        },
  ) as any
  const initial = options.initial
  const machine: any = make({
    name: options.name,
    state: S,
    event: Ev,
    initial:
      typeof initial === "function"
        ? (from: unknown) =>
            S.Idle({ value: (initial as (i: unknown) => unknown)(from) })
        : S.Idle({ value: initial }),
  } as any)
  // An event is taken in every state but Running; after Done or Failed it goes back to Idle.
  const editable = task === undefined ? [S.Idle] : [S.Idle, S.Done, S.Failed]
  for (const name of Object.keys(declared))
    machine.on(editable, Ev[name], ({ state, event }: any) =>
      S.Idle({ value: on[name]!(state.value, event) }),
    )
  if (task !== undefined)
    machine
      .on([S.Idle, S.Done, S.Failed], Ev.$run, ({ state, event }: any) =>
        S.Running({ value: state.value, input: event.input }),
      )
      .task(
        S.Running,
        ({ state }: any) =>
          task.run({ value: state.value, input: state.input }),
        {
          onSuccess: (done: unknown) => Ev.$succeeded({ result: done }),
          onFailure: (failed: unknown) => Ev.$failed({ error: failed }),
        },
      )
      .on(S.Running, Ev.$succeeded, ({ state, event }: any) =>
        S.Done({ value: state.value, result: event.result }),
      )
      .on(S.Running, Ev.$failed, ({ state, event }: any) =>
        S.Failed({ value: state.value, error: event.error }),
      )
      .on([S.Done, S.Failed], Ev.$reset, ({ state }: any) =>
        S.Idle({ value: state.value }),
      )
  const info: ValueInfo = { working: task !== undefined }
  machine[ValueTypeId] = info
  machine.Event = Ev
  return machine
}

/** Whether a machine was made by `valueMachine`, and whether it has a task. */
export const valueInfo = (machine: object): ValueInfo | undefined =>
  ValueTypeId in machine
    ? (machine as { readonly [ValueTypeId]: ValueInfo })[ValueTypeId]
    : undefined
