import { Effect } from "effect"
import { type Processed, transitions } from "./actor.ts"
import type { Machine } from "./definition.ts"
import type { Tagged } from "./machine.ts"

/** Where `simulate` starts: from the initial state made from `input`, or from any state. */
export type SimulateOptions<S, I> =
  | ([I] extends [void]
      ? { readonly input?: I; readonly from?: undefined }
      : { readonly input: I; readonly from?: undefined })
  | { readonly from: S; readonly input?: undefined }

/** Runs one transition generator, giving each Effect it yields its value. */
const drive = (
  run: Generator<Effect.Effect<unknown, unknown, never>, Processed, unknown>,
): Effect.Effect<Processed> =>
  Effect.suspend(() => {
    const step = (input: unknown): Effect.Effect<Processed> => {
      const next = run.next(input)
      return next.done === true
        ? Effect.succeed(next.value)
        : (Effect.flatMap(next.value, step) as Effect.Effect<Processed>)
    }
    return step(undefined)
  })

/**
 * Runs `events` through a machine's transitions and nothing else: no state
 * work, background work or timer runs, so it needs none of their services.
 * The states it went through (the start first, then one per event that made
 * a transition) and where it stopped. It starts from the machine's initial
 * state (made from `input`), or `from`. Postponed events and final states
 * behave as in an actor. A guard or handler that is an Effect runs: provide
 * what it reads (a kit component's options) to the result.
 *
 * ```ts
 * const { states } = yield* simulate(dialog, [DialogEvent.Open, DialogEvent.Close])
 * states.map((state) => state._tag) // ["Closed", "Open", "Closed"]
 * ```
 */
export const simulate = <S extends Tagged, E extends Tagged, R, I>(
  machine: Machine<S, E, R, I>,
  events: ReadonlyArray<E>,
  ...[options]: [I] extends [void]
    ? [options?: SimulateOptions<S, I>]
    : [options: SimulateOptions<S, I>]
): Effect.Effect<{
  readonly states: ReadonlyArray<S>
  readonly finalState: S
}> =>
  Effect.gen(function* () {
    let state: Tagged
    if (options?.from !== undefined) state = options.from
    else {
      const initial = machine.initialOf(options?.input as I)
      const first = yield* drive(
        transitions(
          machine,
          initial,
          { _tag: "$init" },
          machine.immediateOf(initial._tag),
        ),
      )
      state = first.steps.at(-1)?.newState ?? initial
    }
    const states: Array<Tagged> = [state]
    const postponed: Array<Tagged> = []
    const process = function* (event: Tagged) {
      const processed = yield* drive(
        transitions(
          machine,
          state,
          event,
          machine.transitionsOf(state._tag, event._tag),
        ),
      )
      if (processed.steps.length === 0) return false
      state = processed.steps.at(-1)!.newState
      states.push(state)
      return processed.lifecycle
    }
    for (const event of events) {
      if (machine.isFinal(state._tag)) break
      if (machine.postpones(state._tag, event._tag)) {
        postponed.push(event)
        continue
      }
      let changed = yield* process(event)
      while (changed && !machine.isFinal(state._tag) && postponed.length > 0) {
        changed = false
        for (const waiting of postponed.splice(0)) {
          if (machine.postpones(state._tag, waiting._tag)) {
            postponed.push(waiting)
            continue
          }
          changed = (yield* process(waiting)) || changed
          if (machine.isFinal(state._tag)) break
        }
      }
    }
    return { states: states as Array<S>, finalState: state as S }
  })
