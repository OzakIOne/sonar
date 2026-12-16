import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { h } from "sigil/dom"
import { Link, Outlet, Route, Router, RouterView } from "sigil/router"
import { role, Scene } from "sigil/test"

/** A users list whose sort and filter stay in every link below it, as kitchen-sink's. */
const root = Route.root()
const homeRoute = Route.make(root, { path: "/" })
const usersRoute = Route.make(root, {
  path: "users",
  search: {
    sortBy: Route.withDefault(Schema.Literals(["name", "email"]), "name"),
    filterBy: Route.withDefault(Schema.String, ""),
  },
  retain: ["sortBy", "filterBy"],
})
const usersIndexRoute = Route.make(usersRoute, { path: "/" })
const userRoute = Route.make(usersRoute, {
  path: "user",
  search: { userId: Route.withDefault(Schema.Int, 0) },
})
const loginRoute = Route.make(root, {
  path: "login",
  beforeLoad: () => Route.redirect(userRoute, { search: { userId: 9 } }),
})

const pages = [
  Route.page(root, () =>
    h.div(
      h.nav(
        Link({ to: homeRoute, children: "Home" }),
        Link({ to: usersRoute, children: "Users" }),
      ),
      Outlet(),
    ),
  ),
  Route.page(homeRoute, () => h.p("home")),
  Route.page(usersRoute, () =>
    h.div(
      Link({ to: userRoute, search: { userId: 1 }, children: "Ada" }),
      // Sets a retained field: its own value wins.
      Link({
        to: userRoute,
        search: { userId: 2, sortBy: "name" },
        children: "Bob by name",
      }),
      Outlet(),
    ),
  ),
  Route.page(usersIndexRoute, () => h.p("pick a user")),
  Route.page(userRoute, (match) => h.p(() => `user ${match.search().userId}`)),
  Route.page(loginRoute, () => h.p("login")),
]

const app = (url: string) =>
  Scene.make(RouterView(), { url, layers: [Router.layer({ root, pages })] })

it.effect(
  "retain keeps the listed search fields in links, navigate and redirects below the route",
  () =>
    Effect.gen(function* () {
      const scene = yield* app("/users?sortBy=email&filterBy=a")
      yield* scene
        .expect(role("link", { name: "Ada" }))
        .toHaveAttribute("href", "/users/user?sortBy=email&filterBy=a&userId=1")
      yield* scene
        .expect(role("link", { name: "Bob by name" }))
        .toHaveAttribute("href", "/users/user?filterBy=a&userId=2")
      yield* scene.click(role("link", { name: "Ada" }))
      yield* scene.expectUrl("/users/user?sortBy=email&filterBy=a&userId=1")
      // The users link keeps them too, from a page below.
      yield* scene
        .expect(role("link", { name: "Users" }))
        .toHaveAttribute("href", "/users?sortBy=email&filterBy=a")
      const router = yield* scene.run(Effect.service(Router))
      yield* scene.run(router.navigate(userRoute, { search: { userId: 3 } }))
      yield* scene.expectUrl("/users/user?sortBy=email&filterBy=a&userId=3")
      yield* scene.run(router.navigate(loginRoute))
      yield* scene.expectUrl("/users/user?sortBy=email&filterBy=a&userId=9")
      // Outside the route there is nothing to keep; route.href never reads the URL shown.
      yield* scene.click(role("link", { name: "Home" }))
      yield* scene
        .expect(role("link", { name: "Users" }))
        .toHaveAttribute("href", "/users")
      yield* scene.expectUrl("/")
    }).pipe(Effect.scoped),
)
