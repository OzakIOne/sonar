import { it } from "@effect/vitest"
import { Effect, Exit, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { expect, it as test } from "vitest"
import { h } from "sigil/dom"
import { Route, Router, RouterView } from "sigil/router"
import { renderPage, stateScript } from "sigil/server"
import { Scene, text } from "sigil/test"
import {
  dataSchema,
  fieldSchema,
  fieldsOf,
  internalsOf,
} from "../src/router/router.ts"

const calls = { loader: 0, comments: 0, interrupted: 0 }

const root = Route.root()
const homeRoute = Route.make(root, { path: "/" })
const postRoute = Route.make(root, {
  path: "posts/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) =>
    Effect.sync(() => {
      calls.loader++
      return { title: `Post ${params.id}` }
    }),
  // Slow: the page does not wait for it.
  defer: () => ({
    comments: Effect.sync(() => calls.comments++).pipe(
      Effect.andThen(Effect.sleep(100)),
      Effect.as<ReadonlyArray<string>>(["nice", "agreed"]),
      Effect.onInterrupt(() => Effect.sync(() => calls.interrupted++)),
    ),
  }),
  schema: Schema.Struct({
    title: Schema.String,
    comments: Schema.Array(Schema.String),
  }),
})

const pages = [
  Route.page(homeRoute, () => h.p("home")),
  Route.page(postRoute, (match) =>
    h.article(
      h.h1(() => match.data().title),
      h.p(() => {
        const comments = match.data().comments()
        return AsyncResult.isSuccess(comments)
          ? `comments: ${comments.value.join(", ")}`
          : "comments: loading"
      }),
    ),
  ),
]

const reset = () => {
  calls.loader = 0
  calls.comments = 0
  calls.interrupted = 0
}

it.effect(
  "a deferred field does not hold the page; it shows when it loads, and leaving interrupts it",
  () =>
    Effect.gen(function* () {
      reset()
      const scene = yield* Scene.make(RouterView(), {
        url: "/posts/1",
        layers: [Router.layer({ root, pages })],
      })
      yield* scene.expect(text("Post 1")).toBeVisible
      yield* scene.expect(text(/^comments/)).toHaveText("comments: loading")
      yield* scene.advance(100)
      yield* scene
        .expect(text(/^comments/))
        .toHaveText("comments: nice, agreed")
      expect(calls).toEqual({ loader: 1, comments: 1, interrupted: 0 })

      // Leaving while it loads interrupts it; coming back loads it again.
      yield* scene.navigate("/posts/2")
      yield* scene.expect(text(/^comments/)).toHaveText("comments: loading")
      yield* scene.navigate("/")
      expect(calls.interrupted).toBe(1)
      yield* scene.navigate("/posts/2")
      yield* scene.expect(text(/^comments/)).toHaveText("comments: loading")
      yield* scene.advance(100)
      yield* scene
        .expect(text(/^comments/))
        .toHaveText("comments: nice, agreed")
    }).pipe(Effect.scoped),
)

/** A slow loader and a slower deferred load, as kitchen-sink's invoice and its activity. */
const invoiceRoot = Route.root()
const invoiceHome = Route.make(invoiceRoot, { path: "/" })
const invoiceRoute = Route.make(invoiceRoot, {
  path: "invoices/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) =>
    Effect.as(Effect.sleep(300), { title: `Invoice ${params.id}` }),
  defer: ({ params }) => ({
    activity: Effect.as(Effect.sleep(2000), `${params.id} was paid`),
  }),
})

const invoicePages = [
  Route.page(invoiceHome, () => h.p("home")),
  Route.page(invoiceRoute, (match) =>
    h.article(
      h.h1(() => match.data().title),
      h.p(() =>
        AsyncResult.match(match.data().activity(), {
          onInitial: () => "activity: loading",
          onFailure: () => "activity: failed",
          onSuccess: ({ value }) => `activity: ${value}`,
        }),
      ),
    ),
  ),
]

it.effect(
  "a deferred load starts with the loader, not after it: no waterfall",
  () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(RouterView(), {
        url: "/",
        layers: [Router.layer({ root: invoiceRoot, pages: invoicePages })],
      })
      yield* scene.navigate("/invoices/7", { until: "pending" })
      yield* scene.advance(300)
      yield* scene.expect(text("Invoice 7")).toBeVisible
      yield* scene.expect(text(/^activity/)).toHaveText("activity: loading")
      // 2000 ms after the click, not 300 + 2000.
      yield* scene.advance(1700)
      yield* scene.expect(text(/^activity/)).toHaveText("activity: 7 was paid")
    }).pipe(Effect.scoped),
)

