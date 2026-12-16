import { it } from "@effect/vitest"
import { Effect, Exit, Fiber, Layer, Ref, Schema, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { ServerFn } from "sigil/fn"
import { origin } from "sigil/live"
import { Router, RouterView } from "sigil/router"
import { Live, renderPage } from "sigil/server"
import { label, role, Scene, text } from "sigil/test"
import {
  addNote,
  Db,
  listNotes,
  implementations,
  key,
  makeServer,
  options,
} from "./fn-app.tsx"

/**
 * Server functions end to end: one definition, its handler on a server
 * (`HttpRouter.toWebHandler`), and a page in happy-dom that calls it through
 * `ServerFn.layerClient`, from a machine's task and from a form.
 */

it.effect(
  "outside a request, a loader that calls a server function runs its handler in place",
  () =>
    Effect.gen(function* () {
      const page = yield* renderPage("/notes", options).pipe(
        Effect.provide(
          ServerFn.layerInPlace(implementations).pipe(
            Layer.provideMerge(Layer.mergeAll(Db.layer, Live.layer())),
          ),
        ),
      )
      expect(page.html).toContain("<li>one</li>")
      expect(page.state.matches).toHaveLength(1)
    }).pipe(Effect.scoped),
)

/** The browser at /notes, its loaders and writes going to `server`. */
const browser = (server: Effect.Success<typeof makeServer>) =>
  Scene.make(RouterView(), {
    url: "/notes",
    layers: [server.client, ServerFn.layerClient, Router.layer(options)],
  })

it.effect(
  "a machine's task calls it, and the answer carries the page's new data: no loader runs again",
  () =>
    Effect.gen(function* () {
      const server = yield* makeServer
      const echoes = yield* server.live.events(undefined).pipe(
        Stream.filter((event) => event.includes("event: invalidate")),
        Stream.take(1),
        Stream.runCollect,
        Effect.forkScoped,
      )
      const scene = yield* browser(server)
      yield* scene.expect(role("listitem")).toHaveText("one")
      server.requests.length = 0
      yield* scene.type(label("Title"), "two")
      yield* scene.click(role("button", { name: "Add" }))
      yield* scene.expect(role("list")).toHaveText("one two")
      // One request: the write, answered with the list's new data.
      expect(server.requests).toEqual(["POST /_sigil/fn"])
      expect(yield* Ref.get(server.db.lists)).toBe(2)
      // A call that invalidates nothing runs no loader on the server.
      yield* scene.run(listNotes({}))
      expect(yield* Ref.get(server.db.lists)).toBe(3)
      // The live channel tells other pages, marked as this page's so it skips it.
      const [echo] = yield* Fiber.join(echoes)
      expect(echo).toContain(`"origin":"${origin()}"`)
    }).pipe(Effect.scoped),
)

it.effect("a typed failure reaches the task with its Schema", () =>
  Effect.gen(function* () {
    const server = yield* makeServer
    const scene = yield* browser(server)
    yield* scene.type(label("Title"), "one")
    yield* scene.click(role("button", { name: "Add" }))
    yield* scene.expect(text(/^Failed/)).toHaveText("Failed: TitleTaken")
  }).pipe(Effect.scoped),
)

it.effect(
  "a server that does not answer the call is a ServerFnError, not a defect",
  () =>
    Effect.gen(function* () {
      const failing = Layer.mergeAll(
        FetchHttpClient.layer,
        Layer.succeed(FetchHttpClient.Fetch, (() =>
          Promise.resolve(
            new Response("down", { status: 502 }),
          )) as unknown as typeof globalThis.fetch),
      )
      const exit = yield* Effect.exit(addNote({ title: "x" })).pipe(
        Effect.provide(
          ServerFn.layerClient.pipe(
            Layer.provideMerge(Layer.mergeAll(failing, Reactivity.layer)),
          ),
        ),
      )
      expect(Exit.isFailure(exit) && String(exit.cause)).toContain(
        "ServerFnError",
      )
    }).pipe(Effect.scoped),
)

it.effect(
  "called outside a page, its invalidated keys reload what reads them",
  () =>
    Effect.gen(function* () {
      const server = yield* makeServer
      const invalidated: Array<string> = []
      const note = yield* Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity
        reactivity.registerUnsafe([key("notes")], () =>
          invalidated.push("notes"),
        )
        return yield* addNote({ title: "three" })
      }).pipe(
        Effect.provide(
          ServerFn.layerClient.pipe(
            Layer.provideMerge(Layer.mergeAll(Reactivity.layer, server.client)),
          ),
        ),
      )
      expect(note).toEqual({ id: 2, title: "three" })
      expect(invalidated).toEqual(["notes"])
    }).pipe(Effect.scoped),
)

it("with JavaScript, a submit the payload decodes sends it to the machine; one it refuses is posted", () => {
  const sent: Array<unknown> = []
  const form = document.createElement("form")
  const props = addNote.form((input) => sent.push(input))
  form.innerHTML = `<input name="title" value="four">`
  form.addEventListener("submit", (event) =>
    props.onSubmit(
      event as SubmitEvent & { readonly currentTarget: HTMLFormElement },
    ),
  )
  // `dispatchEvent` answers false when the submit was prevented (not posted).
  const submit = () =>
    form.dispatchEvent(new Event("submit", { cancelable: true }))
  expect(submit()).toBe(false)
  expect(sent).toEqual([{ title: "four" }])
  form.querySelector("input")!.value = ""
  // An empty title is not a NonEmptyString: the browser posts it, the server says why.
  expect(submit()).toBe(true)
  expect(sent).toHaveLength(1)
  expect(props.action).toBe("/_sigil/fn/addNote")
  expect(props.method).toBe("post")
})

it("the submit button's name and value are fields; Enter in a field has no button", () => {
  const vote = ServerFn.make("vote", {
    payload: { intent: Schema.Literals(["up", "down"]) },
  })
  const sent: Array<unknown> = []
  const form = document.createElement("form")
  form.innerHTML = `<input name="note"><button name="intent" value="up">Up</button><button name="intent" value="down">Down</button>`
  const props = vote.form((input) => sent.push(input))
  form.addEventListener("submit", (event) =>
    props.onSubmit(event as SubmitEvent),
  )
  document.body.append(form)
  const [up, down] = Array.from(form.querySelectorAll("button"))
  const submit = (submitter: HTMLElement | null) =>
    form.dispatchEvent(
      new SubmitEvent("submit", { cancelable: true, submitter }),
    )
  expect(submit(down!)).toBe(false)
  expect(submit(up!)).toBe(false)
  expect(sent).toEqual([{ intent: "down" }, { intent: "up" }])
  // Enter in the field: no button, no `intent`: the payload refuses it, the form posts.
  expect(submit(form.querySelector("input"))).toBe(true)
  form.remove()
})
