import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { expect } from "vitest"
import { Actor, Event, Machine, State } from "sigil/machine"
import {
  Instrumentation,
  type InstrumentationShape,
  layer,
  part,
  reporting,
} from "../src/instrumentation/instrumentation.ts"

/**
 * The one seam between the core and the features that watch it: each
 * feature's Layer provides its hooks under its own key, and the core calls
 * every one of them for every actor (start, inspections, started), for work
 * going on, and for nothing when none is provided.
 */

// Declared first, so they combine in this order whatever the Layers' order.
const declared = [part("test/outer"), part("test/inner")]

const LampState = State({ Off: {}, On: {} })
const LampEvent = Event({ Switch: {} })
const lamp = Machine.make({
  name: "lamp",
  state: LampState,
  event: LampEvent,
  initial: LampState.Off,
})
  .on(LampState.Off, LampEvent.Switch, () => LampState.On)
  .on(LampState.On, LampEvent.Switch, () => LampState.Off)

/** A feature that writes what the core tells it to `seen`, prefixed with `who`. */
const feature = (
  who: string,
  seen: Array<string>,
  hooks: Partial<InstrumentationShape> = {},
) =>
  layer(
    `test/${who}`,
    Effect.succeed<InstrumentationShape>({
      actor: ({ name }) =>
        Effect.succeed({
          id: `${who}:${name}`,
          inspect: (event) =>
            void seen.push(`${who} ${event.type} ${event.actorId}`),
          started: ({ actor }) =>
            Effect.acquireRelease(
              Effect.sync(
                () =>
                  void seen.push(`${who} started ${actor.getSnapshot()._tag}`),
              ),
              () => Effect.sync(() => void seen.push(`${who} released`)),
            ),
        }),
      busy: (probe) => {
        seen.push(`${who} busy ${probe()?.what}`)
        return () => void seen.push(`${who} idle`)
      },
      ...hooks,
    }),
  )

/** What both features see of one actor that switches once. */
const watched = Effect.fnUntraced(function* (
  features: (seen: Array<string>) => Layer.Layer<never>,
) {
  const seen: Array<string> = []
  yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* Actor.make(lamp)
      handle.send.Switch()
    }),
  ).pipe(Effect.provide(features(seen)))
  return seen
})

const both = [
  // The id of the feature declared first wins; both see the same one.
  "outer @machine.spawn outer:lamp",
  "inner @machine.spawn outer:lamp",
  "outer started Off",
  "inner started Off",
  "outer @machine.event outer:lamp",
  "inner @machine.event outer:lamp",
  "outer @machine.transition outer:lamp",
  "inner @machine.transition outer:lamp",
  // What `started` acquired is released first (last in, first out), then the actor stops.
  "inner released",
  "outer released",
  "outer @machine.stop outer:lamp",
  "inner @machine.stop outer:lamp",
]

it.effect(
  "features watch every actor however their Layers are composed: chained either way, or merged",
  () =>
    Effect.gen(function* () {
      expect(
        yield* watched((seen) =>
          feature("inner", seen).pipe(Layer.provide(feature("outer", seen))),
        ),
      ).toEqual(both)
      expect(
        yield* watched((seen) =>
          feature("outer", seen).pipe(Layer.provide(feature("inner", seen))),
        ),
      ).toEqual(both)
      expect(
        yield* watched((seen) =>
          Layer.mergeAll(feature("inner", seen), feature("outer", seen)),
        ),
      ).toEqual(both)
    }),
)

it.effect(
  "paused gates what the user sends; the actor's own state still moves on resume",
  () =>
    Effect.gen(function* () {
      let paused = false
      const handle = yield* Actor.make(lamp).pipe(
        Effect.provide(feature("replay", [], { paused: () => paused })),
      )
      paused = true
      handle.send.Switch()
      expect(handle.state()._tag).toBe("Off")
      paused = false
      handle.send.Switch()
      expect(handle.state()._tag).toBe("On")
    }).pipe(Effect.scoped),
)

it.effect(
  "work is reported to every feature while it runs, and nothing runs without one",
  () =>
    Effect.gen(function* () {
      const seen: Array<string> = []
      yield* reporting(
        { what: "a page's module" },
        Effect.sync(() => void seen.push("running")),
      ).pipe(Effect.provide(feature("scene", seen)))
      expect(seen).toEqual([
        "scene busy a page's module",
        "running",
        "scene idle",
      ])
      // Nothing provided: the hooks are absent, so the core allocates nothing for them.
      expect(yield* Instrumentation).toEqual({})
      expect(yield* reporting({ what: "x" }, Effect.succeed(1))).toBe(1)
    }),
)

it.effect(
  "an actor with nothing watching keeps its machine's name as its id",
  () =>
    Effect.gen(function* () {
      const ids: Array<string> = []
      const handle = yield* Actor.make(lamp)
      handle.send.Switch()
      expect(handle.state()._tag).toBe("On")
      yield* Effect.scoped(Actor.make(lamp)).pipe(
        Effect.provideService(declared[1]!, {
          actor: () =>
            Effect.succeed({
              inspect: (event) => void ids.push(event.actorId),
            }),
        }),
      )
      // Its start and its stop.
      expect(ids).toEqual(["lamp", "lamp"])
    }).pipe(Effect.scoped),
)
