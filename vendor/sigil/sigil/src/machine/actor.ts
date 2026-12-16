/* eslint-disable typescript/no-explicit-any -- a machine's handlers, guards and state work are typed by its
   builder; the actor runs them through the untyped indexes */
import {
  Cause,
  Clock,
  Context,
  Effect,
  ErrorReporter,
  Exit,
  Fiber,
  Scope,
} from "effect"
import type {
  AnyMachine,
  Self,
  Transition,
  Work,
  WorkContext,
} from "./definition.ts"
import type { Tagged } from "./machine.ts"

/**
 * sigil's actor: it runs a machine. A send is processed before it returns,
 * as a plain function call: the transition's guards and handler run, the
 * state is written, the Scope of the state it leaves is closed (its
 * synchronous finalizers run at once), the work of the state it enters
 * (`.spawn`, `.task`, `.timeout`) is forked into a new Scope, and
 * subscribers are told. Events sent while one is processed (by a
 * subscriber, or by state work that sends at once) wait in order. A guard or
 * handler that returns an Effect runs in the actor's services; one that
 * suspends holds the events behind it until it ends.
 *
 * Immediate transitions, `reenter`, postponed events, final states,
 * background work for the actor's life, a task's event dropped once its
 * state entry ended, and the inspection events (`@machine.spawn`, `.event`,
 * `.transition`, `.task`, `.error`, `.stop`) the event log and scenes read.
 * A transition or state work that dies stops the actor and is reported to
 * the `ErrorReporter`s; so is a subscriber or an inspector that throws, which
 * does not stop it.
 *
 * It allocates no fiber, queue or Scope while the machine only transitions,
 * and its methods live on a prototype, which is what makes thousands of live
 * machines cheap (bench/machines.ts).
 */

/** What an actor reports to an inspector, in order. */
export type Inspection =
  | {
      readonly type: "@machine.spawn"
      readonly actorId: string
      readonly initialState: Tagged
      readonly timestamp: number
    }
  | {
      readonly type: "@machine.event"
      readonly actorId: string
      readonly state: Tagged
      readonly event: Tagged
      readonly timestamp: number
    }
  | {
      readonly type: "@machine.transition"
      readonly actorId: string
      readonly fromState: Tagged
      readonly toState: Tagged
      readonly event: Tagged
      readonly timestamp: number
    }
  | {
      /** A task (`.task`, or one item's `.each` work) started or ended; a `.timeout` is a timer and reports none. */
      readonly type: "@machine.task"
      readonly actorId: string
      readonly state: Tagged
      readonly taskName: string | undefined
      /** For an item's `.each` work: the item's key. */
      readonly key?: string | number
      readonly phase: "start" | "success" | "failure" | "interrupt" | "defect"
      readonly timestamp: number
    }
  | {
      readonly type: "@machine.error"
      readonly actorId: string
      readonly phase: "transition" | "spawn" | "task" | "background"
      readonly state: Tagged
      readonly event: Tagged
      readonly error: string
      readonly timestamp: number
    }
  | {
      readonly type: "@machine.stop"
      readonly actorId: string
      readonly finalState: Tagged
      readonly timestamp: number
    }

/** A running machine, as handles, the replay and WebMCP read it. */
export interface Running<S extends Tagged, E extends Tagged> {
  readonly getSnapshot: () => S
  /** Processes `event` before it returns; dropped while `blocked()` and once the actor stopped. */
  readonly send: (event: E) => void
  /** Calls `listener` with each state written after this call, in order. */
  readonly subscribe: (listener: (state: S) => void) => () => void
  /** Stops the actor: interrupts its state's work and its background work, and waits for both. */
  readonly stop: Effect.Effect<void>
}

export interface ActorOptions {
  readonly id: string
  readonly input: unknown
  /** The state to start from instead of the machine's initial one. */
  readonly hydrate?: Tagged | undefined
  /** The services state work, Effect guards and handlers and inspectors run with, made when first needed. */
  readonly services: () => Context.Context<never>
  /** Called with each inspection, in order (the event log's recorder, a scene's work tracker). */
  readonly inspect?:
    ((event: Inspection) => void | Effect.Effect<void>) | undefined
  /** While true, `send` drops events (time travel); the machine's own work still sends. */
  readonly blocked?: (() => boolean) | undefined
}

