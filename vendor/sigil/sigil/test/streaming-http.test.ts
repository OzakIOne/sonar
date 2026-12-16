// @vitest-environment node
// @effect-diagnostics-next-line nodeBuiltinImport:off -- NodeHttpServer takes a Node server
import { createServer } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { it } from "@effect/vitest"
import {
  Clock,
  Context,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Schema,
  Stream,
} from "effect"
import {
  FetchHttpClient,
  HttpClient,
  HttpRouter,
  HttpServer,
} from "effect/http"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { Route } from "sigil/router"
import { renderDocument } from "sigil/server"

/**
 * A streamed page through a real HTTP server (Effect's `NodeHttpServer`, as
 * `@sigil/vite` serves it), read with fetch as its chunks reach the socket.
 */

const log: Array<string> = []

const root = Route.root()
const postRoute = Route.make(root, {
  path: "posts/:id",
  params: { id: Schema.String },
  loader: ({ params }) => Effect.succeed({ title: `Post ${params.id}` }),
  defer: ({ params }) => ({
    comments: (params.id === "forever"
      ? Effect.never
      : Effect.sleep("300 millis")
    ).pipe(
      Effect.as<ReadonlyArray<string>>(["nice", "agreed"]),
      Effect.onInterrupt(() =>
        Effect.sync(() => log.push("comments interrupted")),
      ),
    ),
  }),
  schema: Schema.Struct({
    title: Schema.String,
    comments: Schema.Array(Schema.String),
  }),
})
const pages = [
  Route.page(postRoute, (match) =>
    h.article(
      h.h1(() => match.data().title),
      h.section(() => {
        const comments = match.data().comments()
        return AsyncResult.isSuccess(comments)
          ? h.ul(comments.value.map((comment) => h.li(comment)))
          : h.p("loading comments")
      }),
    ),
  ),
] as const

const template = `<!doctype html><html><head><title>app</title></head><body><div id="app"><!--app--></div></body></html>`

const startServer = Effect.gen(function* () {
  const context = yield* Layer.build(
    HttpRouter.serve(
      HttpRouter.add("GET", "/*", (request) =>
        renderDocument(request.url, { root, pages, template }),
      ),
      { disableLogger: true, disableListenLog: true },
    ).pipe(
      Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0 })),
      Layer.provide(Reactivity.layer),
    ),
  )
  return HttpServer.formatAddress(
    Context.get(context, HttpServer.HttpServer).address,
  )
})

/** One read of the body: its text and when it came, in ms after the request. */
interface Read {
  readonly at: number
  readonly text: string
}

/** Asks for `url` with fetch and reads its body in the background as it comes. */
const open = Effect.fnUntraced(function* (url: string) {
  const startedAt = yield* Clock.currentTimeMillis
  const reads: Array<Read> = []
  const response = yield* HttpClient.get(url)
  const first = yield* Deferred.make<void>()
  const reading = yield* Effect.forkChild(
    Stream.runForEach(Stream.decodeText(response.stream), (text) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => {
        reads.push({ at: now - startedAt, text })
        return Deferred.succeed(first, undefined)
      }),
    ).pipe(Effect.orDie),
  )
  return {
    response,
    reads,
    first: Deferred.await(first),
    done: Fiber.join(reading),
    reading,
  }
}, Effect.orDie)

/** Waits until `ok()` holds, for at most two seconds. */
const until = Effect.fnUntraced(function* (ok: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    if (ok()) return
    yield* Effect.sleep(5)
  }
  throw new Error(`timed out waiting: ${what}`)
})

it.live(
  "the page reaches the socket before its deferred field, which follows in its own chunk",
  () =>
    Effect.gen(function* () {
      const origin = yield* startServer
      const page = yield* open(`${origin}/posts/1`)
      expect(page.response.status).toBe(200)
      expect(page.response.headers["content-type"]).toBe(
        "text/html; charset=utf-8",
      )
      // The first read: the whole page, the field still loading, long before it settles.
      yield* page.first
      const [first] = page.reads
      expect(first!.at).toBeLessThan(250)
      expect(first!.text).toContain("<h1>Post 1</h1>")
      expect(first!.text).toContain("<p>loading comments</p>")
      expect(first!.text).not.toContain("nice")
      yield* page.done
      const later = page.reads.slice(1)
      const comments = later.find((read) => read.text.includes("<li>nice</li>"))
      expect(comments!.at).toBeGreaterThanOrEqual(280)
      const body = page.reads.map((read) => read.text).join("")
      expect(body.indexOf("loading comments")).toBeLessThan(
        body.indexOf("<li>nice</li>"),
      )
      expect(body.endsWith("</body></html>")).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
)

it.live(
  "a client that disconnects while the page streams interrupts the deferred load on the server",
  () =>
    Effect.gen(function* () {
      log.length = 0
      const origin = yield* startServer
      const page = yield* open(`${origin}/posts/forever`)
      yield* page.first
      expect(page.reads[0]!.text).toContain("loading comments")
      expect(log).toEqual([])
      // The browser leaves: its fetch is aborted.
      yield* Fiber.interrupt(page.reading)
      yield* until(
        () => log.includes("comments interrupted"),
        "the deferred load interrupted",
      )
    }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
)
