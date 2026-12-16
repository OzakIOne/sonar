import { Clock, Duration, Effect, Fiber, Layer, Scheduler } from "effect"
import { Reactivity } from "effect/reactivity"
import type { Route, RouterOptions } from "../router/index.ts"
import { type Rendered, renderPage as render } from "../server/index.ts"
import type { LayersError, LayersOut, Missing } from "./scene.ts"
import { counting, drain, type SceneError, testClock } from "./settle.ts"

/** What `renderPage` gets besides the router's options. */
export interface ServerOptions<L extends ReadonlyArray<Layer.Any>> {
  /** The server's services, each built on a `Reactivity` and the layers before it. */
  readonly layers?: L
  /** How long, in real time, settling waits for work outside Effect (a Promise) before failing; 2 s by default. */
  readonly timeout?: Duration.Input
}

type Pages = ReadonlyArray<Route.Page<unknown>>
type ServerServices<P extends Pages> = Effect.Services<
  ReturnType<typeof render<P>>
>

/**
 * Renders the page at `href` as the server would (`renderPage` from
 * `sigil/server`), under the test's `TestClock`: while the render runs, the
 * clock moves to the next timer, so a loader that sleeps 5 s takes no real
 * time. `layers` are the server's services, built on a `Reactivity`:
 * `yield* Scene.renderPage("/notes", { root, pages }, { layers: [Notes.server] })`.
 */
export const renderPage = <
  const P extends Pages,
  const L extends ReadonlyArray<Layer.Any> = [],
>(
  href: string,
  options: RouterOptions<P>,
  server: ServerOptions<L> = {},
): Effect.Effect<
  Rendered,
  LayersError<L> | SceneError,
  | Missing<L, Reactivity.Reactivity>
  | Exclude<ServerServices<P>, Reactivity.Reactivity | LayersOut<L>>
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const clock = yield* testClock(yield* Clock.Clock, "Scene.renderPage")
      const { scheduler, counts } = counting(yield* Scheduler.Scheduler)
      const layers = (server.layers ?? []) as ReadonlyArray<
        Layer.Layer<never, never, never>
      >
      const services = layers.reduce<Layer.Layer<never>>(
        (built, layer) => Layer.provideMerge(layer, built),
        Reactivity.layer as Layer.Layer<never>,
      )
      const fiber = yield* render(href, options).pipe(
        Effect.provide(services),
        Effect.provideService(Scheduler.Scheduler, scheduler),
        Effect.forkScoped,
      )
      yield* drain(
        {
          clock,
          counts,
          progress: () => counts.ran,
          busy: () =>
            fiber.pollUnsafe() === undefined
              ? [{ what: `the server render of ${href}` }]
              : [],
          timeout: Duration.toMillis(
            Duration.fromInputUnsafe(server.timeout ?? "2 seconds"),
          ),
        },
        false,
      )
      return yield* Fiber.join(fiber)
    }),
  ) as never