/**
 * `.each` work of a state entry: by entry Scope, each work's running items by
 * key, each in its own Scope (a child of the entry's). Kept outside the
 * actor, so an actor without `.each` holds nothing for it.
 */
const entries = new WeakMap<
  Scope.Scope,
  Map<Work, Map<string | number, Scope.Closeable>>
>()
/** An item's Scope, while its item is in the list: the entry Scope it belongs to. */
const itemEntry = new WeakMap<Scope.Scope, Scope.Scope>()

const initEvent: Tagged = { _tag: "$init" }
const enterEvent: Tagged = { _tag: "$enter" }

/** An event a task sent: dropped when the state entry that ran the task has ended. */
class Owned {
  readonly owner: Scope.Scope
  readonly event: Tagged
  constructor(owner: Scope.Scope, event: Tagged) {
    this.owner = owner
    this.event = event
  }
}

interface Step {
  readonly previousState: Tagged
  readonly newState: Tagged
  readonly event: Tagged
}

/** What one event did: the steps it took, and whether the state's lifecycle runs (a new tag, or a `reenter`). */
export interface Processed {
  readonly steps: ReadonlyArray<Step>
  readonly lifecycle: boolean
}

const unchanged: Processed = { steps: [], lifecycle: false }

/**
 * One event's transition from `from` (the first of `candidates` whose guard
 * passes), then the immediate transitions of each state it reaches. A guard
 * or handler that returns an Effect is yielded: the driver gives back its
 * value (synchronous machines never yield, so the generator runs in one
 * `next()`). `simulate` drives it too.
 */
export function* transitions(
  machine: AnyMachine,
  from: Tagged,
  event: Tagged,
  candidates: ReadonlyArray<Transition>,
): Generator<Effect.Effect<unknown, unknown, never>, Processed, unknown> {
  let steps: Array<Step> | undefined
  let lifecycle = false
  let current = from
  let list = candidates
  for (let depth = 0; ; depth++) {
    if (depth > 100)
      throw new Error(
        "Immediate transition limit exceeded. Check for an eventless loop.",
      )
    let picked: Transition | undefined
    let next: unknown
    for (const candidate of list) {
      if (candidate.guard !== undefined) {
        let passed = candidate.guard({ state: current, event })
        if (Effect.isEffect(passed))
          passed = yield passed as Effect.Effect<unknown, unknown, never>
        if (passed !== true) continue
      }
      next = candidate.handler({ state: current, event })
      if (Effect.isEffect(next))
        next = yield next as Effect.Effect<unknown, unknown, never>
      picked = candidate
      break
    }
    if (picked === undefined) break
    const state = next as Tagged
    if (picked.reenter || state._tag !== current._tag) lifecycle = true
    ;(steps ??= []).push({ previousState: current, newState: state, event })
    current = state
    list = machine.immediateOf(current._tag)
    if (list.length === 0) break
  }
  return steps === undefined ? unchanged : { steps, lifecycle }
}

const noListeners: ReadonlyArray<(state: Tagged) => void> = []

class Runner implements Running<Tagged, Tagged> {
  readonly machine: AnyMachine
  readonly options: ActorOptions
  state: Tagged
  stopped = false
  started = false
  /** True while an event is processed, and while an Effect it started is suspended. */
  busy = false
  queue: Array<Tagged | Owned> | undefined = undefined
  postponed: Array<Tagged | Owned> | undefined = undefined
  /** The Scope of the current state's work; none while it has none. */
  stateScope: Scope.Closeable | undefined = undefined
  /** The Scope of background work. */
  actorScope: Scope.Closeable | undefined = undefined
  /** Replaced, never mutated, so a notification iterates the listeners it started with. */
  listeners: ReadonlyArray<(state: Tagged) => void> = noListeners
  services: Context.Context<never> | undefined = undefined
  clock: Clock.Clock | undefined = undefined
  stopping: Fiber.Fiber<void> | undefined = undefined
  ownSelf: Self<Tagged, Tagged> | undefined = undefined

