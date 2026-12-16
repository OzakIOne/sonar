import { it } from "@effect/vitest"
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Logger,
  Schema,
} from "effect"
import { TestClock } from "effect/testing"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h, start } from "sigil/dom"
import { History, Route, Router } from "sigil/router"
import { renderDocument } from "sigil/server"
import { feed, readChunks } from "./streamed.ts"

/**
 * A streamed page (`renderDocument`): the page goes out before its deferred
 * fields, each follows as it settles, and the browser starts from whatever
 * arrived, before, during or after the stream.
 */

const calls = { loader: 0, interrupted: 0 }

const root = Route.root({ meta: () => ({ title: "posts" }) })
const postRoute = Route.make(root, {
  path: "posts/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) =>
    Effect.sync(() => {
      calls.loader++
      return { title: `Post ${params.id}` }
    }),
  defer: () => ({
    // Settles second, though declared first.
    comments: Effect.sleep(1000).pipe(
      Effect.as<ReadonlyArray<string>>(["nice", "agreed"]),
      Effect.onInterrupt(() => Effect.sync(() => calls.interrupted++)),
    ),
    author: Effect.sleep(200).pipe(Effect.as("ada")),
  }),
  schema: Schema.Struct({
    title: Schema.String,
    comments: Schema.Array(Schema.String),
    author: Schema.String,
  }),
  meta: ({ data }) => (data === undefined ? {} : { title: data.title }),
})
class Boom extends Schema.TaggedError<Boom>()("Boom", {
  message: Schema.String,
}) {}

const brokenRoute = Route.make(root, {
  path: "broken",
  loader: () => Effect.succeed({ title: "Broken" }),
  defer: () => ({
    extra: Effect.sleep(100).pipe(
      Effect.andThen(Effect.fail(new Boom({ message: "boom" }))),
      Effect.as(1),
    ),
  }),
  schema: Schema.Struct({ title: Schema.String, extra: Schema.Number }),
})

/** A deferred field that fails before the page is drawn: its loader waits for it. */
const earlyFailed = Deferred.makeUnsafe<void>()
const earlyRoute = Route.make(root, {
  path: "early",
  loader: () =>
    Deferred.await(earlyFailed).pipe(
      // The field's fiber sets its result after it signals: let it.
      Effect.andThen(Effect.yieldNow),
      Effect.as({ title: "Early" }),
    ),
  defer: () => ({
    extra: Effect.fail(new Boom({ message: "at once" })).pipe(
      Effect.as(1),
      Effect.ensuring(Deferred.succeed(earlyFailed, undefined)),
    ),
  }),
  schema: Schema.Struct({ title: Schema.String, extra: Schema.Number }),
})

const extraView = (extra: AsyncResult.AsyncResult<number, unknown>) =>
  AsyncResult.isFailure(extra)
    ? `failed: ${(Cause.squash(extra.cause) as { message: string }).message}`
    : AsyncResult.isSuccess(extra)
      ? `extra ${extra.value}`
      : "extra …"

const pages = [
  Route.page(postRoute, (match) =>
    h.article(
      h.h1(() => match.data().title),
      h.p(() => {
        const author = match.data().author()
        return AsyncResult.isSuccess(author) ? `by ${author.value}` : "by …"
      }),
      h.section(() => {
        const comments = match.data().comments()
        return AsyncResult.isSuccess(comments)
          ? h.ul(comments.value.map((comment) => h.li(comment)))
          : h.p("loading comments")
      }),
    ),
  ),
  Route.page(brokenRoute, (match) =>
    h.div(
      h.h1(() => match.data().title),
      h.p(() => extraView(match.data().extra())),
    ),
  ),
  Route.page(earlyRoute, (match) =>
    h.div(
      h.h1(() => match.data().title),
      h.p(() => extraView(match.data().extra())),
    ),
  ),
] as const
const options = { root, pages }

const template = `<!doctype html><html><head><title>app</title></head><body><div id="app"><!--app--></div><script type="module" src="/main.js"></script></body></html>`

/** Lets the forked reader and the render's fibers take what is ready. */
const flush = Effect.forEach(
  Array.from({ length: 20 }),
  () => Effect.yieldNow,
  {
    discard: true,
  },
)

/** The page's chunks, read as the clock moves: one array per point in time. */
const streamAt = Effect.fnUntraced(function* (
  href: string,
  steps: ReadonlyArray<number>,
) {
  const response = yield* renderDocument(href, { ...options, template })
  const { chunks, done } = yield* readChunks(response)
  yield* flush
  const seen: Array<ReadonlyArray<string>> = [[...chunks]]
  for (const step of steps) {
    yield* TestClock.adjust(step)
    yield* flush
    seen.push([...chunks])
  }
  yield* done
  return { response, chunks, seen }
}, Effect.provide(Reactivity.layer))

