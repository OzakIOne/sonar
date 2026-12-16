import { Context, Effect, Layer } from "effect"
import {
  contribute,
  type Json,
  type Recorded,
  type Starting,
} from "../instrumentation/instrumentation.ts"
import type { Inspection } from "../machine/actor.ts"
import { type Accessor, SignalNode } from "../signal/core.ts"
import { codecsOf, encoded } from "./codecs.ts"

/**
 * The event log: one ordered list of what the app did (navigations, loaders,
 * reloads, invalidations, machine actors and transitions, diagnostics, port
 * messages). Code records with `note`; nothing is recorded, and almost
 * nothing runs, until `EventLog.layer` is provided. Each entry carries the trace and span ids of the Effect span it
 * was recorded in, so the loaders of a navigation share its trace id.
 */

export type { Json, Kind } from "../instrumentation/instrumentation.ts"

export interface Entry extends Recorded {
  /** Position in the log, from 1. */
  readonly seq: number
}

/** @internal The log's store: what its Layer records into, and what the replay and the remote read. */
export interface Store {
  readonly record: (entry: Recorded) => void
  readonly entries: Accessor<ReadonlyArray<Entry>>
  readonly subscribe: (listener: (entry: Entry) => void) => () => void
  /** While muted, `record` keeps nothing: what time travel causes is not part of the recording. */
  muted: boolean
  /** Actors started so far per name: an actor's id in the recording is `<name>#<n>`. */
  readonly started: Map<string, number>
}

/**
 * A store keeping the last `capacity` entries, in a ring: recording one is
 * O(1), and `entries` builds the array only when it is read after a change.
 */
export const makeStore = (capacity = 1000): Store => {
  let seq = 0
  const ring: Array<Entry> = []
  /** Where the oldest entry is, once the ring is full. */
  let oldest = 0
  /** Counts records, so readers of `entries` rerun once per change. */
  const version = new SignalNode(0)
  let shown: ReadonlyArray<Entry> | undefined = []
  const listeners = new Set<(entry: Entry) => void>()
  const store: Store = {
    muted: false,
    started: new Map(),
    record: (fields) => {
      if (store.muted) return
      const entry: Entry = { ...fields, seq: ++seq }
      if (ring.length < capacity) ring.push(entry)
      else {
        ring[oldest] = entry
        oldest = (oldest + 1) % capacity
      }
      shown = undefined
      version.write(seq)
      for (const listener of listeners) listener(entry)
    },
    entries: () => {
      version.read()
      return (shown ??= [...ring.slice(oldest), ...ring.slice(0, oldest)])
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return store
}

/** What one actor's hooks record: its start, each transition, its stop. */
const actorHooks = (store: Store) => (starting: Starting) => {
  const { machine, name } = starting
  const { encodeState, encodeEvent } = codecsOf(machine)
  const n = (store.started.get(name) ?? 0) + 1
  store.started.set(name, n)
  const id = `${name}#${n}`
  return Effect.succeed({
    id,
    inspect: (event: Inspection) => {
      if (event.type === "@machine.spawn")
        store.record({
          at: event.timestamp,
          kind: "actor",
          name,
          detail: {
            actor: id,
            phase: "start",
            state: encoded(encodeState, event.initialState),
          },
        })
      else if (event.type === "@machine.transition") {
        const { _tag, ...fields } = (encoded(encodeEvent, event.event) ?? {
          _tag: event.event._tag,
        }) as { readonly _tag: string; readonly [key: string]: Json }
        store.record({
          at: event.timestamp,
          kind: "transition",
          name,
          detail: {
            actor: id,
            from: event.fromState._tag,
            to: event.toState._tag,
            event: _tag,
            fields,
            state: encoded(encodeState, event.toState),
          },
        })
      } else if (event.type === "@machine.stop")
        store.record({
          at: event.timestamp,
          kind: "actor",
          name,
          detail: { actor: id, phase: "stop" },
        })
    },
  })
}

/** @internal The Layer of a log over `store`: the `EventLog` service, and the hooks that record. */
export const layerOf = <E, R>(store: Effect.Effect<Store, E, R>) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const made = yield* store
      const hooks = yield* contribute(
        "sigil/log",
        Effect.succeed({ record: made.record, actor: actorHooks(made) }),
      )
      return Context.add(hooks, EventLog, EventLog.of(shapeOf(made)))
    }),
  )

const shapes = new WeakMap<EventLog["Service"], Store>()

const shapeOf = (store: Store): EventLog["Service"] => {
  const shape = { entries: store.entries, subscribe: store.subscribe }
  shapes.set(shape, store)
  return shape
}

/** @internal The store behind an `EventLog`, for the replay. */
export const storeOf = (log: EventLog["Service"]): Store => shapes.get(log)!

/**
 * The event log: `yield* EventLog` reads it. `EventLog.layer({ capacity })`
 * records in memory; `Devtools.layerClient` (`sigil/devtools`) sends what it
 * records to the devtools.
 */
export class EventLog extends Context.Service<
  EventLog,
  {
    /** The entries kept, oldest first. */
    readonly entries: Accessor<ReadonlyArray<Entry>>
    /** Calls `listener` with each new entry; returns the unsubscribe. */
    readonly subscribe: (listener: (entry: Entry) => void) => () => void
  }
>()("sigil/log/EventLog") {
  /** Records the last `capacity` (1000) entries in memory. */
  static readonly layer = (options: { readonly capacity?: number } = {}) =>
    layerOf(Effect.sync(() => makeStore(options.capacity)))
}