  constructor(machine: AnyMachine, options: ActorOptions) {
    this.machine = machine
    this.options = options
    this.state = options.hydrate ?? machine.initialOf(options.input)
  }

  get stop(): Effect.Effect<void> {
    return Effect.suspend(() => this.shutdown())
  }

  getSnapshot(): Tagged {
    return this.state
  }

  send(event: Tagged): void {
    const blocked = this.options.blocked
    if (blocked === undefined || !blocked()) this.deliver(event)
  }

  subscribe(listener: (state: Tagged) => void): () => void {
    this.listeners = [...this.listeners, listener]
    return () => {
      const i = this.listeners.indexOf(listener)
      if (i !== -1)
        this.listeners = [
          ...this.listeners.slice(0, i),
          ...this.listeners.slice(i + 1),
        ]
    }
  }

  context(): Context.Context<never> {
    return (this.services ??= this.options.services())
  }

  /** Reports a defect that does not stop the actor (a subscriber or an inspector that threw). */
  report(cause: Cause.Cause<unknown>): void {
    const context = this.context()
    if (Context.get(context, ErrorReporter.CurrentErrorReporters).size === 0)
      return
    Effect.runForkWith(context)(
      ErrorReporter.report(cause).pipe(
        Effect.annotateLogs({ "sigil.actor": this.options.id }),
      ),
    )
  }

  emit(make: (timestamp: number) => Inspection): void {
    const inspect = this.options.inspect
    if (inspect === undefined) return
    const clock = (this.clock ??= Context.get(this.context(), Clock.Clock))
    let result: void | Effect.Effect<void>
    try {
      result = inspect(make(clock.currentTimeMillisUnsafe()))
    } catch (defect) {
      this.report(Cause.die(defect))
      return
    }
    if (result !== undefined)
      Effect.runForkWith(this.context())(
        Effect.catchCause(result, (cause) =>
          Effect.sync(() => this.report(cause)),
        ),
      )
  }

  shutdown(): Effect.Effect<void> {
    if (this.stopping === undefined) {
      this.stopped = true
      this.queue = undefined
      this.postponed = undefined
      const finalState = this.state
      this.emit((timestamp) => ({
        type: "@machine.stop",
        actorId: this.options.id,
        finalState,
        timestamp,
      }))
      const scopes = [this.stateScope, this.actorScope].filter(
        (scope) => scope !== undefined,
      )
      this.stateScope = undefined
      this.actorScope = undefined
      this.stopping = Effect.runFork(
        Effect.forEach(scopes, (scope) => Scope.close(scope, Exit.void), {
          discard: true,
        }),
      )
    }
    return Effect.asVoid(Effect.exit(Fiber.join(this.stopping)))
  }

  /** Stops the actor after a defect, reporting it. */
  fail(
    cause: Cause.Cause<unknown>,
    phase: "transition" | "spawn" | "task" | "background",
    event: Tagged,
  ): void {
    if (this.stopped) return
    const state = this.state
    this.emit((timestamp) => ({
      type: "@machine.error",
      actorId: this.options.id,
      phase,
      state,
      event,
      error: Cause.pretty(cause),
      timestamp,
    }))
    if (!Cause.hasInterruptsOnly(cause)) this.report(cause)
    Effect.runFork(this.shutdown())
  }

  /**
   * Runs `run` to its end and gives `done` what it returned; an Effect it
   * yields runs in the actor's services, at once when it does not suspend.
   * Returns false when one suspended: `done` runs when it ends, then the
   * events that waited.
   */
  drive(
    run: Generator<Effect.Effect<unknown, unknown, never>, Processed, unknown>,
    done: (processed: Processed) => void,
    failed: (cause: Cause.Cause<unknown>) => void,
    resumed?: Exit.Success<unknown, unknown>,
  ): boolean {
    let input = resumed
    for (;;) {
      let result: IteratorResult<
        Effect.Effect<unknown, unknown, never>,
        Processed
      >
      try {
        result = input === undefined ? run.next() : run.next(input.value)
      } catch (defect) {
        failed(Cause.die(defect))
        return true
      }
      if (result.done === true) {
        done(result.value)
        return true
      }
      const fiber = Effect.runForkWith(this.context())(result.value)
      const exit = fiber.pollUnsafe()
      if (exit === undefined) {
        fiber.addObserver((exit) => {
          if (Exit.isFailure(exit)) failed(exit.cause)
          else if (!this.drive(run, done, failed, exit)) return
          this.drain()
        })
        return false
      }
      if (Exit.isFailure(exit)) {
        failed(exit.cause)
        return true
      }
      input = exit
    }
  }

