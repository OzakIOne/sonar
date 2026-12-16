import {
  Cause,
  Context,
  Data,
  DateTime,
  Effect,
  Exit,
  Latch,
  Layer,
  Option,
  Schema,
  Scope,
} from "effect"
import { Reactivity } from "effect/reactivity"
import { TestClock } from "effect/testing"
import { it } from "@effect/vitest"
import { afterEach, describe, expect, expectTypeOf } from "vitest"
import { h, render } from "sigil/dom"
import { component, For, provideService } from "sigil/render"
import { useMachine, valueMachine } from "sigil/machine"
import { History, Link, Outlet, Route, Router, RouterView } from "sigil/router"
import { label, role, Scene, text } from "sigil/test"

/** The router's default `preloadDelay`. */
const preloadDelay = 50

const calls: Record<string, number> = {}
const count = (name: string) => {
  calls[name] = (calls[name] ?? 0) + 1
}
const interrupted: Array<string> = []

const rootRoute = Route.root<{ readonly user: string | undefined }>({
  notFoundComponent: () => <p>nothing here</p>,
  pendingComponent: () => <p>loading…</p>,
})

export const indexRoute = Route.make(rootRoute, { path: "/" })

const postsRoute = Route.make(rootRoute, {
  path: "posts",
  loader: () =>
    Effect.sync(() => {
      count("posts")
      return ["first", "second"]
    }),
})

export const postsIndexRoute = Route.make(postsRoute, { path: "/" })

const postRoute = Route.make(postsRoute, {
  path: ":id",
  params: { id: Schema.FiniteFromString },
  loader: Effect.fnUntraced(function* ({ params }) {
    count(`post ${params.id}`)
    yield* Effect.sleep(params.id === 99 ? 200 : 5).pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => interrupted.push(`post ${params.id}`)),
      ),
    )
    return { title: `Post ${params.id}` }
  }),
})

const searchRoute = Route.make(rootRoute, {
  path: "search",
  search: {
    q: Schema.optional(Schema.String),
    page: Route.withDefault(Schema.Int, 1),
  },
})

export const adminRoute = Route.make(rootRoute, {
  path: "admin",
  beforeLoad: ({ context }) =>
    context.user === undefined
      ? Effect.fail(Route.redirect(loginRoute))
      : Effect.succeed({ user: context.user }),
})

const loginRoute = Route.make(rootRoute, { path: "login" })

/** An old URL: it sends the user to the search page, with typed search values. */
const findRoute = Route.make(rootRoute, {
  path: "find",
  beforeLoad: () =>
    Effect.fail(
      Route.redirect(searchRoute, { search: { q: "moved", page: 2 } }),
    ),
})

const slowRoute = Route.make(rootRoute, {
  path: "slow",
  pendingMs: 20,
  pendingMinMs: 30,
  loader: () => Effect.sleep(60).pipe(Effect.as("done")),
})

const pages = [
  Route.page(rootRoute, () => (
    <div>
      <nav>shell</nav>
      <Outlet />
    </div>
  )),
  Route.page(indexRoute, () => <p>home</p>),
  Route.page(postsRoute, (posts) => (
    <section>
      <ul>{() => posts.data().join(",")}</ul>
      <Outlet />
    </section>
  )),
  Route.page(postsIndexRoute, () => <p>pick one</p>),
  Route.page(postRoute, (post) => <h1>{() => post.data().title}</h1>),
  Route.page(searchRoute, (match) => (
    <div>
      <p>{() => `q=${match.search().q ?? ""} page=${match.search().page}`}</p>
      <button
        onClick={() => match.setSearch({ page: match.search().page + 1 })}
      >
        next
      </button>
    </div>
  )),
  Route.page(adminRoute, () => <p>admin</p>),
  Route.page(loginRoute, () => <p>login</p>),
  Route.page(findRoute, () => <p>never</p>),
  Route.page(slowRoute, (slow) => <p>{() => slow.data()}</p>),
] as const

