import { it } from "@effect/vitest"
import { Effect } from "effect"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { Link, Outlet, Route, Router, RouterView } from "sigil/router"
import { role, Scene } from "sigil/test"

/** A layout with a scrolling sidebar that stays, and two pages. */
const root = Route.root()
const listRoute = Route.make(root, { path: "/" })
const aboutRoute = Route.make(root, { path: "about" })

const pages = [
  Route.page(root, () =>
    h.div(
      h.nav(
        { "data-scroll-restoration-id": "sidebar" },
        Link({ to: aboutRoute, children: "About" }),
        Link({ to: aboutRoute, resetScroll: false, children: "About here" }),
        Link({ to: listRoute, children: "List" }),
      ),
      Outlet(),
    ),
  ),
  Route.page(listRoute, () => h.p("list")),
  Route.page(aboutRoute, () => h.p("about")),
]

const app = () =>
  Scene.make(RouterView(), {
    url: "/",
    layers: [Router.layer({ root, pages })],
  })

const sidebar = () =>
  document.querySelector<HTMLElement>("[data-scroll-restoration-id=sidebar]")!

it.effect(
  "Back puts the window and each element with a scroll restoration id where they were; a push goes to the top",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      window.scrollTo(0, 400)
      sidebar().scrollTop = 120
      yield* scene.click(role("link", { name: "About" }))
      yield* scene.expectUrl("/about")
      expect(window.scrollY).toBe(0)
      sidebar().scrollTop = 0
      window.scrollTo(0, 50)
      const router = yield* scene.run(Effect.service(Router))
      yield* scene.run(router.back)
      yield* scene.expectUrl("/")
      expect(window.scrollY).toBe(400)
      expect(sidebar().scrollTop).toBe(120)
    }).pipe(Effect.scoped),
)

it.effect("resetScroll: false keeps the window's scroll on a push", () =>
  Effect.gen(function* () {
    const scene = yield* app()
    window.scrollTo(0, 300)
    yield* scene.click(role("link", { name: "About here" }))
    yield* scene.expectUrl("/about")
    expect(window.scrollY).toBe(300)
    // The next push resets again.
    yield* scene.click(role("link", { name: "List" }))
    expect(window.scrollY).toBe(0)
    const router = yield* scene.run(Effect.service(Router))
    window.scrollTo(0, 200)
    yield* scene.run(router.navigate(aboutRoute, { resetScroll: false }))
    yield* scene.expectUrl("/about")
    expect(window.scrollY).toBe(200)
  }).pipe(Effect.scoped),
)
