import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { Link, Outlet, Route, Router, RouterView } from "sigil/router"
import { role, Scene } from "sigil/test"

/** A dashboard with an exact "Summary" tab, a slow "Invoices" tab, and a filter in the search. */
const root = Route.root()
const dashboardRoute = Route.make(root, {
  path: "/",
  search: {
    show: Route.withDefault(Schema.Literals(["all", "active"]), "all"),
  },
})
const summaryRoute = Route.make(dashboardRoute, { path: "/" })
const invoicesRoute = Route.make(dashboardRoute, {
  path: "invoices",
  loader: () => Effect.as(Effect.sleep(500), ["#1"]),
})

const pages = [
  Route.page(dashboardRoute, () =>
    h.div(
      h.nav(
        Link({ to: summaryRoute, exact: true, children: "Summary" }),
        Link({ to: invoicesRoute, children: "Invoices" }),
        Link({ to: summaryRoute, search: { show: "all" }, children: "All" }),
        Link({
          to: summaryRoute,
          search: { show: "active" },
          children: "Active",
        }),
      ),
      Outlet(),
    ),
  ),
  Route.page(summaryRoute, () => h.p("summary")),
  Route.page(invoicesRoute, (match) => h.p(() => match.data().join(", "))),
]

const app = () =>
  Scene.make(RouterView(), {
    url: "/",
    layers: [Router.layer({ root, pages })],
  })

const status = (name: string) =>
  [...document.querySelectorAll("a")]
    .find((a) => a.textContent === name)!
    .getAttribute("data-status")

it.effect(
  "a navigation with nothing to load commits in the same tick as the URL: no frame shows the link pending",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      const router = yield* scene.run(Effect.service(Router))
      const seen = yield* scene.run(
        Effect.sync(() => {
          ;[...document.querySelectorAll("a")]
            .find((a) => a.textContent === "Active")!
            .click()
          // Read before any task runs: what the next frame paints.
          return {
            url: router.location().href,
            active: status("Active"),
            all: status("All"),
          }
        }),
      )
      expect(seen).toEqual({
        url: "/?show=active",
        active: "active",
        all: null,
      })
    }).pipe(Effect.scoped),
)

it.effect(
  "the status follows the URL while the next page loads: the old tab is no longer active",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      yield* scene
        .expect(role("link", { name: "Summary" }))
        .toHaveAttribute("data-status", "active")
      yield* scene.click(role("link", { name: "Invoices" }), {
        until: "pending",
      })
      yield* scene
        .expect(role("link", { name: "Invoices" }))
        .toHaveAttribute("data-status", "pending")
      yield* scene
        .expect(role("link", { name: "Summary" }))
        .toHaveAttribute("data-status", null)
      // The page shown is still the summary: aria-current stays with it.
      yield* scene
        .expect(role("link", { name: "Summary" }))
        .toHaveAttribute("aria-current", "page")
      yield* scene.advance(500)
      yield* scene
        .expect(role("link", { name: "Invoices" }))
        .toHaveAttribute("data-status", "active")
    }).pipe(Effect.scoped),
)
