import { Context, Effect, Layer, Schema, type Scope } from "effect"
import {
  report,
  SigilError,
  SIGIL_NO_ROUTER,
  SIGIL_UNCHECKED_LOADER,
} from "sigil/diagnostics"
import { Reactivity } from "effect/reactivity"
import { describe, expect, it } from "vitest"
import { h, render, renderUnsafe } from "sigil/dom"
import { component } from "sigil/render"
import { History, Link, Route, Router, RouterView } from "sigil/router"

/** True when `A` and `B` are the same type. */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false
type Needs<E> = E extends Effect.Effect<unknown, unknown, infer R> ? R : never

class Notes extends Context.Service<Notes, { readonly title: string }>()(
  "test/Notes",
) {}

const rootRoute = Route.root()
const indexRoute = Route.make(rootRoute, { path: "/" })
const noteRoute = Route.make(rootRoute, {
  path: "notes/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) => Effect.succeed({ title: `Note ${params.id}` }),
})

/** The common mistakes measured in docs/dx.md: caught by tsc, or an error that names the fix. */
describe("mistakes", () => {
  it("a missing service is a type error at render", () => {
    const Title = component(() =>
      Notes.use((notes) => Effect.succeed(h.h1(notes.title))),
    )
    const program = render(h.main(Title()), document.createElement("div"))
    const needs: Equals<Needs<typeof program>, Notes | Scope.Scope> = true
    const withNotes = program.pipe(Effect.provideService(Notes, { title: "a" }))
    const provided: Equals<Needs<typeof withNotes>, Scope.Scope> = true
    void needs
    void provided
    // @ts-expect-error renderUnsafe cannot provide Notes
    void (() => renderUnsafe(Title(), document.createElement("div")))
  })

  it("a page reads only its own route's data", () => {
    const page = Route.page(noteRoute, (match) =>
      h.h1(() => match.data().title),
    )
    // @ts-expect-error the index route has no data with a title
    Route.page(indexRoute, (match) => h.h1(() => match.data().title))
    // @ts-expect-error a note's id is a number
    Route.page(noteRoute, (match) => h.p(match.params.id.toUpperCase()))
    void page
  })

  it("a loader's or page's missing service is a type error at Router.layer", () => {
    const route = Route.make(rootRoute, {
      path: "titles",
      loader: () => Notes.use((notes) => Effect.succeed(notes.title)),
    })
    const program = Layer.build(
      Router.layer({
        root: rootRoute,
        pages: [Route.page(route, (match) => h.p(match.data))],
      }),
    ).pipe(Effect.map(Context.get(Router)))
    const needs: Equals<
      Needs<typeof program>,
      Notes | History | Reactivity.Reactivity | Scope.Scope
    > = true
    void needs
  })

  it("a route that loads data needs a page, or its services go unchecked", () => {
    const root = Route.root()
    Route.make(root, {
      path: "x",
      loader: () => Effect.succeed(1),
    })
    expect(() =>
      Effect.runSync(
        Effect.scoped(
          Layer.build(Router.layer({ root, pages: [] })).pipe(
            Effect.map(Context.get(Router)),
            Effect.provide([History.layerMemory("/"), Reactivity.layer]),
          ),
        ),
      ),
    ).toThrow(report(SIGIL_UNCHECKED_LOADER, 'Router.layer, route "/x"'))
  })

  it("a missing Router is a type error at render; a Link outside one names the fix", () => {
    const Page = component(() =>
      Effect.gen(function* () {
        const router = yield* Router
        return h.p(() => router.location().pathname)
      }),
    )
    const program = render(
      h.main(RouterView(), Page()),
      document.createElement("div"),
    )
    const needs: Equals<Needs<typeof program>, Router | Scope.Scope> = true
    void needs
    expect(() =>
      Effect.runSync(
        Effect.scoped(
          render(
            Link({ to: rootRoute, children: "home" }),
            document.createElement("div"),
          ),
        ),
      ),
    ).toThrow(report(SIGIL_NO_ROUTER, "Link"))
  })
})

describe("SigilError", () => {
  it("is a tagged error: a defect sigil throws is caught by its tag in Effect", () => {
    const thrown = Effect.runSync(
      Effect.scoped(
        render(
          Link({ to: rootRoute, children: "home" }),
          document.createElement("div"),
        ),
      ).pipe(
        Effect.catchDefect((defect) => Effect.fail(defect as SigilError)),
        Effect.catchTag("SigilError", (error) =>
          Effect.succeed(`${error._tag} ${error.code}`),
        ),
      ),
    )
    expect(thrown).toBe("SigilError SIGIL_NO_ROUTER")
    const error = new SigilError(SIGIL_NO_ROUTER, "Link")
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe(report(SIGIL_NO_ROUTER, "Link"))
  })
})
