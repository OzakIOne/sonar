import { it } from "@effect/vitest"
import { Cause, Context, Data, Effect, Exit, Layer, Scope } from "effect"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import {
  component,
  ErrorBoundary,
  type ErrorsOf,
  type ServicesOf,
  recover,
  Show,
  type View,
} from "sigil/render"
import { History, Route, Router, RouterView } from "sigil/router"
// test driver: these tests exercise the renderer, fed by a plain signal
import { signal } from "../src/signal/core.ts"
import { renderToString, renderTree, textOf } from "sigil/tree"

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false

class NoteMissing extends Data.TaggedError("NoteMissing")<{
  readonly id: number
}> {}

const Note = component((props: { readonly id: number }) =>
  props.id === 1
    ? Effect.succeed(h.p("note 1"))
    : Effect.fail(new NoteMissing({ id: props.id })),
)

it.effect(
  "a typed failure renders the recover fallback and its siblings render",
  () =>
    Effect.gen(function* () {
      const container = document.createElement("div")
      const page = h.main(
        h.p("header"),
        recover(h.section(Note({ id: 1 }), Note({ id: 2 })), (error) =>
          h.p(`missing ${error.id}`),
        ),
        h.p("footer"),
      )
      const errors: Equals<ErrorsOf<typeof page>, never> = true
      void errors
      yield* render(page, container)
      expect(container.textContent).toBe("headermissing 2footer")
      expect(container.querySelector("section")).toBe(null)
    }).pipe(Effect.scoped),
)

it.effect("a view whose body succeeds is shown as is inside recover", () =>
  Effect.gen(function* () {
    const tree = yield* renderTree(
      recover(Note({ id: 1 }), () => h.p("fallback")),
    )
    expect(textOf(tree)).toBe("note 1")
  }).pipe(Effect.scoped),
)

it.effect("a defect inside recover still goes to the ErrorBoundary", () =>
  Effect.gen(function* () {
    const Dies = component(() => Effect.die("broke"))
    const tree = yield* renderTree(
      ErrorBoundary(
        recover(h.div(Dies(), Note({ id: 2 })), (error) =>
          h.p(`missing ${error.id}`),
        ),
        () => "boundary",
      ),
    )
    expect(textOf(tree)).toBe("missing 2")
    const only = yield* renderTree(
      ErrorBoundary(
        recover(h.div(Dies()), () => h.p("fallback")),
        () => "boundary",
      ),
    )
    expect(textOf(only)).toBe("boundary")
  }).pipe(Effect.scoped),
)

it.live("an ErrorBoundary's reset builds the failed view again", () =>
  Effect.gen(function* () {
    let tries = 0
    const Flaky = component(function Flaky() {
      return ++tries === 1 ? Effect.die("first try") : Effect.succeed(h.p("ok"))
    })
    const container = document.createElement("div")
    yield* render(
      ErrorBoundary(h.div(Flaky()), ({ cause, reset }) =>
        h.button({ onClick: reset }, `${Cause.squash(cause)}`),
      ),
      container,
    )
    expect(container.textContent).toBe("first try")
    container.querySelector("button")!.click()
    expect(container.textContent).toBe("ok")
    expect(tries).toBe(2)
  }).pipe(Effect.scoped),
)

it.live("a failure after the view was built switches to the fallback", () =>
  Effect.gen(function* () {
    const container = document.createElement("div")
    const open = signal(false)
    yield* render(
      h.main(
        recover(
          h.div(h.p("shown"), Show({ when: open, children: Note({ id: 3 }) })),
          (error) => h.p(`missing ${error.id}`),
        ),
      ),
      container,
    )
    expect(container.textContent).toBe("shown")
    open.set(true)
    yield* Effect.promise(() => Promise.resolve())
    expect(container.textContent).toBe("missing 3")
  }).pipe(Effect.scoped),
)