const reset = () => {
  calls.loader = 0
  calls.interrupted = 0
}

it.effect(
  "the page goes out before its deferred fields, then each with its HTML as it settles",
  () =>
    Effect.gen(function* () {
      reset()
      const { response, chunks, seen } = yield* streamAt("/posts/1", [200, 800])
      expect(response.status).toBe(200)
      // At once: the template up to </body>, the title, the page with both fields pending, the state.
      expect(seen[0]).toHaveLength(1)
      const first = chunks[0]!
      expect(first).toContain("<title>Post 1</title>")
      expect(first).toContain("<h1>Post 1</h1><p>by …</p>")
      expect(first).toContain("<p>loading comments</p>")
      expect(first).not.toContain("nice")
      expect(first).toContain(
        '"data":{"title":"Post 1"},"deferred":["comments","author"],"pending":["comments","author"]',
      )
      expect(first).not.toContain("</body>")
      // At 200 ms the author: what it changed, the content of the <p> (the
      // second element of the first one in the container), and its value.
      expect(seen[1]).toHaveLength(2)
      expect(chunks[1]).toMatch(
        /^<template id="sigil-s1">by ada<\/template><script>\$sigil\.s\(\[\[\[0,1\],"sigil-s1"\]\],\[\{"id":"[^"]+","key":"author","value":"ada"\}\]\)<\/script>$/,
      )
      // At 1 s the comments, then the end of the document.
      expect(seen[2]).toHaveLength(4)
      expect(chunks[2]).toContain("<li>nice</li><li>agreed</li>")
      expect(chunks[2]).toContain('"key":"comments","value":["nice","agreed"]')
      expect(chunks[3]).toBe("</body></html>")
    }),
)

/** Puts the page's chunks in happy-dom as the browser parses them; `start` begins after `before` of them. */
const browse = Effect.fnUntraced(function* (
  chunks: ReadonlyArray<string>,
  before: number,
  href = "/posts/1",
) {
  const logs: Array<string> = []
  const head = chunks[0]!
  feed(
    document.body,
    head
      .slice(head.indexOf("<body>") + 6)
      .replace('<script type="module" src="/main.js" async></script>', ""),
  )
  const rest = chunks.slice(1, -1)
  for (const chunk of rest.slice(0, before - 1)) feed(document.body, chunk)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      document.body.innerHTML = ""
      document.getElementById("sigil-state")?.remove()
      delete (globalThis as { $sigil?: unknown }).$sigil
    }),
  )
  const container = document.getElementById("app")!
  const shown = Array.from(container.querySelectorAll("*"))
  const services = yield* Layer.build(
    Layer.effectDiscard(start(container)).pipe(
      Layer.provideMerge(Router.layer(options)),
      Layer.provide(History.layerMemory(href)),
      Layer.provide([
        Reactivity.layer,
        Logger.layer([
          Logger.make(({ message }) => logs.push([message].flat().join(" "))),
        ]),
      ]),
    ),
  )
  yield* Context.get(services, Router).settled
  return {
    container,
    shown,
    logs,
    /** Feeds the chunks `start` did not see yet. */
    more: () => {
      for (const chunk of rest.slice(before - 1)) feed(document.body, chunk)
    },
  }
})

it.effect(
  "before start, each chunk's script puts its HTML in the page; start adopts it all, loading nothing",
  () =>
    Effect.gen(function* () {
      reset()
      const { chunks } = yield* streamAt("/posts/1", [200, 800])
      reset()
      // All of it arrived before the app's script ran (a module script waits for the end of the document).
      const page = yield* browse(chunks, chunks.length - 1)
      const container = page.container
      expect(container.querySelector("p")!.textContent).toBe("by ada")
      expect(
        Array.from(container.querySelectorAll("li"), (li) => li.textContent),
      ).toEqual(["nice", "agreed"])
      // Only the app is in its container; the templates and scripts are gone.
      expect(document.querySelectorAll("template, body script")).toHaveLength(0)
      expect(container.querySelectorAll("script")).toHaveLength(0)
      expect(calls.loader).toBe(0)
      expect(page.logs).toEqual([])
      const after = Array.from(container.querySelectorAll("*"))
      expect(after).toEqual(page.shown)
      after.forEach((node, i) => expect(node).toBe(page.shown[i]))
    }).pipe(Effect.scoped),
)