const setup = (url: string, user?: string) => {
  const scope = Scope.makeUnsafe()
  const container = document.createElement("div")
  const { router, history } = Effect.runSync(
    Effect.gen(function* () {
      const router = yield* Layer.build(
        Router.layer({
          root: rootRoute,
          pages,
          context: { user },
        }),
      ).pipe(Effect.map(Context.get(Router)))
      yield* render(RouterView(), container).pipe(
        Effect.provideService(Router, router),
      )
      return { router, history: yield* History }
    }).pipe(
      Effect.provide([History.layerMemory(url), Reactivity.layer]),
      Scope.provide(scope),
    ),
  )
  cleanups.push(() => Effect.runSync(Scope.close(scope, Exit.void)))
  return { router, history, container, settled: router.settled }
}

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  for (const key of Object.keys(calls)) delete calls[key]
  interrupted.length = 0
})

/** The router's app at `url`, as a user sees it. */
const app = (url: string, user?: string) =>
  Scene.make(RouterView(), {
    url,
    layers: [Router.layer({ root: rootRoute, pages, context: { user } })],
  })

describe("router", () => {
  it.effect("renders nested layouts with their loader data", () =>
    Effect.gen(function* () {
      const scene = yield* app("/posts/1")
      expect(scene.root.textContent).toBe("shellfirst,secondPost 1")
    }).pipe(Effect.scoped),
  )

  it.effect("keeps a layout's match and data when only the child changes", () =>
    Effect.gen(function* () {
      const scene = yield* app("/posts/1")
      yield* scene.expect(role("heading")).toHaveText("Post 1")
      const list = scene.root.querySelector("ul")
      yield* scene.navigate(postRoute.href({ params: { id: 2 } }))
      yield* scene.expect(role("heading")).toHaveText("Post 2")
      expect(scene.root.querySelector("ul")).toBe(list)
      expect(calls["posts"]).toBe(1)
    }).pipe(Effect.scoped),
  )

  it.effect("redirects from beforeLoad", () =>
    Effect.gen(function* () {
      const scene = yield* app("/admin")
      yield* scene.expectUrl("/login")
      yield* scene.expect(text("login")).toBeVisible
    }).pipe(Effect.scoped),
  )

  it.effect("a redirect prints its route's params and search", () =>
    Effect.gen(function* () {
      const scene = yield* app("/find")
      yield* scene.expectUrl("/search?q=moved&page=2")
      yield* scene.expect(text(/^q=/)).toHaveText("q=moved page=2")
    }).pipe(Effect.scoped),
  )

  it.effect("setSearch changes the fields it is given and keeps the rest", () =>
    Effect.gen(function* () {
      const scene = yield* app("/search?q=cats&page=3")
      yield* scene.click(role("button", { name: "next" }))
      yield* scene.expectUrl("/search?q=cats&page=4")
      yield* scene.expect(text(/^q=/)).toHaveText("q=cats page=4")
    }).pipe(Effect.scoped),
  )

  it.effect(
    "a loaderDeps change keeps the page and updates its data in place",
    () =>
      Effect.gen(function* () {
        let bodies = 0
        const root = Route.root()
        const find = Route.make(root, {
          path: "find",
          search: { q: Route.withDefault(Schema.String, "") },
          loaderDeps: ({ search }) => ({ q: search.q }),
          loader: ({ deps }) => Effect.succeed(`results for "${deps.q}"`),
        })
        const scene = yield* Scene.make(RouterView(), {
          url: "/find",
          layers: [
            Router.layer({
              root,
              pages: [
                Route.page(find, (match) => {
                  bodies++
                  return (
                    <section>
                      <input
                        aria-label="Query"
                        value={() => match.search().q}
                        onInput={(event) =>
                          match.setSearch(
                            { q: (event.target as HTMLInputElement).value },
                            { replace: true },
                          )
                        }
                      />
                      <p>{() => match.data()}</p>
                    </section>
                  )
                }),
              ],
            }),
          ],
        })
        const input = scene.root.querySelector("input")
        yield* scene.type(label("Query"), "ab")
        yield* scene.expect(text(/^results/)).toHaveText('results for "ab"')
        yield* scene.expect(label("Query")).toBeFocused
        expect(scene.root.querySelector("input")).toBe(input)
        expect(bodies).toBe(1)
      }).pipe(Effect.scoped),
  )

  it.effect(
    "beforeLoad gets the location, so a redirect can come back to it",
    () =>
      Effect.gen(function* () {
        const root = Route.root({
          notFoundComponent: component(function Missing() {
            return Effect.gen(function* () {
              const router = yield* Router
              return h.p(() => `no page at ${router.location().pathname}`)
            })
          }),
        })
        const login = Route.make(root, {
          path: "login",
          search: { back: Route.withDefault(Schema.String, "/") },
        })
        const secret = Route.make(root, {
          path: "secret/:id",
          params: { id: Schema.FiniteFromString },
          beforeLoad: ({ location }) =>
            Effect.fail(
              Route.redirect(login, { search: { back: location.href } }),
            ),
        })
        const scene = yield* Scene.make(RouterView(), {
          url: "/secret/4?x=1",
          layers: [
            Router.layer({
              root,
              pages: [
                Route.page(login, (match) =>
                  h.p(() => `back to ${match.search().back}`),
                ),
                Route.page(secret, () => h.p("secret")),
              ],
            }),
          ],
        })
        yield* scene
          .expect(text(/^back to/))
          .toHaveText("back to /secret/4?x=1")
        yield* scene.navigate("/nowhere")
        yield* scene.expect(text(/^no page/)).toHaveText("no page at /nowhere")
      }).pipe(Effect.scoped),
  )

  it.effect(
    "match.project updates a renamed row in place in a keyed list",
    () =>
      Effect.gen(function* () {
        const key = Route.keys<{ rows: void }>()
        let names = ["ann", "bob"]
        const root = Route.root()
        const list = Route.make(root, {
          path: "list",
          loader: () =>
            Effect.sync(() => names.map((name, id) => ({ id, name }))),
          reactivityKeys: () => [key("rows")],
        })
        const scene = yield* Scene.make(RouterView(), {
          url: "/list",
          layers: [
            Router.layer({
              root,
              pages: [
                Route.page(list, (match) => {
                  const rows = match.project()
                  return (
                    <ul>
                      <For each={rows} key={(row) => row.id}>
                        {(row) => <li>{() => row.name}</li>}
                      </For>
                    </ul>
                  )
                }),
              ],
            }),
          ],
        })
        yield* scene.expect(role("listitem")).toHaveTexts(["ann", "bob"])
        const first = scene.root.querySelector("li")
        names = ["ada", "bob"]
        yield* scene.run(Reactivity.invalidate([key("rows")]))
        yield* scene.expect(role("listitem")).toHaveTexts(["ada", "bob"])
        expect(scene.root.querySelector("li")).toBe(first)
      }).pipe(Effect.scoped),
  )

  it.effect("an optional last path param reads its Schema's default", () =>
    Effect.gen(function* () {
      const root = Route.root({ notFoundComponent: () => <p>nothing</p> })
      const news = Route.make(root, {
        path: "news/:feed?",
        params: {
          feed: Route.withDefault(Schema.Literals(["top", "new"]), "top"),
        },
        loader: ({ params }) => Effect.succeed(params.feed),
      })
      // The param has a default, so `href`, `navigate` and `Link` may leave it out.
      expect(news.href()).toBe("/news")
      expect(news.href({ params: {} })).toBe("/news")
      expect(news.href({ params: { feed: "top" } })).toBe("/news")
      expect(news.href({ params: { feed: "new" } })).toBe("/news/new")
      void Link({ to: news, children: "news" })
      // Decoded, the param always has a value: the page reads it without `undefined`.
      expectTypeOf<Route.MatchHandle<typeof news>["params"]>().toEqualTypeOf<{
        readonly feed: "top" | "new"
      }>()
      const scene = yield* Scene.make(RouterView(), {
        url: "/news",
        layers: [
          Router.layer({
            root,
            pages: [
              Route.page(news, (match) => (
                <p>{() => `feed ${match.data()}`}</p>
              )),
            ],
          }),
        ],
      })
      yield* scene.expect(text(/^feed/)).toHaveText("feed top")
      yield* scene.navigate("/news/new")
      yield* scene.expect(text(/^feed/)).toHaveText("feed new")
      yield* scene.run(Router.use((router) => router.navigate(news)))
      yield* scene.expectUrl("/news")
      yield* scene.expect(text(/^feed/)).toHaveText("feed top")
      yield* scene.navigate("/news/old")
      yield* scene.expect(text("nothing")).toBeVisible
    }).pipe(Effect.scoped),
  )

  it.effect("the root route's loader reloads when its loaderDeps change", () =>
    Effect.gen(function* () {
      const loads: Array<string> = []
      const root = Route.root({
        search: {
          lang: Route.withDefault(Schema.String, "en"),
          q: Route.withDefault(Schema.String, ""),
        },
        loaderDeps: ({ search }) => ({ lang: search.lang }),
        loader: ({ deps }) =>
          Effect.sync(() => {
            loads.push(deps.lang)
            return deps.lang
          }),
      })
      const scene = yield* Scene.make(RouterView(), {
        url: "/",
        layers: [
          Router.layer({
            root,
            pages: [
              Route.page(root, (match) => (
                <main>
                  <p>{() => `lang ${match.data()}`}</p>
                  <button onClick={() => match.setSearch({ lang: "fr" })}>
                    fr
                  </button>
                  <button onClick={() => match.setSearch({ q: "x" })}>q</button>
                </main>
              )),
            ],
          }),
        ],
      })
      yield* scene.click(role("button", { name: "q" }))
      yield* scene.expectUrl("/?q=x")
      expect(loads).toEqual(["en"])
      yield* scene.click(role("button", { name: "fr" }))
      yield* scene.expect(text(/^lang/)).toHaveText("lang fr")
      expect(loads).toEqual(["en", "fr"])
    }).pipe(Effect.scoped),
  )

  it.effect(
    "a layout's setSearch keeps the path and search of the page below it",
    () =>
      Effect.gen(function* () {
        const root = Route.root({
          search: { filter: Route.withDefault(Schema.String, "") },
        })
        const item = Route.make(root, {
          path: "items/:id",
          params: { id: Schema.FiniteFromString },
          search: { tab: Route.withDefault(Schema.String, "info") },
        })
        const scene = yield* Scene.make(RouterView(), {
          url: "/items/1?tab=more",
          layers: [
            Router.layer({
              root,
              pages: [
                Route.page(root, (match) => (
                  <main>
                    <button onClick={() => match.setSearch({ filter: "cats" })}>
                      filter
                    </button>
                    <Outlet />
                  </main>
                )),
                Route.page(item, (match) => (
                  <p>{() => `item ${match.params.id}`}</p>
                )),
              ],
            }),
          ],
        })
        yield* scene.click(role("button", { name: "filter" }))
        yield* scene.expectUrl("/items/1?filter=cats&tab=more")
        yield* scene.expect(text("item 1")).toBeVisible
      }).pipe(Effect.scoped),
  )

  it.live(
    "parse reads a URL from outside as a route with decoded params and search",
    () =>
      Effect.gen(function* () {
        const { container, router, settled } = setup("/")
        yield* settled
        const post = Option.getOrThrow(router.parse("/posts/3#top"))
        expect(post.route).toBe(postRoute)
        expect(post.params).toEqual({ id: 3 })
        expect(post.hash).toBe("top")
        const search = Option.getOrThrow(router.parse("/search?q=cats"))
        expect(search.route).toBe(searchRoute)
        expect(search.search).toEqual({ q: "cats", page: 1 })
        // Unknown paths, params that do not decode and other origins are not the app's.
        expect(Option.isNone(router.parse("/nope"))).toBe(true)
        expect(Option.isNone(router.parse("/posts/abc"))).toBe(true)
        expect(Option.isNone(router.parse("https://evil.test/posts/3"))).toBe(
          true,
        )
        expect(Option.isNone(router.parse("//evil.test/posts/3"))).toBe(true)
        yield* router.navigate(post.route, { ...post })
        yield* settled
        expect(container.querySelector("h1")?.textContent).toBe("Post 3")
      }),
  )

  it.live("the router service has Effects and accessors, no internals", () =>
    Effect.gen(function* () {
      const { router, settled } = setup("/")
      yield* settled
      expect(Object.keys(router).sort()).toEqual([
        "apply",
        "back",
        "cancelPreload",
        "dehydrate",
        "invalidate",
        "location",
        "matches",
        "meta",
        "navigate",
        "notFound",
        "parse",
        "pending",
        "pendingLocation",
        "preload",
        "refresh",
        "settled",
      ])
      expect(
        Effect.isEffect(router.preload(postRoute, { params: { id: 1 } })),
      ).toBe(true)
      expect("printHref" in Route).toBe(false)
      expect("parseSearchValue" in Route).toBe(false)
      expect("stringifySearchValue" in Route).toBe(false)
      expect("make" in Router).toBe(false)
      expect("defaults" in Router).toBe(false)
    }),
  )

  it.effect("passes beforeLoad context down when allowed", () =>
    Effect.gen(function* () {
      const scene = yield* app("/admin", "ann")
      yield* scene.expect(text("admin")).toBeVisible
    }).pipe(Effect.scoped),
  )

  it.effect("decodes search with defaults and drops invalid values", () =>
    Effect.gen(function* () {
      const scene = yield* app("/search?q=cats&page=oops")
      yield* scene.expect(text(/^q=/)).toHaveText("q=cats page=1")
      expect(searchRoute.href({ search: { q: "dogs", page: 1 } })).toBe(
        "/search?q=dogs",
      )
      expect(searchRoute.href({ search: { page: 3 } })).toBe("/search?page=3")
    }).pipe(Effect.scoped),
  )

  it.live("loads a preloaded route once when it is clicked", () =>
    Effect.gen(function* () {
      const { container, router, settled } = setup("/")
      yield* settled
      const link = document.createElement("div")
      container.append(link)
      yield* render(
        provideService(
          Link({ to: postRoute, params: { id: 7 }, children: "seven" }),
          Router,
          router,
        ),
        link,
      ).pipe(Scope.provide(yield* Scope.make()))
      yield* router.preload(postRoute, { params: { id: 7 } })
      yield* Effect.sleep(preloadDelay + 30)
      expect(calls["post 7"]).toBe(1)
      yield* router.navigate(postRoute, { params: { id: 7 } })
      yield* settled
      expect(container.querySelector("h1")?.textContent).toBe("Post 7")
      expect(calls["post 7"]).toBe(1)
    }),
  )

  it.live("interrupts the loader of a navigation that was superseded", () =>
    Effect.gen(function* () {
      const { container, router, settled } = setup("/")
      yield* settled
      yield* router.navigate(postRoute, { params: { id: 99 } })
      yield* Effect.sleep(20)
      yield* router.navigate(postRoute, { params: { id: 3 } })
      yield* settled
      expect(interrupted).toEqual(["post 99"])
      expect(container.querySelector("h1")?.textContent).toBe("Post 3")
    }),
  )

  it.live(
    "a superseded navigation never commits, even when its route was preloaded",
    () =>
      Effect.gen(function* () {
        const { container, router, settled } = setup("/")
        yield* settled
        yield* router.preload(postRoute, { params: { id: 99 } })
        yield* Effect.sleep(preloadDelay + 10)
        yield* router.navigate(postRoute, { params: { id: 99 } })
        yield* Effect.sleep(20)
        yield* router.navigate(postRoute, { params: { id: 3 } })
        yield* settled
        expect(container.querySelector("h1")?.textContent).toBe("Post 3")
        yield* Effect.sleep(250)
        expect(container.querySelector("h1")?.textContent).toBe("Post 3")
      }),
  )

  it.live("shows the pending component after pendingMs, then the page", () =>
    Effect.gen(function* () {
      const { container, router, settled } = setup("/")
      yield* settled
      yield* router.navigate(slowRoute)
      yield* Effect.sleep(5)
      expect(container.textContent).toContain("home")
      yield* Effect.sleep(30)
      expect(container.textContent).toContain("loading…")
      yield* settled
      expect(container.textContent).toContain("done")
    }),
  )

  it.effect("renders the nearest notFound component for an unknown URL", () =>
    Effect.gen(function* () {
      const scene = yield* app("/nope")
      expect(scene.root.textContent).toBe("shellnothing here")
    }).pipe(Effect.scoped),
  )

  it.effect(
    "a param that doesn't decode renders notFound, not a page with NaN",
    () =>
      Effect.gen(function* () {
        const scene = yield* app("/posts/abc")
        expect(scene.root.textContent).toBe("shellnothing here")
      }).pipe(Effect.scoped),
  )

  it("a Link to a route with params requires them", () => {
    // @ts-expect-error `params` is required for /posts/:id
    void Link({ to: postRoute, children: "x" })
    void Link({ to: postRoute, params: { id: 1 }, children: "x" })
    void Link({ to: postsRoute, children: "x" })
  })

  it.effect("a Link follows accessors and matches exact paths and search", () =>
    Effect.gen(function* () {
      const root = Route.root()
      const dashboard = Route.make(root, { path: "dashboard" })
      const invoices = Route.make(dashboard, {
        path: "invoices",
        search: { show: Route.withDefault(Schema.String, "all") },
      })
      const invoice = Route.make(dashboard, {
        path: "invoices/:id",
        params: { id: Schema.FiniteFromString },
        loader: ({ params }) => Effect.succeed(params.id),
      })
      const Nav = component(() =>
        Effect.gen(function* () {
          const next = yield* useMachine(
            valueMachine({
              name: "next",
              schema: Schema.Number,
              initial: 1,
              events: { Next: {} },
              on: { Next: (id) => id + 1 },
            }),
          )
          return (
            <nav>
              <Link to={dashboard}>all</Link>
              <Link to={dashboard} exact>
                home
              </Link>
              <Link to={invoices} search={{ show: "all" }}>
                every
              </Link>
              <Link to={invoices} search={{ show: "paid" }}>
                paid
              </Link>
              <Link
                to={invoices}
                search={(current) => ({ ...current, show: "late" })}
              >
                late
              </Link>
              <Link to={invoice} params={() => ({ id: next.value() })}>
                next
              </Link>
              <button onClick={() => next.send.Next()}>more</button>
            </nav>
          )
        }),
      )
      const scene = yield* Scene.make(RouterView(), {
        url: "/dashboard/invoices?show=paid",
        layers: [
          Router.layer({
            root,
            pages: [
              Route.page(root, () => h.main(Nav(), Outlet())),
              Route.page(invoices, () => <p>invoices</p>),
              Route.page(invoice, (match) => (
                <p>{() => `invoice ${match.data()}`}</p>
              )),
            ],
          }),
        ],
      })
      const link = (name: string) => role("link", { name })
      yield* scene.expect(link("all")).toHaveAttribute("data-status", "active")
      yield* scene.expect(link("home")).toHaveAttribute("data-status", null)
      yield* scene.expect(link("paid")).toHaveAttribute("aria-current", "page")
      yield* scene.expect(link("every")).toHaveAttribute("aria-current", null)
      yield* scene
        .expect(link("late"))
        .toHaveAttribute("href", "/dashboard/invoices?show=late")
      yield* scene
        .expect(link("next"))
        .toHaveAttribute("href", "/dashboard/invoices/1")
      yield* scene.click(role("button", { name: "more" }))
      yield* scene
        .expect(link("next"))
        .toHaveAttribute("href", "/dashboard/invoices/2")
      yield* scene.click(link("next"))
      yield* scene.expect(text("invoice 2")).toBeVisible
      yield* scene.expect(link("next")).toHaveAttribute("data-status", "active")
    }).pipe(Effect.scoped),
  )

  it.live("a Link is pending while the navigation to it loads", () =>
    Effect.gen(function* () {
      const { container, router, settled } = setup("/")
      yield* settled
      const holder = document.createElement("div")
      container.append(holder)
      yield* render(
        provideService(
          Link({ to: slowRoute, children: "slow" }),
          Router,
          router,
        ),
        holder,
      ).pipe(Scope.provide(yield* Scope.make()))
      const status = () =>
        holder.querySelector("a")?.getAttribute("data-status")
      expect(status()).toBe(null)
      holder.querySelector("a")!.click()
      expect(status()).toBe("pending")
      expect(router.pendingLocation()?.pathname).toBe("/slow")
      yield* settled
      expect(status()).toBe("active")
      expect(router.pendingLocation()).toBe(undefined)
    }),
  )

  it.live("marks the active link", () =>
    Effect.gen(function* () {
      const { container, router, settled } = setup("/posts/1")
      yield* settled
      const holder = document.createElement("div")
      container.append(holder)
      yield* render(
        provideService(
          Link({ to: postsRoute, children: "posts" }),
          Router,
          router,
        ),
        holder,
      ).pipe(Scope.provide(yield* Scope.make()))
      expect(holder.querySelector("a")?.getAttribute("data-status")).toBe(
        "active",
      )
      expect(holder.querySelector("a")?.getAttribute("aria-current")).toBe(null)
    }),
  )
})

