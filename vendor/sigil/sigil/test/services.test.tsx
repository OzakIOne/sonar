import { it } from "@effect/vitest"
import { Context, Effect, type Scope } from "effect"
import { expect } from "vitest"
import { h, renderUnsafe } from "sigil/dom"
import { component, provideService, type ServicesOf } from "sigil/render"
import { renderTree, textOf } from "sigil/tree"

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false
type Needs<E> = E extends Effect.Effect<unknown, unknown, infer R> ? R : never

class Theme extends Context.Service<Theme, { readonly name: string }>()(
  "test/Theme",
) {}

it.effect("a view provides a service to its children", () =>
  Effect.gen(function* () {
    const Child = component(() =>
      Effect.gen(function* () {
        return h.span((yield* Theme).name)
      }),
    )
    const program = renderTree(
      h.main(provideService(Theme, { name: "dark" })(h.div(Child()))),
    )
    const needs: Equals<Needs<typeof program>, Scope.Scope> = true
    void needs
    expect(textOf(yield* program)).toBe("dark")
  }).pipe(Effect.scoped),
)

it("providing a service to plain components needs no Scope: renderUnsafe takes it", () => {
  const view = provideService(h.p("plain"), Theme, { name: "dark" })
  const needs: Equals<ServicesOf<typeof view>, never> = true
  void needs
  const container = document.createElement("div")
  renderUnsafe(view, container)
  expect(container.textContent).toBe("plain")
})
