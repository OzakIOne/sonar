import { Arbitrary, Effect, type Schema } from "effect"
import type { Machine } from "../machine/definition.ts"
import { simulate, type SimulateOptions } from "../machine/simulate.ts"
import { SceneError } from "./scene.ts"

export type CheckOptions<S = never, I = void> = Arbitrary.CheckOptions & {
  /** The longest sequence of events tried; 20 by default. */
  readonly maxLength?: number
} & SimulateOptions<S, I>

const quote = (value: unknown): string => JSON.stringify(value) ?? String(value)

/**
 * A property check of a machine: generates sequences of events from its
 * event Schema, runs each through its transitions (`simulate`: no state work
 * runs, so it needs none of its services) and checks that `invariant` holds
 * in every state reached, from the initial state (made from `input`) or
 * `from`. A sequence
 * that breaks it is shrunk to a short one and reported with its replay token
 * (`{ replay }` runs it again).
 */
export const check = <
  S extends { readonly _tag: string },
  E extends { readonly _tag: string },
  R,
  I,
>(
  machine: Machine<S, E, R, I>,
  invariant: (state: S) => boolean,
  ...[options]: [I] extends [void]
    ? [options?: CheckOptions<S, I>]
    : [options: CheckOptions<S, I>]
): Effect.Effect<void, SceneError> =>
  Effect.gen(function* () {
    const {
      maxLength = 20,
      input,
      from,
      ...checkOptions
    } = (options ?? {}) as CheckOptions<S, I> & {
      readonly input?: I
      readonly from?: S
    }
    const start = (
      from === undefined ? { input } : { from }
    ) as SimulateOptions<S, I>
    const events = Arbitrary.array(
      Arbitrary.schema(machine.eventSchema as unknown as Schema.Codec<E>),
      { maxLength },
    )
    const result = yield* Arbitrary.checkEffect(
      events,
      (sequence) =>
        Effect.map(
          (
            simulate as (
              machine: Machine<S, E, R, I>,
              events: ReadonlyArray<E>,
              options: SimulateOptions<S, I>,
            ) => ReturnType<typeof simulate<S, E, R, I>>
          )(machine, sequence, start),
          ({ states }) => states.every(invariant),
        ),
      checkOptions,
    )
    if (result._tag === "Passed") return
    return yield* new SceneError({
      message:
        result._tag === "Falsified"
          ? `The invariant breaks after the events ${quote(result.shrunkInput)} (replay: ${quote(result.replay)})`
          : (Arbitrary.formatCheckFailure(result) ?? result._tag),
    })
  })
