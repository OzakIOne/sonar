import { it } from "@effect/vitest"
import { Context, Effect, Layer, type Scope } from "effect"
import type { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { component } from "sigil/render"
import { type History, Outlet, Route, Router, RouterView } from "sigil/router"
import { role, Scene, text } from "sigil/test"

/**
 * A route's fallbacks (pending, not found, error) may read app services like
 * pages do: their services join the route's, `Router.layer` requires them,
 * and they run with the services it was given.
 */

class Locale extends Context.Service<
  Locale,
  { readonly greet: (what: string) => string }
>()("test/Locale") {}

const german = Layer.succeed(
  Locale,
  Locale.of({ greet: (what) => `de: ${what}` }),
)

const NotFound = component(function NotFound() {
  return Effect.gen(function* () {
    const locale = yield* Locale
    const router = yield* Router
    return h.p(
      { role: "alert" },
      () => `${locale.greet("nicht gefunden")} ${router.location().pathname}`,
    )
  })
})

const Failed = component(function Failed(props: {
  readonly reset: () => void
}) {
  return Effect.gen(function* () {
    const locale = yield* Locale
    return h.button({ onClick: props.reset }, locale.greet("Fehler"))
  })
})

const Pending = component(function Pending() {
  return Effect.gen(function* () {
    const locale = yield* Locale
    return h.p(locale.greet("lädt"))
  })
})

const root = Route.root({
  notFoundComponent: NotFound,
  errorComponent: ({ reset }) => Failed({ reset }),
})
const homeRoute = Route.make(root, { path: "/" })
const missingRoute = Route.make(root, {
  path: "missing",
  loader: () => Effect.fail(Route.notFound()),
})
const buggyRoute = Route.make(root, {
  path: "buggy",
  loader: () => Effect.die("bug in the loader"),
})
const slowRoute = Route.make(root, {
  path: "slow",
  loader: () => Effect.as(Effect.sleep("5 seconds"), "slow loaded"),
  pendingComponent: Pending,
})

const pages = [
  Route.page(root, () => h.main(h.h1("App"), Outlet())),
  Route.page(homeRoute, () => h.p("home")),
  Route.page(missingRoute, () => h.p("never")),
  Route.page(buggyRoute, () => h.p("never")),
  Route.page(slowRoute, (match) => h.p(match.data)),
]

const app = (url: string) =>
  Scene.make(RouterView(), {
    url,
    layers: [german, Router.layer({ root, pages })],
  })

type Needs<E> = E extends Effect.Effect<unknown, unknown, infer R> ? R : never
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false

it("Router.layer requires the services of the routes' fallbacks", () => {
  const program = Layer.build(Router.layer({ root, pages }))
  const needs: Equals<
    Needs<typeof program>,
    Locale | History | Reactivity.Reactivity | Scope.Scope
  > = true
  expect(needs).toBe(true)
})

it.effect(
  "an unmatched URL shows the notFoundComponent, which reads Locale",
  () =>
    Effect.gen(function* () {
      const scene = yield* app("/nowhere")
      yield* scene.expect(role("heading", { name: "App" })).toBeVisible
      yield* scene
        .expect(role("alert"))
        .toHaveText("de: nicht gefunden /nowhere")
    }).pipe(Effect.scoped),
)

it.effect("a loader's Route.notFound() shows it too", () =>
  Effect.gen(function* () {
    const scene = yield* app("/")
    yield* scene.navigate("/missing")
    yield* scene.expect(role("alert")).toHaveText("de: nicht gefunden /missing")
  }).pipe(Effect.scoped),
)

it.effect(
  "a defect shows the root's errorComponent, which reads Locale; reset reruns",
  () =>
    Effect.gen(function* () {
      const scene = yield* app("/")
      yield* scene
        .navigate("/buggy")
        .pipe(scene.expectFailure("bug in the loader"))
      yield* scene.expect(role("button", { name: "de: Fehler" })).toBeVisible
      yield* scene
        .click(role("button", { name: "de: Fehler" }))
        .pipe(scene.expectFailure("bug in the loader"))
      yield* scene.expect(role("button", { name: "de: Fehler" })).toBeVisible
    }).pipe(Effect.scoped),
)

it.effect("a slow load shows the pendingComponent, which reads Locale", () =>
  Effect.gen(function* () {
    const scene = yield* app("/")
    yield* scene.navigate("/slow", { until: "pending" })
    yield* scene.advance("1 second")
    yield* scene.expect(text("de: lädt")).toBeVisible
    yield* scene.settle
    yield* scene.expect(text("slow loaded")).toBeVisible
  }).pipe(Effect.scoped),
)

it.effect(
  "a server render shows the notFoundComponent with the services it was given",
  () =>
    Effect.gen(function* () {
      const page = yield* Scene.renderPage(
        "/nowhere",
        { root, pages },
        { layers: [german] },
      )
      expect(page.status).toBe(404)
      expect(page.html).toContain("de: nicht gefunden /nowhere")
    }),
)