  get self(): Self<Tagged, Tagged> {
    return (this.ownSelf ??= {
      send: (event) => Effect.sync(() => this.deliver(event)),
      client: {
        send: (event) => this.deliver(event),
        getSnapshot: () => this.state,
        subscribe: (listener) => this.subscribe(listener),
      },
    })
  }

  /** Whether `owner` (a state entry's Scope, or an item's) still runs: its events are taken. */
  current(owner: Scope.Scope): boolean {
    const scope = this.stateScope
    return (
      scope !== undefined && (owner === scope || itemEntry.get(owner) === scope)
    )
  }

  /** Queues a task's event, unless the state entry (or the item) that ran it has ended. */
  owned(owner: Scope.Scope, event: Tagged): void {
    if (this.stopped || !this.current(owner)) return
    ;(this.queue ??= []).push(new Owned(owner, event))
    if (!this.busy) this.drain()
  }

  /** A task: `run`, then its result or failure as an event owned by its state entry. */
  task(
    work: Work,
    context: WorkContext<any, any, any>,
    scope: Scope.Scope,
    key: string | number | undefined,
  ): Effect.Effect<unknown, unknown, never> {
    const task = work.task!
    let ended = false
    const inspect = (
      phase: "start" | "success" | "failure" | "interrupt" | "defect",
    ) => {
      // An interrupt from outside is seen by both `onInterrupt` and `exit`: report the end once.
      if (ended || task.timer) return
      if (phase !== "start") ended = true
      this.emit((timestamp) => ({
        type: "@machine.task",
        actorId: this.options.id,
        state: context.state,
        taskName: task.name,
        ...(key === undefined ? undefined : { key }),
        phase,
        timestamp,
      }))
    }
    return Effect.suspend(() => {
      inspect("start")
      return work.run(context)
    }).pipe(
      Effect.onInterrupt(() => Effect.sync(() => inspect("interrupt"))),
      Effect.exit,
      Effect.flatMap((exit) => {
        if (Exit.isSuccess(exit)) {
          inspect("success")
          // A run that returns nothing, without `onSuccess`, sends nothing.
          const event =
            task.onSuccess === undefined
              ? (exit.value as Tagged | undefined)
              : task.onSuccess(exit.value, context)
          if (event !== undefined) this.owned(scope, event)
          return Effect.void
        }
        const cause = exit.cause
        if (Cause.hasInterruptsOnly(cause)) {
          inspect("interrupt")
          return Effect.void
        }
        const failure = Cause.findErrorOption(cause)
        if (
          failure._tag === "Some" &&
          !Cause.hasDies(cause) &&
          task.onFailure !== undefined
        ) {
          inspect("failure")
          this.owned(scope, task.onFailure(failure.value, context))
          return Effect.void
        }
        inspect("defect")
        return Effect.failCause(cause)
      }),
    )
  }

  /** Forks `work` (state work, one item's, or background work) in `scope`; `exited` sees how it ended. */
  fork(
    work: Work,
    context: WorkContext<any, any, any>,
    scope: Scope.Closeable,
    exited: (exit: Exit.Exit<unknown, unknown>) => void,
    key?: string | number,
  ): void {
    const fiber = Effect.runSyncWith(this.context())(
      Effect.forkIn(
        Effect.provideService(
          work.task === undefined
            ? Effect.suspend(() => work.run(context))
            : this.task(work, context, scope, key),
          Scope.Scope,
          scope,
        ),
        scope,
        { startImmediately: true },
      ),
    )
    const exit = fiber.pollUnsafe()
    if (exit !== undefined) exited(exit)
    else fiber.addObserver(exited)
  }

