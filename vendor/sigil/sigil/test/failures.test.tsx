import { it } from "@effect/vitest"
import { Context, Effect, Exit, Layer, Logger, Scope } from "effect"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import { component } from "sigil/render"
import { History, Route, Router, RouterView } from "sigil/router"
import { renderTree, textOf } from "sigil/tree"

const captureLogs = (logs: Array<string>) =>
  Logger.layer([
    Logger.make(({ message, cause }) => {
      logs.push(`${[message].flat().join(" ")} ${String(cause)}`)
    }),
  ])

it.effect(
  "a component body that fails is logged by name and its siblings still render",
  () =>
    Effect.gen(function* () {
      const logs: Array<string> = []
      const Healthy = component(() => Effect.succeed(h.p("healthy")))
      const Slow = component(function Slow() {
        return Effect.gen(function* () {
          yield* Effect.sleep(1)
          return h.p("slow")
        })
      })
      const exit = yield* Effect.exit(
        Effect.scoped(
          Effect.map(renderTree(h.main(Healthy(), Slow())), textOf),
        ).pipe(Effect.provide(captureLogs(logs))),
      )
      expect(exit).toEqual(Exit.succeed("healthy"))
      expect(
        logs.some(
          (line) =>
            line.includes("[SIGIL_COMPONENT_FAILED]") &&
            line.includes("component Slow (failures.test.tsx:23)"),
        ),
      ).toBe(true)
    }),
)

it.effect(
  "an arrow component is reported by where it was declared, a declared one by its tag",
  () =>
    Effect.gen(function* () {
      const logs: Array<string> = []
      const Arrow = component(() => Effect.die("arrow broke"))
      const Tagged = component({ tag: "Card" }, () => Effect.die("card broke"))
      yield* Effect.scoped(renderTree(h.main(Arrow(), Tagged()))).pipe(
        Effect.provide(captureLogs(logs)),
      )
      const failed = logs.filter((line) =>
        line.includes("[SIGIL_COMPONENT_FAILED]"),
      )
      expect(failed).toHaveLength(2)
      expect(failed[0]).toContain("in: component failures.test.tsx:50")
      expect(failed[1]).toContain("in: component Card (failures.test.tsx:51)")
      expect(logs.join("\n")).not.toContain("anonymous")
    }),
)

it.live("a page whose body dies renders its route's errorComponent", () =>
  Effect.gen(function* () {
    const root = Route.root({
      errorComponent: ({ cause }) =>
        h.p(`error boundary: ${String(cause).includes("page broke")}`),
    })
    const index = Route.make(root, { path: "/" })
    const container = document.createElement("div")
    const scope = yield* Scope.make()
    const router = yield* Layer.build(
      Router.layer({
        root,
        pages: [Route.page(index, () => Effect.die("page broke"))],
      }),
    ).pipe(
      Effect.map(Context.get(Router)),
      Effect.provide([History.layerMemory("/"), Reactivity.layer]),
      Scope.provide(scope),
    )
    yield* render(RouterView(), container).pipe(
      Effect.provideService(Router, router),
      Scope.provide(scope),
    )
    yield* router.settled
    expect(container.textContent).toBe("error boundary: true")
    yield* Scope.close(scope, Exit.void)
  }),
)
