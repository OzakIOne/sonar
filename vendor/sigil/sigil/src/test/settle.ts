import { Duration, Effect, Scheduler, Schema } from "effect"
import type { TestClock } from "effect/testing"
import type { Busy } from "../instrumentation/instrumentation.ts"

/** Why a step or an assertion failed. */
export class SceneError extends Schema.TaggedError<SceneError>()("SceneError", {
  message: Schema.String,
}) {}

export const fail = (message: string) =>
  Effect.fail(new SceneError({ message }))

/** At most this much `TestClock` time passes in one settle. */
const maxAdvance = Duration.toMillis(Duration.hours(1))

const macrotask = Effect.callback<void>((resume) => {
  const id = setImmediate(() => resume(Effect.void))
  return Effect.sync(() => clearImmediate(id))
})

/** Tasks run and still queued by a counting Scheduler. */
export interface Counts {
  queued: number
  ran: number
}

/** A Scheduler that counts the tasks it runs and those still queued. */
export const counting = (parent: Scheduler.Scheduler) => {
  const counts: Counts = { queued: 0, ran: 0 }
  const scheduler: Scheduler.Scheduler = {
    executionMode: parent.executionMode,
    shouldYield: (fiber) => parent.shouldYield(fiber),
    makeDispatcher: () => {
      const dispatcher = parent.makeDispatcher()
      return {
        scheduleTask: (task, priority) => {
          counts.queued++
          dispatcher.scheduleTask(() => {
            counts.queued--
            counts.ran++
            task()
          }, priority)
        },
        flush: () => dispatcher.flush(),
      }
    },
  }
  return { scheduler, counts }
}

export interface Settling {
  readonly clock: TestClock.TestClock
  readonly counts: Counts
  /** Grows whenever something happened (tasks run, DOM writes): settling goes on while it does. */
  readonly progress: () => number
  /** The work still going on. */
  readonly busy: () => ReadonlyArray<Busy>
  /** How long, in real time, to wait for work outside Effect. */
  readonly timeout: number
}

/**
 * Runs what is scheduled; while something is busy, moves the `TestClock` to
 * its next timer, unless `hold`: then it returns once only timers are left.
 */
export const drain = Effect.fnUntraced(function* (
  settling: Settling,
  hold: boolean,
) {
  const { clock, counts, timeout } = settling
  let advanced = 0
  let quiet = 0
  let waitedSince: number | undefined
  let seen = -1
  for (;;) {
    yield* macrotask
    const progress = settling.progress()
    if (counts.queued > 0 || progress !== seen) {
      seen = progress
      quiet = 0
      waitedSince = undefined
      continue
    }
    quiet++
    const left = settling.busy()
    if (left.length === 0) return
    const inEffect = left.every((item) => item.outside !== true)
    if (hold && inEffect && quiet >= 2) return
    const sleeps = clock.stateUnsafe().sleeps
    if (!hold && inEffect && sleeps.length > 0 && quiet >= 2) {
      const now = clock.currentTimeMillisUnsafe()
      const next = sleeps[0]![0]
      advanced += next - now
      if (advanced > maxAdvance)
        return yield* fail(
          `The scene did not settle within ${Duration.format(Duration.millis(maxAdvance))} of TestClock time. Still busy:\n${left.map((item) => `  - ${item.what}`).join("\n")}`,
        )
      yield* clock.setTime(next)
      quiet = 0
      continue
    }
    waitedSince ??= performance.now()
    if (performance.now() - waitedSince > timeout)
      return yield* fail(
        `The scene did not settle: nothing ran for ${Duration.format(Duration.millis(timeout))}${sleeps.length === 0 ? " and no timer is set" : " while waiting on work outside Effect"}. Still busy:\n${left.map((item) => `  - ${item.what}${item.outside === true ? " (outside Effect)" : ""}`).join("\n")}`,
      )
  }
})

/** The TestClock of `it.effect`, or a defect saying where to get one. */
export const testClock = (clock: unknown, who: string) =>
  typeof (clock as TestClock.TestClock).stateUnsafe === "function"
    ? Effect.succeed(clock as TestClock.TestClock)
    : Effect.die(
        new Error(
          `${who} needs the TestClock: run the test with it.effect from @effect/vitest.`,
        ),
      )