it.effect(
  "start while the page streams: what arrived is adopted, what comes later updates the hydrated page",
  () =>
    Effect.gen(function* () {
      reset()
      const { chunks } = yield* streamAt("/posts/1", [200, 800])
      reset()
      // The app starts after the author arrived, before the comments.
      const page = yield* browse(chunks, 2)
      const container = page.container
      expect(container.querySelector("p")!.textContent).toBe("by ada")
      const section = container.querySelector("section")!
      expect(section.textContent).toBe("loading comments")
      expect(page.logs).toEqual([])
      expect(calls.loader).toBe(0)
      // The region markers the hydrated view owns inside <section>.
      const walker = document.createTreeWalker(section, NodeFilter.SHOW_COMMENT)
      const markers: Array<Node> = []
      while (walker.nextNode()) markers.push(walker.currentNode)
      expect(markers.length).toBeGreaterThan(0)
      page.more()
      // The view drew the comments itself: no swap replaced its nodes.
      expect(
        Array.from(section.querySelectorAll("li"), (li) => li.textContent),
      ).toEqual(["nice", "agreed"])
      markers.forEach((marker) => expect(marker.isConnected).toBe(true))
      expect(container.querySelector("section")).toBe(section)
      expect(document.querySelectorAll("template")).toHaveLength(0)
      expect(page.logs).toEqual([])
    }).pipe(Effect.scoped),
)

it.effect(
  "a deferred field that fails is sent as its failure: the server's error view, then the browser's",
  () =>
    Effect.gen(function* () {
      const { chunks } = yield* streamAt("/broken", [100])
      expect(chunks[0]).toContain("<p>extra …</p>")
      expect(chunks[1]).toContain(
        '<template id="sigil-s1">failed: boom</template>',
      )
      expect(chunks[1]).toContain('"key":"extra","cause":[{"_tag":"Fail"')
      for (const before of [1, chunks.length - 1]) {
        const page = yield* Effect.scoped(
          Effect.gen(function* () {
            const page = yield* browse(chunks, before, "/broken")
            page.more()
            return {
              text: page.container.querySelector("p")!.textContent,
              logs: page.logs,
            }
          }),
        )
        expect(page).toEqual({ text: "failed: boom", logs: [] })
      }
    }),
)

it.effect(
  "the request's Scope owns the page: closing it interrupts the deferred loads still running",
  () =>
    Effect.gen(function* () {
      reset()
      yield* Effect.scoped(
        Effect.gen(function* () {
          const response = yield* renderDocument("/posts/1", {
            ...options,
            template,
          })
          const { chunks } = yield* readChunks(response)
          yield* flush
          expect(chunks).toHaveLength(1)
        }),
      )
      expect(calls.interrupted).toBe(1)
    }).pipe(Effect.provide(Reactivity.layer)),
)

it.effect(
  "a deferred field that failed before the page was drawn goes out with it, in the first chunk",
  () =>
    Effect.gen(function* () {
      const { chunks } = yield* streamAt("/early", [])
      expect(chunks).toHaveLength(2)
      expect(chunks[0]).toContain("<p>failed: at once</p>")
      expect(chunks[0]).toMatch(
        /<script>\$sigil\.s\(\[\],\[\{"id":"[^"]+","key":"extra","cause":\[\{"_tag":"Fail"/,
      )
      expect(chunks[0]).toContain('"pending":["extra"]')
      expect(chunks[1]).toBe("</body></html>")
      const page = yield* browse(chunks, 1, "/early")
      expect(page.container.querySelector("p")!.textContent).toBe(
        "failed: at once",
      )
      expect(page.logs).toEqual([])
    }).pipe(Effect.scoped),
)

it.effect(
  "the template's module scripts go after the page, async: the app starts while the rest streams",
  () =>
    Effect.gen(function* () {
      const response = yield* renderDocument("/posts/1", {
        ...options,
        template: `<!doctype html><html><head><script type="module" src="/@vite/client"></script>
<script type="module">import "/inline.js"</script><script src="/classic.js"></script><title>app</title></head><body><div id="app"><!--app--></div><script type="module" src="/main.js"></script></body></html>`,
      })
      const { chunks, fiber } = yield* readChunks(response)
      yield* flush
      expect(chunks).toHaveLength(1)
      const [head, rest] = chunks[0]!.split("</head>")
      // Inline and classic scripts stay where they are.
      expect(head).toBe(
        '<!doctype html><html><head><script type="module">import "/inline.js"</script><script src="/classic.js"></script><title>Post 1</title>',
      )
      expect(
        rest!.endsWith(
          '</script></div><script type="module" src="/@vite/client" async></script><script type="module" src="/main.js" async></script>',
        ),
      ).toBe(true)
      yield* Fiber.interrupt(fiber)
    }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
)