  /** Starts the work of the state just entered, in a new Scope. */
  enter(
    entered: Tagged,
    failStart?: (cause: Cause.Cause<unknown>) => void,
  ): void {
    const works = this.machine.workOf(entered._tag)
    if (works.length === 0) return
    const scope = (this.stateScope = Scope.makeUnsafe())
    for (const work of works) {
      if (this.stopped || this.stateScope !== scope) return
      if (work.each !== undefined) {
        this.items(work, entered, scope, failStart)
        continue
      }
      this.fork(work, { state: entered, self: this.self }, scope, (exit) =>
        this.exited(exit, work, failStart),
      )
    }
  }

  /** State work that ended: one that failed (not interrupted) stops the actor, or fails its start. */
  exited(
    exit: Exit.Exit<unknown, unknown>,
    work: Work,
    failStart?: (cause: Cause.Cause<unknown>) => void,
  ): void {
    if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return
    if (failStart !== undefined && !this.started) failStart(exit.cause)
    else
      this.fail(
        exit.cause,
        work.task === undefined ? "spawn" : "task",
        enterEvent,
      )
  }

  /**
   * Brings `work`'s items (`.each`) in step with `state`: starts the work of
   * the items that joined, each in its own Scope, and closes the Scope of the
   * ones that left (interrupting their work).
   */
  items(
    work: Work,
    state: Tagged,
    scope: Scope.Scope,
    failStart?: (cause: Cause.Cause<unknown>) => void,
  ): void {
    const { items, key } = work.each!
    let works = entries.get(scope)
    if (works === undefined) entries.set(scope, (works = new Map()))
    let running = works.get(work)
    if (running === undefined) works.set(work, (running = new Map()))
    const kept = new Set<string | number>()
    for (const item of items(state)) {
      const id = key(item)
      kept.add(id)
      // Running already (or done) while it stays; a second item with its key adds nothing.
      if (running.has(id)) continue
      const own = Scope.forkUnsafe(scope)
      running.set(id, own)
      itemEntry.set(own, scope)
      this.fork(
        work,
        { state, self: this.self, item } as WorkContext<any, any, any>,
        own,
        (exit) => this.exited(exit, work, failStart),
        id,
      )
      if (this.stopped || this.stateScope !== scope) return
    }
    for (const [id, own] of running)
      if (!kept.has(id)) {
        running.delete(id)
        itemEntry.delete(own)
        Effect.runFork(Scope.close(own, Exit.void))
      }
  }

  /** After a transition that stayed in a state with `.each` work: its items follow the new state. */
  follow(state: Tagged): void {
    const scope = this.stateScope
    if (scope === undefined) return
    for (const work of this.machine.workOf(state._tag))
      if (work.each !== undefined) {
        this.items(work, state, scope)
        if (this.stopped || this.stateScope !== scope) return
      }
  }

  notify(next: Tagged): void {
    for (const listener of this.listeners)
      try {
        listener(next)
      } catch (defect) {
        // A subscriber that throws (a view's watcher) does not stop the machine, but is reported.
        this.report(Cause.die(defect))
      }
  }

  /** Closes the left state's Scope: its synchronous finalizers run now, before the next state is entered. */
  leave(): void {
    const left = this.stateScope
    if (left === undefined) return
    this.stateScope = undefined
    // The work of the state left: Effect.runFork runs its finalizers now, up to the first that waits, so the
    // synchronous releases (a focus trap, a scroll lock) happen before the next state's work acquires them.
    Effect.runFork(Scope.close(left, Exit.void))
  }

  /** Writes what one event did. */
  commit(processed: Processed): void {
    const { steps, lifecycle } = processed
    if (steps.length === 0) return
    const next = steps[steps.length - 1]!.newState
    if (lifecycle) this.leave()
    if (this.options.inspect !== undefined)
      for (const step of steps)
        this.emit((timestamp) => ({
          type: "@machine.transition",
          actorId: this.options.id,
          fromState: step.previousState,
          toState: step.newState,
          event: step.event,
          timestamp,
        }))
    this.state = next
    if (lifecycle) this.enter(next)
    else if (this.machine._each?.has(next._tag) === true) this.follow(next)
    this.notify(next)
    if (!lifecycle) return
    if (this.machine.isFinal(next._tag)) Effect.runFork(this.shutdown())
    else if (this.postponed !== undefined && this.postponed.length > 0)
      (this.queue ??= []).unshift(...this.postponed.splice(0))
  }

