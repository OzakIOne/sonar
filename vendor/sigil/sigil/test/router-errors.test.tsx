import { it } from "@effect/vitest"
import { Cause, Data, Effect } from "effect"
import { h } from "sigil/dom"
import { ErrorBoundary } from "sigil/render"
import { Outlet, Route, Router, RouterView } from "sigil/router"
import { role, Scene, text } from "sigil/test"

class Offline extends Data.TaggedError("Offline")<{
  readonly retryIn: number
}> {}
class Forbidden extends Data.TaggedError("Forbidden")<{
  readonly who: string
}> {}

let attempts = 0

const root = Route.root<{ readonly user: string }>({
  errorComponent: ({ cause }) =>
    h.p(
      { role: "alert" },
      Cause.hasDies(cause) ? "app: a bug" : "app: unhandled failure",
    ),
})
const homeRoute = Route.make(root, { path: "/" })
/** Fails with a typed error the first time, then loads. */
const feedRoute = Route.make(root, {
  path: "feed",
  loader: () =>
    Effect.suspend(() =>
      ++attempts === 1
        ? Effect.fail(new Offline({ retryIn: 3 }))
        : Effect.succeed(["one", "two"]),
    ),
})
const buggyRoute = Route.make(root, {
  path: "buggy",
  loader: () => Effect.die("bug in the loader"),
})
const unhandledRoute = Route.make(root, {
  path: "unhandled",
  loader: () => Effect.fail(new Offline({ retryIn: 1 })),
})
/** A guard with no page: its typed failure is shown by the page below, typed with it. */
const staffRoute = Route.make(root, {
  id: "staff",
  beforeLoad: ({ context }) =>
    Effect.fail(new Forbidden({ who: String(context.user) })),
})
const reportsRoute = Route.make(staffRoute, {
  path: "reports",
  loader: () => Effect.succeed("reports"),
})
/** A layout without page whose loader fails: the page below shows it. */
const teamRoute = Route.make(root, {
  path: "team",
  loader: () => Effect.fail(new Offline({ retryIn: 9 })),
})
const membersRoute = Route.make(teamRoute, { path: "members" })
/** A layout that keeps its pages' defects inside it. */
const sectionRoute = Route.make(root, { path: "section" })
const brokenRoute = Route.make(sectionRoute, { path: "broken" })

const pages = [
  Route.page(root, () => h.div(h.h1("App"), Outlet())),
  Route.page(homeRoute, () => h.p("home")),
  Route.page(feedRoute, (match) => h.p(() => match.data().join(", ")), {
    // `error` is `Offline`: its fields are typed.
    error: ({ error, reset }) =>
      h.button({ onClick: reset }, `offline, retry in ${error.retryIn}s`),
  }),
  Route.page(buggyRoute, () => h.p("never"), {
    error: () => h.p("never: a defect is not a typed failure"),
  }),
  Route.page(unhandledRoute, () => h.p("never")),
  Route.page(reportsRoute, (match) => h.p(match.data()), {
    // A parent's failures are the page's too.
    error: ({ error }) =>
      h.p(
        { role: "alert" },
        error._tag === "Forbidden" ? `${error.who} may not` : "other",
      ),
  }),
  Route.page(membersRoute, () => h.p("members"), {
    error: ({ error }) =>
      h.p({ role: "alert" }, `team offline ${error.retryIn}`),
  }),
  Route.page(sectionRoute, () =>
    h.section(
      h.h2("Section"),
      ErrorBoundary(Outlet(), () => h.p({ role: "alert" }, "section: a bug")),
    ),
  ),
  Route.page(brokenRoute, () => Effect.die("page broke")),
]

const app = (url: string) =>
  Scene.make(RouterView(), {
    url,
    layers: [Router.layer({ root, pages, context: { user: "ada" } })],
  })

/** The app at `url`, its shell drawn: failures show inside it. */
const shown = (url: string) =>
  Effect.tap(
    app(url),
    (scene) => scene.expect(role("heading", { name: "App" })).toBeVisible,
  )

it.effect(
  "a typed loader failure shows the page's error, typed; reset loads again",
  () =>
    Effect.gen(function* () {
      attempts = 0
      const scene = yield* app("/feed")
      yield* scene.expect(role("heading", { name: "App" })).toBeVisible
      yield* scene.click(role("button", { name: "offline, retry in 3s" }))
      yield* scene.expect(text("one, two")).toBeVisible
    }).pipe(Effect.scoped),
)

it.effect(
  "a defect goes to the root's errorComponent, not the page's error",
  () =>
    Effect.gen(function* () {
      const scene = yield* shown("/")
      yield* scene
        .navigate("/buggy")
        .pipe(scene.expectFailure("bug in the loader"))
      yield* scene.expect(role("alert")).toHaveText("app: a bug")
    }).pipe(Effect.scoped),
)

it.effect(
  "a typed failure of a page without error goes to the root's errorComponent",
  () =>
    Effect.gen(function* () {
      const scene = yield* shown("/unhandled")
      yield* scene.expect(role("alert")).toHaveText("app: unhandled failure")
    }).pipe(Effect.scoped),
)

it.effect(
  "a beforeLoad failure of a route without page is shown by the page below, inside the layouts above",
  () =>
    Effect.gen(function* () {
      const scene = yield* shown("/reports")
      yield* scene.expect(role("alert")).toHaveText("ada may not")
    }).pipe(Effect.scoped),
)

it.effect(
  "a page body that dies shows the nearest ErrorBoundary, inside its layout",
  () =>
    Effect.gen(function* () {
      const scene = yield* shown("/section/broken")
      yield* scene.expect(role("heading", { name: "Section" })).toBeVisible
      yield* scene.expect(role("alert")).toHaveText("section: a bug")
    }).pipe(Effect.scoped),
)

it.effect(
  "a loader failure of a route without page is shown by the page below",
  () =>
    Effect.gen(function* () {
      const scene = yield* shown("/team/members")
      yield* scene.expect(role("alert")).toHaveText("team offline 9")
      yield* scene.expect(text("members")).toBeAbsent
    }).pipe(Effect.scoped),
)
