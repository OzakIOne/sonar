import { Context, Effect, Layer, Option, Schema } from "effect"
import {
  contribute,
  type Json,
  type Routing,
  type Started,
  type Starting,
} from "../instrumentation/instrumentation.ts"
import { codecsOf } from "../log/codecs.ts"
import { Entry } from "../log/entry.ts"
import { type Entry as LogEntry, EventLog, storeOf } from "../log/log.ts"
import type { Tagged } from "../machine/machine.ts"
import { type Accessor, batch, signal, untrack } from "../signal/core.ts"

/**
 * Replayable recordings. With an `EventLog`, every machine actor records its
 * start (an `actor` entry with its Schema-encoded state), each transition
 * (the encoded event's `fields` and the encoded resulting `state`) and its
 * stop; the router records each navigation it commits. That log is the
 * recording, and `Replay` travels in it.
 *
 * Going to a seq shows every live actor's recorded state through its handle
 * (the signals views read, so views update fine-grained) and puts the router
 * at the recorded location. The actors are not touched: no state work
 * (`.task`, `.spawn`, `.timeout`) starts or runs again. While travelling the
 * app is read-only: events sent through a handle and router navigations are
 * ignored, and what the travel itself causes (its router moves, the actors
 * they mount and stop) is not recorded. Live work keeps running and is
 * recorded: a task that ends while travelling sends its event to the actor,
 * whose new state shows on `resume`. A message that comes in through a port
 * (`sigil/port`) while travelling is held, and delivered on `resume` in the
 * order it came. `resume` shows the live app again; an
 * actor that a travel navigation removed and `resume` mounts again starts
 * from its last live state.
 *
 * Actors are matched by their machine's name and start order
 * among the actors alive at that seq, so a page mounted again, or a fresh
 * app given an exported recording, finds its recorded states.
 */

/** An exported recording: the event log's entries, oldest first. */
export const Recording = Schema.Struct({ entries: Schema.Array(Entry) })
export type Recording = typeof Recording.Type

/** A live actor as the replay sees it. */
interface Mounted {
  readonly name: string
  readonly decode: (state: Json) => Option.Option<unknown>
  /** The actor's own state. */
  readonly snapshot: () => unknown
  /** Shows `state` through the handle, without touching the actor. */
  readonly show: (state: unknown) => void
}

/** The router as the replay sees it. */
interface Place {
  readonly href: () => string
  /** Goes to `href` (replacing the history entry); succeeds once its page is rendered. */
  readonly show: (href: string) => Effect.Effect<void>
}

export interface ReplayShape {
  /** The seq shown while travelling; `undefined` while live. */
  readonly at: Accessor<number | undefined>
  /** Whether the app is travelling, read without subscribing. */
  readonly travelling: () => boolean
  /** The seqs travel steps through: each transition and each committed navigation. */
  readonly steps: Accessor<ReadonlyArray<number>>
  /** The recording so far, to export with the `Recording` Schema. */
  readonly recording: () => Recording
  /**
   * Shows the app as it was right after entry `seq`: each live actor in its
   * recorded state, the router at its recorded location.
   */
  readonly goTo: (seq: number) => Effect.Effect<void>
  /** Goes to the step before the one shown (from live: before the last step). */
  readonly back: Effect.Effect<void>
  /** Goes to the step after the one shown; at the last one, stays. */
  readonly forward: Effect.Effect<void>
  /** Leaves travelling: the router goes back to the live location and every handle shows its actor's state. */
  readonly resume: Effect.Effect<void>
  /** Travels in an exported recording instead of this app's log, at its last step. */
  readonly load: (recording: Recording) => Effect.Effect<void>
}

const detailOf = (entry: LogEntry): { readonly [key: string]: Json } =>
  typeof entry.detail === "object" &&
  entry.detail !== null &&
  !Array.isArray(entry.detail)
    ? (entry.detail as { readonly [key: string]: Json })
    : {}

const isStep = (entry: LogEntry) =>
  entry.kind === "transition" ||
  (entry.kind === "navigate" && entry.name === "commit")