class Boom extends Data.TaggedError("Boom")<{ readonly reason: string }> {}

describe("router lifetime, errors, links and traces", () => {
  it.live("closing the router Scope interrupts a preload's loader", () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const started = yield* Latch.make(false)
      const root = Route.root()
      const slow = Route.make(root, {
        path: "slow",
        loader: () =>
          Effect.andThen(started.open, Effect.sleep(60)).pipe(
            Effect.andThen(Effect.sync(() => log.push("loaded"))),
            Effect.onInterrupt(() =>
              Effect.sync(() => log.push("interrupted")),
            ),
          ),
      })
      const scope = yield* Scope.make()
      const router = yield* Layer.build(
        Router.layer({
          root,
          pages: [Route.page(slow, () => "slow")],
          defaults: { preloadDelay: 0 },
        }),
      ).pipe(
        Effect.map(Context.get(Router)),
        Effect.provide([History.layerMemory("/"), Reactivity.layer]),
        Scope.provide(scope),
      )
      yield* router.preload(slow)
      yield* started.await
      yield* Scope.close(scope, Exit.void)
      expect(log).toEqual(["interrupted"])
      yield* Effect.sleep(80)
      expect(log).toEqual(["interrupted"])
    }),
  )

  it.effect("a preload waits preloadDelay on the app's Clock", () =>
    Effect.gen(function* () {
      let loads = 0
      const root = Route.root()
      const item = Route.make(root, {
        path: "item",
        loader: () => Effect.sync(() => ++loads),
      })
      const router = yield* Layer.build(
        Router.layer({
          root,
          pages: [Route.page(item, () => "item")],
          defaults: { preloadDelay: 50 },
        }),
      ).pipe(
        Effect.map(Context.get(Router)),
        Effect.provide([History.layerMemory("/"), Reactivity.layer]),
      )
      yield* router.settled
      yield* router.preload(item)
      yield* TestClock.adjust(49)
      expect(loads).toBe(0)
      yield* TestClock.adjust(1)
      expect(loads).toBe(1)
    }).pipe(Effect.scoped),
  )

  it.live(
    "an error component receives the Cause, typed failures apart from defects",
    () =>
      Effect.gen(function* () {
        const root = Route.root({
          errorComponent: ({ cause }) => {
            const error = Cause.findErrorOption(cause)
            return error._tag === "Some"
              ? `failed: ${(error.value as Boom)._tag} ${(error.value as Boom).reason}`
              : Cause.hasDies(cause)
                ? "defect"
                : "other"
          },
        })
        const failing = Route.make(root, {
          path: "failing",
          loader: () => Effect.fail(new Boom({ reason: "no disk" })),
        })
        const dying = Route.make(root, {
          path: "dying",
          loader: () => Effect.die("bug"),
        })
        const container = document.createElement("div")
        const scope = yield* Scope.make()
        const router = yield* Effect.gen(function* () {
          const router = yield* Layer.build(
            Router.layer({
              root,
              pages: [
                Route.page(failing, () => "never"),
                Route.page(dying, () => "never"),
              ],
            }),
          ).pipe(Effect.map(Context.get(Router)))
          yield* render(RouterView(), container).pipe(
            Effect.provideService(Router, router),
          )
          return router
        }).pipe(
          Effect.provide([History.layerMemory("/failing"), Reactivity.layer]),
          Scope.provide(scope),
        )
        yield* router.settled
        expect(container.textContent).toBe("failed: Boom no disk")
        yield* router.navigate(dying)
        yield* router.settled
        expect(container.textContent).toBe("defect")
        yield* Scope.close(scope, Exit.void)
      }),
  )

  it("withDefault takes the decoded value and leaves it out of URLs", () => {
    const root = Route.root()
    const from = DateTime.makeUnsafe("2026-01-01T00:00:00Z")
    const day = Route.make(root, {
      path: "day",
      search: { from: Route.withDefault(Schema.DateTimeUtcFromString, from) },
    })
    expect(day.href({ search: { from } })).toBe("/day")
    expect(
      day.href({
        search: { from: DateTime.makeUnsafe("2026-01-02T00:00:00Z") },
      }),
    ).toBe("/day?from=2026-01-02T00%3A00%3A00.000Z")
    // A URL without it, or with a value that does not decode, reads the default.
    for (const raw of [{}, { from: "not a date" }])
      expect(
        DateTime.formatIso(day.decodeSearch(raw)["from"] as DateTime.Utc),
      ).toBe("2026-01-01T00:00:00.000Z")
  })

  it.live("href encodes params and search with their Schema", () =>
    Effect.gen(function* () {
      const root = Route.root()
      const day = Route.make(root, {
        path: "day/:at",
        params: { at: Schema.DateTimeUtcFromString },
        search: { until: Schema.optional(Schema.DateTimeUtcFromString) },
      })
      const at = DateTime.makeUnsafe("2026-12-11T00:00:00Z")
      const until = DateTime.makeUnsafe("2026-12-12T00:00:00Z")
      const href = day.href({ params: { at }, search: { until } })
      expect(href).toBe(
        "/day/2026-12-11T00%3A00%3A00.000Z?until=2026-12-12T00%3A00%3A00.000Z",
      )
      const container = document.createElement("div")
      const scope = yield* Scope.make()
      const router = yield* Effect.gen(function* () {
        const router = yield* Layer.build(
          Router.layer({
            root,
            pages: [
              Route.page(
                day,
                (match) => () =>
                  `${DateTime.formatIso(match.params.at)} ${match.search().until === undefined ? "none" : DateTime.formatIso(match.search().until!)}`,
              ),
            ],
          }),
        ).pipe(Effect.map(Context.get(Router)))
        yield* render(RouterView(), container).pipe(
          Effect.provideService(Router, router),
        )
        return router
      }).pipe(
        Effect.provide([History.layerMemory(href), Reactivity.layer]),
        Scope.provide(scope),
      )
      yield* router.settled
      expect(container.textContent).toBe(
        "2026-12-11T00:00:00.000Z 2026-12-12T00:00:00.000Z",
      )
      yield* Scope.close(scope, Exit.void)
    }),
  )

  it.live(
    "a navigation is traced: loaders run in spans under sigil.navigate",
    () =>
      Effect.gen(function* () {
        const spans: Array<string> = []
        const root = Route.root()
        const traced = Route.make(root, {
          path: "traced",
          loader: Effect.fnUntraced(function* () {
            const span = yield* Effect.currentSpan
            const parent =
              span.parent._tag === "Some" ? span.parent.value : undefined
            spans.push(
              span.name,
              parent?._tag === "Span" ? parent.name : "none",
            )
          }),
        })
        const scope = yield* Scope.make()
        const router = yield* Layer.build(
          Router.layer({
            root,
            pages: [Route.page(traced, () => "traced")],
          }),
        ).pipe(
          Effect.map(Context.get(Router)),
          Effect.provide([History.layerMemory("/traced"), Reactivity.layer]),
          Scope.provide(scope),
        )
        yield* router.settled
        expect(spans).toEqual(["sigil.loader", "sigil.navigate"])
        yield* Scope.close(scope, Exit.void)
      }),
  )

  it.live("navigate is an Effect that starts the navigation", () =>
    Effect.gen(function* () {
      const { container, router, settled } = setup("/posts/1")
      yield* settled
      yield* router.navigate(postRoute, { params: { id: 2 } })
      yield* settled
      expect(container.querySelector("h1")?.textContent).toBe("Post 2")
    }),
  )

  it.live(
    "the browser history removes its popstate listener when the app closes",
    () =>
      Effect.gen(function* () {
        const added: Array<string> = []
        const removed: Array<string> = []
        const add = window.addEventListener.bind(window)
        const remove = window.removeEventListener.bind(window)
        window.addEventListener = (
          type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          added.push(type)
          add(type, listener)
        }
        window.removeEventListener = (
          type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          removed.push(type)
          remove(type, listener)
        }
        const root = Route.root()
        const index = Route.make(root, { path: "/" })
        yield* Effect.scoped(
          Effect.gen(function* () {
            const router = yield* Layer.build(
              Router.layer({
                root,
                pages: [Route.page(index, () => "index")],
              }),
            ).pipe(Effect.map(Context.get(Router)))
            yield* router.settled
          }).pipe(Effect.provide([History.layerBrowser, Reactivity.layer])),
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              window.addEventListener = add
              window.removeEventListener = remove
            }),
          ),
        )
        expect(added.filter((type) => type === "popstate")).toHaveLength(1)
        expect(removed.filter((type) => type === "popstate")).toHaveLength(1)
      }),
  )
})
