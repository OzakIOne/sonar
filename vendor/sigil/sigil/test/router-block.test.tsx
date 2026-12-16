import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { component } from "sigil/render"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { Link, Route, Router, RouterView } from "sigil/router"
import { label, role, Scene, text } from "sigil/test"

/** An editor: typing makes it dirty; leaving a dirty editor asks first. */
const EditorState = State({
  Clean: {},
  Dirty: { text: Schema.String },
  Leaving: { text: Schema.String },
  Left: {},
})
const EditorEvent = Event({
  Typed: { text: Schema.String },
  Leave: {},
  Stay: {},
  Discard: {},
})
const editor = Machine.make({
  name: "editor",
  state: EditorState,
  event: EditorEvent,
  initial: EditorState.Clean,
})
  .on(EditorState.Clean, EditorEvent.Typed, ({ event }) =>
    EditorState.Dirty({ text: event.text }),
  )
  .on(EditorState.Dirty, EditorEvent.Typed, ({ event }) =>
    EditorState.Dirty({ text: event.text }),
  )
  .on(EditorState.Dirty, EditorEvent.Leave, ({ state }) =>
    EditorState.Leaving({ text: state.text }),
  )
  .on(EditorState.Leaving, EditorEvent.Stay, ({ state }) =>
    EditorState.Dirty({ text: state.text }),
  )
  .on(EditorState.Leaving, EditorEvent.Discard, () => EditorState.Left)

const root = Route.root()
const homeRoute = Route.make(root, { path: "/" })
const editRoute = Route.make(root, { path: "edit" })

const EditPage = component(function EditPage() {
  return Effect.gen(function* () {
    const handle = yield* useMachine(editor)
    // Leaving a dirty editor: the machine enters Leaving and the user answers there.
    yield* Router.block(() =>
      handle.matches("Dirty")
        ? Effect.andThen(
            Effect.sync(() => handle.send.Leave()),
            handle
              .until((state) => state._tag !== "Leaving")
              .pipe(Effect.map((state) => state._tag !== "Left")),
          )
        : Effect.succeed(false),
    )
    return h.section(
      h.textarea({
        "aria-label": "Note",
        onInput: (event) =>
          handle.send.Typed({
            text: (event.currentTarget as HTMLTextAreaElement).value,
          }),
      }),
      Link({ to: homeRoute, children: "home" }),
      () =>
        handle.matches("Leaving")
          ? h.div(
              { role: "dialog", "aria-label": "Unsaved note" },
              h.button({ onClick: () => handle.send.Stay() }, "Stay"),
              h.button({ onClick: () => handle.send.Discard() }, "Discard"),
            )
          : null,
    )
  })
})

const app = (url: string) =>
  Scene.make(RouterView(), {
    url,
    layers: [
      Router.layer({
        root,
        pages: [
          Route.page(homeRoute, () => h.p("home page")),
          Route.page(editRoute, () => EditPage()),
        ],
      }),
    ],
  })

it.effect(
  "a dirty editor blocks leaving until its Leaving state is answered, Back included",
  () =>
    Effect.gen(function* () {
      const scene = yield* app("/")
      yield* scene.navigate("/edit")
      // Clean: nothing to ask.
      yield* scene.click(role("link", { name: "home" }))
      yield* scene.expectUrl("/")
      yield* scene.navigate("/edit")
      yield* scene.type(label("Note"), "draft")

      // A link: the machine asks, Stay keeps the page.
      yield* scene.click(role("link", { name: "home" }))
      yield* scene.expect(role("dialog")).toBeVisible
      yield* scene.expectUrl("/edit")
      yield* scene.click(role("button", { name: "Stay" }))
      yield* scene.expect(role("dialog")).toBeAbsent
      yield* scene.expectUrl("/edit")

      // Back: the browser moved, the entry is put back when the user stays.
      yield* scene.run(Router.use((router) => router.back))
      yield* scene.expect(role("dialog")).toBeVisible
      yield* scene.click(role("button", { name: "Stay" }))
      yield* scene.expectUrl("/edit")
      yield* scene.expect(label("Note")).toHaveValue("draft")

      // navigate from code is asked too (it waits for the answer); Discard lets it go.
      yield* scene.run(
        Effect.forkScoped(Router.use((router) => router.navigate(homeRoute))),
      )
      yield* scene.expect(role("dialog")).toBeVisible
      yield* scene.click(role("button", { name: "Discard" }))
      yield* scene.expectUrl("/")
      yield* scene.expect(text("home page")).toBeVisible
    }).pipe(Effect.scoped),
)

it.effect("a blocker stops asking when its component is removed", () =>
  Effect.gen(function* () {
    let asked = 0
    const Guard = component(() =>
      Effect.as(
        Router.block(() => Effect.sync(() => (asked++, false))),
        h.p("guarded"),
      ),
    )
    const scene = yield* Scene.make(RouterView(), {
      url: "/edit",
      layers: [
        Router.layer({
          root,
          pages: [
            Route.page(homeRoute, () => h.p("home page")),
            Route.page(editRoute, () => Guard()),
          ],
        }),
      ],
    })
    yield* scene.run(Router.use((router) => router.navigate(homeRoute)))
    yield* scene.expectUrl("/")
    expect(asked).toBe(1)
    yield* scene.run(Router.use((router) => router.navigate(editRoute)))
    yield* scene.run(Router.use((router) => router.navigate(homeRoute)))
    yield* scene.run(Router.use((router) => router.navigate(homeRoute)))
    expect(asked).toBe(2)
  }).pipe(Effect.scoped),
)