  /** Processes one event; false when an Effect it started suspended. */
  advance(queued: Tagged | Owned): boolean {
    let event: Tagged
    if (queued instanceof Owned) {
      if (!this.current(queued.owner)) return true
      event = queued.event
    } else event = queued
    const from = this.state
    const machine = this.machine
    if (machine.postpones(from._tag, event._tag)) {
      ;(this.postponed ??= []).push(queued)
      return true
    }
    if (this.options.inspect !== undefined)
      this.emit((timestamp) => ({
        type: "@machine.event",
        actorId: this.options.id,
        state: from,
        event,
        timestamp,
      }))
    const candidates = machine.transitionsOf(from._tag, event._tag)
    if (candidates.length === 0) return true
    return this.drive(
      transitions(machine, from, event, candidates),
      (processed) => this.commit(processed),
      (cause) => this.fail(cause, "transition", event),
    )
  }

  drain(): void {
    this.busy = true
    const queue = this.queue
    while (queue !== undefined && queue.length > 0 && !this.stopped)
      if (!this.advance(queue.shift()!)) return
    this.busy = false
  }

  /** Processes `event`, or queues it behind the one being processed. */
  deliver(event: Tagged): void {
    if (this.stopped) return
    if (this.busy) {
      ;(this.queue ??= []).push(event)
      return
    }
    this.busy = true
    if (!this.advance(event)) return
    this.drain()
  }

  /** Runs the initial state's immediate transitions, starts background work and the initial state's work. */
  begin(): Effect.Effect<void> {
    return Effect.suspend(() => {
      const machine = this.machine
      const initialState = this.state
      this.emit((timestamp) => ({
        type: "@machine.spawn",
        actorId: this.options.id,
        initialState,
        timestamp,
      }))
      this.busy = true
      let failure: Cause.Cause<unknown> | undefined
      const settled = this.drive(
        transitions(
          machine,
          initialState,
          initEvent,
          machine.immediateOf(initialState._tag),
        ),
        ({ steps }) => {
          if (steps.length === 0) return
          for (const step of steps)
            this.emit((timestamp) => ({
              type: "@machine.transition",
              actorId: this.options.id,
              fromState: step.previousState,
              toState: step.newState,
              event: initEvent,
              timestamp,
            }))
          this.state = steps[steps.length - 1]!.newState
          this.notify(this.state)
        },
        (cause) => {
          failure = cause
        },
      )
      if (!settled)
        failure = Cause.die(
          new Error(
            "an initial transition suspended; make its guards and handlers synchronous.",
          ),
        )
      if (failure === undefined)
        for (const background of machine._background)
          this.fork(
            background,
            { state: this.state, self: this.self },
            (this.actorScope ??= Scope.makeUnsafe()),
            (exit) => {
              if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
                this.fail(exit.cause, "background", initEvent)
            },
          )
      if (failure === undefined)
        this.enter(this.state, (cause) => {
          failure = cause
        })
      if (failure !== undefined) {
        const cause = failure
        return Effect.andThen(this.shutdown(), Effect.failCause(cause))
      }
      this.started = true
      if (machine.isFinal(this.state._tag)) return this.shutdown()
      this.drain()
      return Effect.void
    }).pipe(Effect.orDie)
  }
}

/**
 * Starts an actor for `machine` and runs its initial state's work; it stops
 * when the Scope closes, after that work has been interrupted.
 */
export const start = <S extends Tagged, E extends Tagged>(
  machine: AnyMachine,
  options: ActorOptions,
): Effect.Effect<Running<S, E>, never, Scope.Scope> =>
  Effect.suspend(() => {
    const runner = new Runner(machine, options)
    return Effect.as(
      Effect.andThen(
        Effect.addFinalizer(() => runner.shutdown()),
        runner.begin(),
      ),
      runner as unknown as Running<S, E>,
    )
  })
