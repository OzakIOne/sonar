import { Context, Effect, Layer, Option } from "effect"
import {
  contribute,
  type InstrumentationShape,
  type Json,
  part,
  type Started,
  type Starting,
} from "../instrumentation/instrumentation.ts"
import { codecsOf, encoded } from "../log/codecs.ts"
import { EventLog, storeOf } from "../log/log.ts"
import type { RouterShape } from "../router/router.ts"
import { type Tag, type View, view, withRuntime } from "../render/view.ts"
import { type Accessor, SignalNode } from "../signal/core.ts"

/**
 * What an in-page devtools panel reads from the app: the actors running now,
 * each with its Schema-encoded state, and the router. `Inspector.layer`
 * watches them through the instrumentation, like the event log; with an
 * `EventLog` around it, the actors get the log's ids (`<name>#<n>`).
 */

/** A running actor as the inspector lists it. */
export interface LiveActor {
  /** Its id in the event log, `<machine name>#<n>`. */
  readonly id: string
  /** Its machine's name. */
  readonly name: string
  /** Its live state, Schema-encoded (a `Redacted` field as `"<redacted>"`). */
  readonly state: Accessor<Json>
}

export interface InspectorShape {
  /** The actors running now, in start order. */
  readonly actors: Accessor<ReadonlyArray<LiveActor>>
  /** The router once it runs; `undefined` before and after. */
  readonly router: Accessor<RouterShape | undefined>
}

export class Inspector extends Context.Service<Inspector, InspectorShape>()(
  "sigil/devtools/Inspector",
) {
  /** Lists the actors and the router of what it is provided to. */
  static readonly layer: Layer.Layer<Inspector> = Layer.effectContext(
    Effect.gen(function* () {
      const log = yield* Effect.serviceOption(EventLog)
      const store = Option.map(log, storeOf)
      const counts = new Map<string, number>()
      const actors = new SignalNode<ReadonlyArray<LiveActor>>([])
      const router = new SignalNode<RouterShape | undefined>(undefined)
      /**
       * Its id: the log's (read once every feature's `actor` hook ran, so
       * the log counted it), else one counted here.
       */
      const idOf = (name: string, counted: number) => {
        const logged = Option.isSome(store)
          ? store.value.started.get(name)
          : undefined
        return `${name}#${logged ?? counted}`
      }
      const hooks: InstrumentationShape = {
        actor: ({ machine, name }: Starting) => {
          const counted = (counts.get(name) ?? 0) + 1
          counts.set(name, counted)
          const { encodeState } = codecsOf(machine)
          const started = ({ actor }: Started) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                const state = new SignalNode<Json>(
                  encoded(encodeState, actor.getSnapshot()),
                )
                const unsubscribe = actor.subscribe((next) =>
                  state.write(encoded(encodeState, next)),
                )
                const live: LiveActor = {
                  id: idOf(name, counted),
                  name,
                  state: () => state.read(),
                }
                actors.write([...actors.value, live])
                return { live, unsubscribe }
              }),
              ({ live, unsubscribe }) =>
                Effect.sync(() => {
                  unsubscribe()
                  actors.write(actors.value.filter((one) => one !== live))
                }),
            ).pipe(Effect.asVoid)
          return Effect.succeed({ started })
        },
        router: ({ router: shape }: { readonly router: RouterShape }) =>
          Effect.acquireRelease(
            Effect.sync(() => router.write(shape)),
            () =>
              Effect.sync(() => {
                if (router.value === shape) router.write(undefined)
              }),
          ),
      }
      const watching = yield* contribute(
        "sigil/devtools",
        Effect.succeed(hooks),
      )
      return Context.make(
        Inspector,
        Inspector.of({
          actors: () => actors.read(),
          router: () => router.read(),
        }),
      ).pipe(Context.merge(watching))
    }),
  )
}

/** The features that watch an app, by the key each provides its hooks under. */
const features = [
  "sigil/log",
  "sigil/replay",
  "sigil/webmcp",
  "sigil/port",
  "sigil/hmr",
  "sigil/test",
  "sigil/devtools",
].map(part)

/**
 * `self` with nothing watching: what it renders and starts is not in the
 * event log, the replay, WebMCP or the inspector, and is not paused while
 * the replay travels. The devtools panel is rendered so.
 */
export const unwatched = <T extends Tag, E, R>(
  self: View<T, E, R>,
): View<T, E, R> =>
  view(() =>
    withRuntime(
      (runtime) => runtime.provide(Context.omit(...features)),
      () => self.build(),
    ),
  )
