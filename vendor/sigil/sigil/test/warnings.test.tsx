import { it } from "@effect/vitest"
import { Context, Effect, Layer, Logger } from "effect"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import { provideService } from "sigil/render"
import { History, Outlet, Route, Router, RouterView } from "sigil/router"

/** Collects the codes of the warnings logged while `effect` runs. */
const codesOf = Effect.fnUntraced(function* <A, E, R>(
  effect: Effect.Effect<A, E, R>,
) {
  const codes: Array<string> = []
  yield* effect.pipe(
    Effect.provide(
      Logger.layer([
        Logger.make(({ message }) => {
          const text = [message].flat().join(" ")
          const code = /\[(SIGIL_\w+)\]/.exec(text)
          if (code !== null) codes.push(code[1]!)
        }),
      ]),
    ),
  )
  return codes
})

const routed = (beforeLoadMs: number) => {
  const rootRoute = Route.root()
  const accountRoute = Route.make(rootRoute, {
    path: "account",
    beforeLoad: () => Effect.as(Effect.sleep(beforeLoadMs), { user: "ada" }),
    loader: () => Effect.succeed("account"),
  })
  return Effect.gen(function* () {
    const router = yield* Layer.build(
      Router.layer({
        root: rootRoute,
        pages: [
          Route.page(rootRoute, () => h.main(Outlet())),
          Route.page(accountRoute, (match) => h.p(match.data)),
        ],
        defaults: { slowBeforeLoadMs: 30 },
      }),
    ).pipe(Effect.map(Context.get(Router)))
    yield* render(
      provideService(RouterView(), Router, router),
      document.createElement("div"),
    )
    yield* router.settled
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.merge(History.layerMemory("/account"), Reactivity.layer),
    ),
  )
}

it.live("a slow beforeLoad with loaders waiting below it is a waterfall", () =>
  Effect.gen(function* () {
    expect(yield* codesOf(routed(60))).toEqual(["SIGIL_LOADER_WATERFALL"])
    expect(yield* codesOf(routed(0))).toEqual([])
  }),
)
