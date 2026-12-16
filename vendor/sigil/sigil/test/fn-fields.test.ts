import { it } from "@effect/vitest"
import { Effect, Layer, Ref, Schema } from "effect"
import { HttpRouter } from "effect/http"
import { expect } from "vitest"
import { h, renderUnsafe } from "sigil/dom"
import { ServerFn } from "sigil/fn"
import { Route } from "sigil/router"
import { Live, serverFns } from "sigil/server"

/**
 * A form's fields go through the payload's form encoding, the same with and
 * without JavaScript: a checkbox is a `Schema.Boolean`, a number input a
 * `Schema.Number`, a repeated name an array; and one form holds the submit
 * buttons of several functions (`fn.button`).
 */

const saveSettings = ServerFn.make("saveSettings", {
  payload: {
    notify: Schema.Boolean,
    size: Schema.Number,
    tags: Schema.Array(Schema.String),
    note: Schema.optional(Schema.String),
  },
})
const toggle = ServerFn.make("toggle", {
  payload: { id: Schema.Number, done: Schema.Boolean },
})
const remove = ServerFn.make("remove", { payload: { id: Schema.Number } })

const root = Route.root()

const server = Effect.gen(function* () {
  const saved = yield* Ref.make<ReadonlyArray<unknown>>([])
  const live = yield* Layer.build(Live.layer())
  const web = HttpRouter.toWebHandler(
    serverFns(
      [
        saveSettings.implement((input) =>
          Ref.update(saved, (all) => [...all, input]),
        ),
        toggle.implement((input) =>
          Ref.update(saved, (all) => [...all, input]),
        ),
        remove.implement((input) =>
          Ref.update(saved, (all) => [...all, input]),
        ),
      ],
      { root, pages: [] },
    ).pipe(Layer.provideMerge(Layer.succeedContext(live))),
    { disableLogger: true },
  )
  yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()))
  const post = (path: string, body: string) =>
    Effect.promise(() =>
      web.handler(
        new Request(new URL(path, "http://app.local"), {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        }),
      ),
    ).pipe(Effect.map((response) => response.status))
  return { saved, post }
})

it.effect(
  "without JavaScript, checkboxes, numbers and repeated names decode as the payload's Schemas",
  () =>
    Effect.gen(function* () {
      const { saved, post } = yield* server
      const fn = "/_sigil/fn/saveSettings"
      expect(yield* post(fn, "notify=on&size=3&tags=a&tags=b")).toBe(303)
      // Unchecked: no field. One tag: an array of one. An empty optional field: absent.
      expect(yield* post(fn, "size=2.5&tags=a&note=")).toBe(303)
      expect(yield* post(fn, "size=1")).toBe(303)
      expect(yield* Ref.get(saved)).toEqual([
        { notify: true, size: 3, tags: ["a", "b"] },
        { notify: false, size: 2.5, tags: ["a"] },
        { notify: false, size: 1, tags: [] },
      ])
      expect(yield* post(fn, "size=big")).toBe(400)
      expect(yield* post(fn, "notify=maybe&size=1")).toBe(400)
      expect(yield* Ref.get(saved)).toHaveLength(3)
      // The buttons of one form post to their own function.
      expect(yield* post("/_sigil/fn/toggle", "id=7&done=true")).toBe(303)
      expect(yield* post("/_sigil/fn/remove", "id=7&done=true")).toBe(303)
      expect((yield* Ref.get(saved)).slice(3)).toEqual([
        { id: 7, done: true },
        { id: 7 },
      ])
    }).pipe(Effect.scoped),
)

it("with JavaScript, the same fields decode before the machine gets them", () => {
  const sent: Array<typeof saveSettings.payload.Type> = []
  const container = document.createElement("div")
  document.body.append(container)
  const dispose = renderUnsafe(
    h.form(
      { ...saveSettings.form((input) => sent.push(input)) },
      h.input({ type: "checkbox", name: "notify", "aria-label": "Notify" }),
      h.input({ type: "number", name: "size", value: "4" }),
      h.input({ type: "checkbox", name: "tags", value: "a", checked: true }),
      h.input({ type: "checkbox", name: "tags", value: "b", checked: true }),
      h.button({ type: "submit" }, "Save"),
    ),
    container,
  )
  const form = container.querySelector("form")!
  const submit = () =>
    form.dispatchEvent(new Event("submit", { cancelable: true }))
  // `dispatchEvent` answers false when the submit was prevented (not posted).
  expect(submit()).toBe(false)
  form.querySelector<HTMLInputElement>("[name=notify]")!.checked = true
  form.querySelectorAll<HTMLInputElement>("[name=tags]")[1]!.checked = false
  expect(submit()).toBe(false)
  expect(sent).toEqual([
    { notify: false, size: 4, tags: ["a", "b"] },
    { notify: true, size: 4, tags: ["a"] },
  ])
  // A number the Schema refuses is posted: the server says why.
  form.querySelector<HTMLInputElement>("[name=size]")!.value = ""
  expect(submit()).toBe(true)
  expect(sent).toHaveLength(2)
  dispose()
  container.remove()
})

it("one form, two functions: the pressed button's gets the fields", () => {
  const toggled: Array<typeof toggle.payload.Type> = []
  const removed: Array<typeof remove.payload.Type> = []
  const container = document.createElement("div")
  document.body.append(container)
  const dispose = renderUnsafe(
    h.form(
      h.input({ type: "hidden", name: "id", value: "7" }),
      h.input({ type: "hidden", name: "done", value: "true" }),
      h.button({ ...toggle.button((input) => toggled.push(input)) }, "Done"),
      h.button({ ...remove.button((input) => removed.push(input)) }, "Delete"),
    ),
    container,
  )
  const [done, del] = Array.from(container.querySelectorAll("button"))
  // Without JavaScript each button posts the form to its own function.
  expect(done!.getAttribute("formaction")).toBe("/_sigil/fn/toggle")
  expect(del!.getAttribute("formaction")).toBe("/_sigil/fn/remove")
  expect(del!.getAttribute("formmethod")).toBe("post")
  const press = (button: HTMLButtonElement) =>
    button.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    )
  expect(press(del!)).toBe(false)
  expect(press(done!)).toBe(false)
  expect(removed).toEqual([{ id: 7 }])
  expect(toggled).toEqual([{ id: 7, done: true }])
  dispose()
  container.remove()
})

it("a form's own function leaves a submit of another function's button alone", () => {
  const saved: Array<unknown> = []
  const removed: Array<unknown> = []
  const container = document.createElement("div")
  document.body.append(container)
  const dispose = renderUnsafe(
    h.form(
      { ...toggle.form((input) => saved.push(input)) },
      h.input({ type: "hidden", name: "id", value: "x" }),
      h.input({ type: "hidden", name: "done", value: "true" }),
      h.button({ ...remove.button((input) => removed.push(input)) }, "Delete"),
    ),
    container,
  )
  const form = container.querySelector("form")!
  const del = container.querySelector("button")!
  form.querySelector<HTMLInputElement>("[name=id]")!.value = "7"
  // `remove`'s fields decode: its button handled it, the form's function does not see it.
  form.dispatchEvent(
    new SubmitEvent("submit", { cancelable: true, submitter: del }),
  )
  expect(saved).toEqual([])
  dispose()
  container.remove()
})
