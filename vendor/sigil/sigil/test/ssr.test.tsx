import { it } from "@effect/vitest"
import { Context, Effect, Exit, Layer, Logger, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { report, SIGIL_DATA_NOT_SENT } from "sigil/diagnostics"
import { start } from "sigil/dom"
import { History, Outlet, Route, Router } from "sigil/router"
import { renderDocument, renderPage } from "sigil/server"
import { bodyOf, feed } from "./streamed.ts"

/** A server render and the browser that takes it over, in one happy-dom. */

class Notes extends Context.Service<
  Notes,
  { readonly get: (id: number) => Effect.Effect<string> }
>()("test/ssr/Notes") {
  static readonly layer = (loads: Array<number> = [], latency = 0) =>
    Layer.succeed(
      Notes,
      Notes.of({
        get: (id) =>
          Effect.sync(() => {
            loads.push(id)
            return `note <${id}> & $&`
          }).pipe(Effect.delay(latency)),
      }),
    )
}

const rootRoute = Route.root({
  meta: () => ({ title: "notes" }),
  notFoundComponent: () => <p>gone</p>,
})
const noteRoute = Route.make(rootRoute, {
  path: "notes/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) => Notes.use((notes) => notes.get(params.id)),
  schema: Schema.String,
  meta: ({ data }) => (data === undefined ? {} : { title: data }),
})
const plainRoute = Route.make(rootRoute, {
  path: "plain",
  loader: () => Effect.succeed({ count: 1 }),
})
const oldRoute = Route.make(rootRoute, {
  path: "old",
  beforeLoad: () =>
    Effect.fail(Route.redirect(noteRoute, { params: { id: 1 } })),
})

const pages = [
  Route.page(rootRoute, () => (
    <main>
      <Outlet />
    </main>
  )),
  Route.page(noteRoute, (note) => (
    <article>
      <h1>{() => note.data()}</h1>
      <button onClick={() => {}}>edit</button>
    </article>
  )),
  Route.page(plainRoute, (plain) => <p>{() => plain.data().count}</p>),
  Route.page(oldRoute, () => <p>old</p>),
] as const
const options = { root: rootRoute, pages }

const template = `<!doctype html><html><head><title>sigil</title></head><body><div id="app"><!--app--></div><script type="module" src="/main.js"></script></body></html>`

const logged = (logs: Array<string>) =>
  Logger.layer([
    Logger.make(({ message }) => logs.push([message].flat().join(" "))),
  ])

const server = (loads: Array<number> = []) =>
  Layer.mergeAll(Notes.layer(loads), Reactivity.layer)

it.effect(
  "renderDocument: the page in the template with its state, and its title, escaped",
  () =>
    Effect.gen(function* () {
      const response = yield* renderDocument("/notes/1", {
        ...options,
        template,
      })
      expect(response.status).toBe(200)
      expect(response.headers["content-type"]).toBe("text/html; charset=utf-8")
      const html = yield* bodyOf(response)
      expect(html).toContain(
        "<title>note &lt;1&gt; &amp; $&amp;</title></head>",
      )
      expect(html).toContain(
        '<div id="app"><!--[--><!--[--><!--[--><main><!--[--><!--[--><!--[--><article><h1>note &lt;1&gt; &amp; $&amp;</h1>',
      )
      // The state follows the page inside its container (an inline script moves it out), then the rest of the template.
      expect(html).toMatch(
        /<\/main><!--\]--><!--\]--><!--\]--><script type="application\/json" id="sigil-state">\{"matches":\[\{"id":"[^"]+","data":"note \\u003c1> & \$&"\}\],"keys":\[\]\}<\/script><script>.*<\/script><\/div><script type="module" src="\/main.js" async><\/script><\/body><\/html>$/,
      )
    }).pipe(Effect.provide(server())),
)

it.effect(
  "renderDocument: a redirect is a 302, an unknown URL a 404 page",
  () =>
    Effect.gen(function* () {
      const old = yield* renderDocument("/old", { ...options, template })
      expect(old.status).toBe(302)
      expect(old.headers["location"]).toBe("/notes/1")
      const nowhere = yield* renderDocument("/nowhere", {
        ...options,
        template,
      })
      expect(nowhere.status).toBe(404)
      expect(yield* bodyOf(nowhere)).toContain("<p>gone</p>")
      const exit = yield* Effect.exit(
        renderDocument("/notes/1", { ...options, template: "<body></body>" }),
      )
      expect(Exit.isFailure(exit) && String(exit.cause)).toContain(
        "SIGIL_NO_APP_MARKER",
      )
    }).pipe(Effect.provide(server())),
)