it.effect(
  "renderPage waits for deferred fields and sends them; the browser shows them without loading",
  () =>
    Effect.gen(function* () {
      reset()
      const rendering = yield* Effect.forkChild(
        renderPage("/posts/3", { root, pages }),
      )
      // The deferred load sleeps 100 ms: move the clock until the render is done.
      const ticking = yield* Effect.forkChild(
        Effect.forever(Effect.andThen(Effect.yieldNow, TestClock.adjust(10))),
      )
      const page = yield* Fiber.join(rendering)
      yield* Fiber.interrupt(ticking)
      expect(page.html).toContain("comments: nice, agreed")
      expect(page.state.matches).toEqual([
        {
          id: expect.stringContaining("posts/:id"),
          data: { title: "Post 3", comments: ["nice", "agreed"] },
          deferred: ["comments"],
        },
      ])
      reset()
      // The page the server sent carries its state: the router starts from it.
      const holder = document.createElement("div")
      holder.innerHTML = stateScript(page.state)
      document.head.append(holder.firstElementChild!)
      const scene = yield* Scene.make(RouterView(), {
        url: "/posts/3",
        layers: [Router.layer({ root, pages })],
      })
      yield* scene
        .expect(text(/^comments/))
        .toHaveText("comments: nice, agreed")
      expect(calls.loader).toBe(0)
    }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
)

it.effect(
  "for a streamed render: each shown match's deferred fields, with their fibers",
  () =>
    Effect.gen(function* () {
      reset()
      const scene = yield* Scene.make(RouterView(), {
        url: "/posts/4",
        layers: [Router.layer({ root, pages })],
      })
      const router = yield* scene.run(Effect.service(Router))
      const match = router.matches().at(-1)!
      const fields = fieldsOf(match.data.peek())!
      expect([...fields.keys()]).toEqual(["comments"])
      const field = fields.get("comments")!
      expect(AsyncResult.isInitial(field.cell.peek())).toBe(true)
      const waiting = yield* Effect.forkChild(Fiber.await(field.fiber!))
      yield* scene.advance(100)
      const exit = yield* Fiber.join(waiting)
      expect(exit).toEqual(Exit.succeed(["nice", "agreed"]))
      const result = field.cell.peek()
      expect(AsyncResult.isSuccess(result) && result.value).toEqual([
        "nice",
        "agreed",
      ])
    }).pipe(Effect.scoped),
)

it.effect(
  "a field the server state left pending shows loading until settleDeferred gives it",
  () =>
    Effect.gen(function* () {
      reset()
      const id = `${postRoute.id}|[5]|`
      // The state of an earlier render was taken already.
      document.getElementById("sigil-state")?.remove()
      const holder = document.createElement("div")
      holder.innerHTML = stateScript({
        matches: [
          {
            id,
            data: { title: "Post 5" },
            deferred: ["comments"],
            pending: ["comments"],
          },
        ],
        keys: [],
      })
      document.head.append(holder.firstElementChild!)
      const scene = yield* Scene.make(RouterView(), {
        url: "/posts/5",
        layers: [Router.layer({ root, pages })],
      })
      yield* scene.expect(text("Post 5")).toBeVisible
      yield* scene.expect(text(/^comments/)).toHaveText("comments: loading")
      expect(calls).toEqual({ loader: 0, comments: 0, interrupted: 0 })
      const router = yield* scene.run(Effect.service(Router))
      const { settleDeferred } = internalsOf(router)
      settleDeferred(id, "comments", { _tag: "Success", value: ["streamed"] })
      yield* scene.expect(text(/^comments/)).toHaveText("comments: streamed")
      // Already settled, or unknown: nothing changes.
      settleDeferred(id, "comments", { _tag: "Success", value: ["again"] })
      settleDeferred("nope", "comments", { _tag: "Success", value: [] })
      yield* scene.expect(text(/^comments/)).toHaveText("comments: streamed")
    }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
)

test("dataSchema leaves the pending fields out; fieldSchema is one field", () => {
  const schema = postRoute.options.schema as Schema.Codec<unknown, unknown>
  const data = dataSchema(schema, ["comments"])!
  expect(Schema.decodeSync(data)({ title: "x" })).toEqual({
    title: "x",
  })
  expect(Schema.decodeSync(fieldSchema(schema, "comments")!)(["a"])).toEqual([
    "a",
  ])
  expect(dataSchema(Schema.String as never, ["comments"])).toBeUndefined()
})
