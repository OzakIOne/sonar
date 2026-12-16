import { it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import {
  FetchHttpClient,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { ServerFn } from "sigil/fn"
import { Route } from "sigil/router"
import { Live, renderDocument, renderPage, serverFns } from "sigil/server"

/**
 * `ServerFns` is a request service: a handler runs in the request's fiber and
 * reads the request it serves (`HttpServerRequest`: its cookies and headers)
 * and what request middleware provides (a session), whether a loader calls it
 * during a server render or the browser calls it over RPC or with a form.
 */

const whoAmI = ServerFn.make("whoAmI", {
  payload: {},
  success: Schema.String,
})
const greet = ServerFn.make("greet", {
  payload: {},
  success: Schema.String,
})

/** The signed-in user, which an auth middleware reads from the request. */
class Session extends Context.Service<Session, { readonly user: string }>()(
  "test/fn-request/Session",
) {}

const session = HttpRouter.middleware<{ provides: Session }>()((effect) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const user = request.cookies["session"] ?? "nobody"
    return yield* Effect.provideService(effect, Session, { user })
  }),
).layer

const seen: Array<string> = []
const implementations = [
  // The request itself: the cookie it carries.
  whoAmI.implement(() =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const name = request.cookies["user"] ?? "anonymous"
      seen.push(name)
      return name
    }),
  ),
  // A service the session middleware provides.
  greet.implement(() =>
    Effect.gen(function* () {
      const { user } = yield* Session
      seen.push(`hello ${user}`)
      return `hello ${user}`
    }),
  ),
] as const

const rootRoute = Route.root()
const meRoute = Route.make(rootRoute, {
  path: "me",
  loader: () =>
    Effect.zipWith(
      whoAmI({}),
      greet({}),
      (name, greeting) => `${name}, ${greeting}`,
    ),
  schema: Schema.String,
})
const pages = [Route.page(meRoute, (me) => h.p(() => `user: ${me.data()}`))]
const options = { root: rootRoute, pages }
const template = `<html><head></head><body><div id="app"><!--app--></div></body></html>`

const routes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/page/me",
    renderPage("/me", options).pipe(
      Effect.map((page) => HttpServerResponse.text(page.html)),
    ),
  ),
  HttpRouter.add("GET", "/me", renderDocument("/me", { ...options, template })),
)

const makeServer = Effect.gen(function* () {
  const web = HttpRouter.toWebHandler(
    routes.pipe(
      Layer.provideMerge(serverFns(implementations, options)),
      // The pages and the server functions' routes all get the session.
      Layer.provide(session),
      Layer.provideMerge(Live.layer()),
    ),
    { disableLogger: true },
  )
  yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()))
  return (input: RequestInfo | URL, init?: RequestInit) => {
    if (input instanceof Request) return web.handler(input)
    // Set one by one: happy-dom's `Request` drops `cookie` and `referer` from `init`.
    const { headers, ...rest } = init ?? {}
    const request = new Request(
      new URL(String(input), "http://app.local"),
      rest,
    )
    for (const [name, value] of new Headers(headers))
      request.headers.set(name, value)
    return web.handler(request)
  }
})

const asAda = { headers: { cookie: "user=ada; session=ada" } }

it.effect(
  "a loader's server functions read the page request and its session",
  () =>
    Effect.gen(function* () {
      const fetch = yield* makeServer
      const page = yield* Effect.promise(() =>
        fetch("/page/me", asAda).then((r) => r.text()),
      )
      expect(page).toContain("user: ada, hello ada")
      const document = yield* Effect.promise(() =>
        fetch("/me", asAda).then((r) => r.text()),
      )
      expect(document).toContain("user: ada, hello ada")
    }).pipe(Effect.scoped),
)

it.effect(
  "called over RPC, the handlers read the call's request and its session",
  () =>
    Effect.gen(function* () {
      const fetch = yield* makeServer
      const names = yield* Effect.all([whoAmI({}), greet({})]).pipe(
        Effect.provide(
          ServerFn.layerClient.pipe(
            Layer.provideMerge(
              Layer.mergeAll(
                Reactivity.layer,
                FetchHttpClient.layer,
                Layer.succeed(FetchHttpClient.Fetch, ((
                  input: RequestInfo | URL,
                  init?: RequestInit,
                ) => {
                  const request = new Request(
                    new URL(String(input), "http://app.local"),
                    init,
                  )
                  request.headers.set("cookie", "user=grace; session=grace")
                  return fetch(request)
                }) as typeof globalThis.fetch),
              ),
            ),
          ),
        ),
      )
      expect(names).toEqual(["grace", "hello grace"])
    }).pipe(Effect.scoped),
)

it.effect(
  "posted from a form, the handlers read the form's request and its session",
  () =>
    Effect.gen(function* () {
      const fetch = yield* makeServer
      seen.length = 0
      const post = (name: string) =>
        Effect.promise(() =>
          fetch(`/_sigil/fn/${name}`, {
            method: "POST",
            headers: {
              cookie: "user=linus; session=linus",
              "content-type": "application/x-www-form-urlencoded",
              referer: "http://app.local/me",
            },
            body: "",
          }),
        ).pipe(Effect.map((response) => response.status))
      expect(yield* post("whoAmI")).toBe(303)
      expect(yield* post("greet")).toBe(303)
      expect(seen).toEqual(["linus", "hello linus"])
    }).pipe(Effect.scoped),
)