it.effect(
  "a loader without a schema warns that the browser loads its data again",
  () =>
    Effect.gen(function* () {
      const logs: Array<string> = []
      const plain = yield* renderPage("/plain", options).pipe(
        Effect.provide(logged(logs)),
      )
      expect(plain.state.matches).toEqual([])
      expect(logs).toEqual([
        report(SIGIL_DATA_NOT_SENT, 'route "/plain", rendered at /plain'),
      ])
      logs.length = 0
      yield* renderPage("/notes/1", options).pipe(Effect.provide(logged(logs)))
      expect(logs).toEqual([])
    }).pipe(Effect.provide(server())),
)

it.effect(
  "renderPage: a loader slower than pendingMs commits once, without the pending UI's minimum time",
  () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(renderPage("/notes/2", options))
      // In the browser, a 1.1 s load shows the pending page at 1 s and keeps it until 1.5 s.
      yield* TestClock.adjust("1100 millis")
      const exit = fiber.pollUnsafe()
      expect(
        exit !== undefined && Exit.isSuccess(exit) && exit.value.html,
      ).toContain("<h1>note &lt;2&gt; &amp; $&amp;</h1>")
    }).pipe(
      Effect.provide(Layer.mergeAll(Notes.layer([], 1100), Reactivity.layer)),
    ),
)

/** The browser on a page the server sent: `document` holds its HTML, then the app starts. */
const browse = Effect.fnUntraced(function* (html: string | undefined) {
  const loads: Array<number> = []
  const logs: Array<string> = []
  if (html === undefined) document.body.innerHTML = '<div id="app"></div>'
  else
    feed(
      document.body,
      html
        .slice(html.indexOf("<body>") + 6, html.indexOf("</body>"))
        .replace('<script type="module" src="/main.js" async></script>', ""),
    )
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      document.body.innerHTML = ""
      document.getElementById("sigil-state")?.remove()
      delete (globalThis as { $sigil?: unknown }).$sigil
    }),
  )
  const container = document.getElementById("app")!
  const before = Array.from(container.querySelectorAll("*"))
  const services = yield* Layer.build(
    Layer.effectDiscard(start(container)).pipe(
      Layer.provideMerge(Router.layer(options)),
      Layer.provide([History.layerMemory("/notes/1"), Notes.layer(loads)]),
      Layer.provide([Reactivity.layer, logged(logs)]),
    ),
  )
  const settled = Context.get(services, Router).settled
  return { container, before, loads, logs, settled }
})

it.effect(
  "start: in a page the server rendered, adopts every node without loading or redrawing",
  () =>
    Effect.gen(function* () {
      const html = yield* bodyOf(
        yield* renderDocument("/notes/1", { ...options, template }).pipe(
          Effect.provide(server()),
        ),
      )
      const page = yield* browse(html)
      expect(page.loads).toEqual([])
      expect(page.logs).toEqual([])
      const after = Array.from(page.container.querySelectorAll("*"))
      expect(after).toHaveLength(page.before.length)
      page.before.forEach((node, i) => expect(after[i]).toBe(node))
      expect(page.container.querySelector("h1")!.textContent).toBe(
        "note <1> & $&",
      )
    }).pipe(Effect.scoped),
)

it.effect("start: without a server render, renders the app", () =>
  Effect.gen(function* () {
    const page = yield* browse(undefined)
    yield* page.settled
    expect(page.loads).toEqual([1])
    expect(page.container.querySelector("h1")!.textContent).toBe(
      "note <1> & $&",
    )
  }).pipe(Effect.scoped),
)

it("a route's id is its place in the tree: the same in another process that built other routes first", () => {
  const ids = () => {
    const root = Route.root()
    const notes = Route.make(root, { path: "notes" })
    return [Route.make(notes, { path: ":id" }).id, notes.id]
  }
  const first = ids()
  // Routes made in between, as a server that reloaded its modules or ran other apps.
  Route.make(Route.root(), { path: "elsewhere" })
  expect(ids()).toEqual(first)
  expect(first).toEqual(["/notes/:id#0.0", "/notes#0"])
})