it.effect("the fallback's own failure goes to the recover above it", () =>
  Effect.gen(function* () {
    const tree = yield* renderTree(
      recover(
        recover(Note({ id: 2 }), (error) => Note({ id: error.id + 1 })),
        (error) => h.p(`outer ${error.id}`),
      ),
    )
    expect(textOf(tree)).toBe("outer 3")
  }).pipe(Effect.scoped),
)

/** Type checks only: never called. */
export const refused = (container: HTMLElement) => {
  const failing = h.div(Note({ id: 2 }))
  const errors: Equals<ErrorsOf<typeof failing>, NoteMissing> = true
  // @ts-expect-error: NoteMissing is not handled
  const dom = render(failing, container)
  // @ts-expect-error: NoteMissing is not handled
  const tree = renderTree(failing)
  // @ts-expect-error: NoteMissing is not handled
  const html = renderToString(failing)
  // @ts-expect-error: JSX refuses it too
  const jsx = <main>{failing}</main>
  const root = Route.root({})
  const index = Route.make(root, { path: "/" })
  const router = Layer.build(
    Router.layer({
      root,
      // @ts-expect-error: the page's NoteMissing is not handled
      pages: [Route.page(index, () => h.div(Note({ id: 2 })))],
    }),
  ).pipe(Effect.map(Context.get(Router)))
  const recovered = recover(failing, () => "gone")
  const none: Equals<ErrorsOf<typeof recovered>, never> = true
  return [
    errors,
    dom,
    tree,
    html,
    jsx,
    router,
    none,
    render(recovered, container),
  ]
}

it.effect("recover removes the typed errors from the view", () =>
  Effect.gen(function* () {
    const recovered = recover(h.div(Note({ id: 2 })), () => "gone")
    expect(textOf(yield* renderTree(recovered))).toBe("gone")
  }).pipe(Effect.scoped),
)

it.effect("a routed page renders its recover fallback", () =>
  Effect.gen(function* () {
    const root = Route.root({})
    const index = Route.make(root, { path: "/" })
    const scope = yield* Scope.make()
    const router = yield* Layer.build(
      Router.layer({
        root,
        pages: [
          Route.page(index, () =>
            recover(h.div(Note({ id: 2 })), (error) => h.p(`no ${error.id}`)),
          ),
        ],
      }),
    ).pipe(
      Effect.map(Context.get(Router)),
      Effect.provide([History.layerMemory("/"), Reactivity.layer]),
      Scope.provide(scope),
    )
    const container = document.createElement("div")
    yield* render(RouterView(), container).pipe(
      Effect.provideService(Router, router),
      Scope.provide(scope),
    )
    yield* router.settled
    expect(container.textContent).toBe("no 2")
    yield* Scope.close(scope, Exit.void)
  }),
)

class Titles extends Context.Service<
  Titles,
  { readonly title: Effect.Effect<string, NoteMissing> }
>()("test/Titles") {}

it("View<T, E, R> is in Effect<A, E, R>'s order: errors, then services", () => {
  const Title = component(() =>
    Effect.gen(function* () {
      return h.h1(yield* (yield* Titles).title)
    }),
  )
  const order: Equals<
    ReturnType<typeof Title>,
    View<"h1", NoteMissing, Titles | Scope.Scope>
  > = true
  expect(order).toBe(true)
  const errors: Equals<
    ErrorsOf<View<"h1", NoteMissing, Titles>>,
    NoteMissing
  > = true
  const services: Equals<
    ServicesOf<View<"h1", NoteMissing, Titles>>,
    Titles
  > = true
  expect([errors, services]).toEqual([true, true])
})

/** Type checks only: never called. */
export const slots = (el: HTMLElement) => [
  // @ts-expect-error: the second slot is the errors, which render refuses
  render(null as unknown as View<"h1", NoteMissing, never>, el),
  render(null as unknown as View<"h1", never, Titles>, el),
]