const stepsOf = (entries: ReadonlyArray<LogEntry>) =>
  entries.filter(isStep).map((entry) => entry.seq)

interface Recorded {
  readonly name: string
  state: Json
}

/** What a recording says right after `seq`: the actors alive then, by name in start order, and the location. */
const restore = (entries: ReadonlyArray<LogEntry>, seq: number) => {
  const actors = new Map<string, Recorded>()
  let href: string | undefined
  for (const entry of entries) {
    if (entry.seq > seq) break
    const detail = detailOf(entry)
    if (entry.kind === "navigate") {
      if (entry.name === "commit" && typeof detail.href === "string")
        href = detail.href
      continue
    }
    const id = detail.actor
    if (typeof id !== "string") continue
    if (entry.kind === "actor" && detail.phase === "stop") actors.delete(id)
    else if (entry.kind === "actor" || entry.kind === "transition") {
      const state = detail.state ?? null
      const known = actors.get(id)
      if (known === undefined) actors.set(id, { name: entry.name, state })
      else known.state = state
    }
  }
  const byName = new Map<string, Array<Recorded>>()
  for (const actor of actors.values())
    byName.set(actor.name, [...(byName.get(actor.name) ?? []), actor])
  return { byName, href }
}

/** A replay over `log`: travels in its entries, or in a loaded recording; and the hooks it watches the app with. */
const make = (log: EventLog["Service"]) => {
  const store = storeOf(log)
  const at = signal<number | undefined>(undefined)
  const loaded = signal<ReadonlyArray<LogEntry> | undefined>(undefined)
  /** While travelling: the entries travelled in, and the app's own when travel began. */
  let tape: ReadonlyArray<LogEntry> | undefined
  let own: ReadonlyArray<LogEntry> = []
  let liveHref: string | undefined
  /** Live actors in start order. */
  const actors: Array<Mounted> = []
  let router: Place | undefined
  /** What came in through ports while travelling, delivered on `resume`. */
  const held: Array<() => void> = []

  const stateOf = (
    byName: ReadonlyMap<string, ReadonlyArray<Recorded>>,
    actor: Mounted,
    rank: number,
  ) => {
    const recorded = byName.get(actor.name)?.[rank]
    return recorded === undefined ? Option.none() : actor.decode(recorded.state)
  }

  /** Shows every live actor's state at `seq`, in one batch; an actor the recording does not know shows its own. */
  const show = (seq: number) => {
    const { byName } = restore(tape ?? [], seq)
    const ranks = new Map<string, number>()
    batch(() => {
      for (const actor of actors) {
        const rank = ranks.get(actor.name) ?? 0
        ranks.set(actor.name, rank + 1)
        const state = stateOf(byName, actor, rank)
        actor.show(Option.isSome(state) ? state.value : actor.snapshot())
      }
    })
  }

  /** Moves the router; the navigation it causes, and the actors it mounts and stops, are not recorded. */
  const moveTo = (href: string | undefined) =>
    router !== undefined && href !== undefined && href !== router.href()
      ? Effect.andThen(
          Effect.sync(() => {
            store.muted = true
          }),
          Effect.ensuring(
            router.show(href),
            Effect.sync(() => {
              store.muted = false
            }),
          ),
        )
      : Effect.void

  const begin = () => {
    if (tape !== undefined) return
    own = untrack(log.entries)
    liveHref = router?.href()
    tape = loaded.peek() ?? own
  }

  const goTo = (seq: number): Effect.Effect<void> =>
    Effect.suspend(() => {
      begin()
      at.set(seq)
      return Effect.andThen(
        moveTo(restore(tape!, seq).href),
        Effect.sync(() => show(seq)),
      )
    })

  const step = (by: -1 | 1) =>
    Effect.suspend(() => {
      const all = stepsOf(tape ?? loaded.peek() ?? untrack(log.entries))
      const current = at.peek()
      const target =
        current === undefined
          ? by === -1
            ? (all.at(-2) ?? all[0])
            : undefined
          : by === 1
            ? all.find((seq) => seq > current)
            : all.findLast((seq) => seq < current)
      return target === undefined ? Effect.void : goTo(target)
    })

  const resume = Effect.suspend(() => {
    if (tape === undefined) return Effect.void
    // Still travelling while the router goes back: actors it mounts start from their live state.
    tape = own
    return Effect.andThen(
      moveTo(liveHref),
      Effect.sync(() => {
        tape = undefined
        loaded.set(undefined)
        at.set(undefined)
        batch(() => {
          for (const actor of actors) actor.show(actor.snapshot())
        })
        for (const deliver of held.splice(0)) deliver()
      }),
    )
  })

  const hydrate = (
    name: string,
    decode: (state: Json) => Option.Option<unknown>,
  ) => {
    if (tape === undefined) return undefined
    const recorded = restore(own, Infinity).byName.get(name)
    const rank = actors.filter((actor) => actor.name === name).length
    const state = recorded?.[rank]?.state
    return state === undefined
      ? undefined
      : (Option.getOrUndefined(decode(state)) as Tagged | undefined)
  }

  /** Registers a live actor until its Scope closes; mounted while travelling, its handle shows its recorded state. */
  const attach = (actor: Mounted) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        actors.push(actor)
        const seq = at.peek()
        if (seq === undefined || tape === undefined) return
        // Mounted while travelling (a branch a past state opens, a page a router move mounts): its
        // handle starts at its recorded state, matched by name and rank among the live actors.
        const rank =
          actors.filter((other) => other.name === actor.name).length - 1
        const past = stateOf(restore(tape, seq).byName, actor, rank)
        if (Option.isSome(past)) actor.show(past.value)
      }),
      () =>
        Effect.sync(() => {
          const i = actors.indexOf(actor)
          if (i !== -1) actors.splice(i, 1)
        }),
    )

  const hooks = {
    paused: () => tape !== undefined,
    deliver: (deliver: () => void) => {
      if (tape === undefined) deliver()
      else held.push(deliver)
    },
    actor: ({ machine, name }: Starting) => {
      const { decode } = codecsOf(machine)
      const from = hydrate(name, decode)
      const started = ({ actor, show }: Started) =>
        attach({
          name,
          decode,
          snapshot: () => actor.getSnapshot(),
          show: show as (state: unknown) => void,
        })
      return Effect.succeed(
        from === undefined ? { started } : { from, started },
      )
    },
    router: ({ router: shape, show }: Routing) => {
      const place: Place = {
        href: () => untrack(shape.location).href,
        show,
      }
      return Effect.acquireRelease(
        Effect.sync(() => {
          router = place
        }),
        () =>
          Effect.sync(() => {
            if (router === place) router = undefined
          }),
      )
    },
  }

  const replay: ReplayShape = {
    at,
    travelling: () => tape !== undefined,
    steps: () => stepsOf(loaded() ?? log.entries()),
    recording: () => ({ entries: untrack(log.entries) }),
    goTo,
    back: step(-1),
    forward: step(1),
    resume,
    load: (recording) =>
      Effect.suspend(() => {
        loaded.set(recording.entries)
        if (tape !== undefined) tape = recording.entries
        const last = stepsOf(recording.entries).at(-1)
        return last === undefined ? Effect.void : goTo(last)
      }),
  }
  return { replay, hooks }
}

/**
 * Time travel over the event log: `yield* Replay` reads it (`goTo`, `back`,
 * `forward`, `resume`, `recording`, `load`, `at`, `steps`). `Replay.layer`
 * needs an `EventLog`; provide it to the router and `render`.
 */
export class Replay extends Context.Service<Replay, ReplayShape>()(
  "sigil/replay/Replay",
) {
  static readonly layer: Layer.Layer<Replay, never, EventLog> =
    Layer.effectContext(
      Effect.gen(function* () {
        const { replay, hooks } = make(yield* EventLog)
        const watching = yield* contribute(
          "sigil/replay",
          Effect.succeed(hooks),
        )
        return Context.add(watching, Replay, replay)
      }),
    )
}
