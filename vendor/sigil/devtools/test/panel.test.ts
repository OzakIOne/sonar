import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { expect } from "vitest"
import { Panel } from "@sigil/devtools/panel"
import { Inspector } from "sigil/devtools"
import { diagnose, SIGIL_DEAD_LETTER } from "sigil/diagnostics"
import { h } from "sigil/dom"
import { EventLog } from "sigil/log"
import { useMachine, valueMachine } from "sigil/machine"
import { component } from "sigil/render"
import { Recording, Replay } from "sigil/replay"
import { Link, Outlet, Route, Router, RouterView } from "sigil/router"
import { label, role, Scene, text } from "sigil/test"

/**
 * The devtools panel next to a small routed app with a counter: what a
 * developer sees and does in it, through the DOM.
 */

const counter = valueMachine({
  name: "counter",
  schema: Schema.Number,
  initial: 0,
  events: { Add: {} },
  on: { Add: (n) => n + 1 },
})

const Counter = component(() =>
  Effect.gen(function* () {
    const count = yield* useMachine(counter)
    return h.div(
      h.output({ "aria-label": "Count" }, () => String(count.value())),
      h.button({ onClick: () => count.send.Add() }, "Add"),
    )
  }),
)

const rootRoute = Route.root()
const homeRoute = Route.make(rootRoute, { path: "/" })
const noteRoute = Route.make(rootRoute, {
  path: "notes/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) =>
    Effect.succeed({ title: `Note ${params.id}` }).pipe(
      Effect.delay("20 millis"),
    ),
})
const pages = [
  Route.page(rootRoute, () =>
    h.main(
      Link({ to: noteRoute, params: { id: 1 }, children: "Note 1" }),
      Outlet(),
      Counter(),
    ),
  ),
  Route.page(homeRoute, () => h.p("Home")),
  Route.page(noteRoute, (note) => h.h1(() => note.data().title)),
]

const app = (url = "/") =>
  Scene.make(h.div(RouterView(), Panel()), {
    url,
    layers: [
      Inspector.layer,
      Replay.layer,
      Router.layer({ root: rootRoute, pages }),
    ],
  })

const open = role("button", { name: "sigil devtools" })
const tab = (name: string) => role("tab", { name })
const count = label("Count")

it.effect(
  "lists the running actors with their live state, not the panel's own",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      yield* scene.click(open)
      const actor = role("listitem", { name: "counter#1" })
      yield* scene.expect(actor).toHaveText(/"value": 0/)
      yield* scene.click(role("button", { name: "Add" }))
      yield* scene.expect(actor).toHaveText(/"value": 1/)
      // The panel's own actors (its open state, its tabs) are not listed.
      yield* scene.expect(text("1 actor running")).toBeVisible
    }),
)

it.effect(
  "the panel's own actors are not in the event log, and the toggle closes it",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      yield* scene.click(open)
      yield* scene.click(tab("Event log"))
      const entries = yield* scene.run(
        Effect.map(Effect.service(EventLog), (log) => log.entries()),
      )
      expect(entries.some((entry) => entry.name.startsWith("devtools."))).toBe(
        false,
      )
      expect(entries.some((entry) => entry.name.startsWith("tabs"))).toBe(false)
      yield* scene.click(role("button", { name: "Close devtools" }))
      yield* scene.expect(role("region", { name: "sigil devtools" })).toBeAbsent
    }),
)

it.effect(
  "the event log groups a navigation's entries by trace and filters by kind",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      yield* scene.click(role("link", { name: "Note 1" }))
      yield* scene.expect(role("heading", { name: "Note 1" })).toBeVisible
      yield* scene.click(role("button", { name: "Add" }))
      yield* scene.click(open)
      yield* scene.click(tab("Event log"))

      const entries = yield* scene.run(
        Effect.map(Effect.service(EventLog), (log) => log.entries()),
      )
      const loader = entries.find((entry) => entry.kind === "loader")!
      const trace = role("region", { name: `trace ${loader.traceId}` })
      yield* scene
        .expect(role("listitem").in(trace))
        .toHaveTexts([
          /navigate start/,
          /loader \/notes\/:id#1 \{"match"/,
          /navigate commit/,
        ])

      yield* scene.expect(text(/transition counter/)).toBeVisible
      const transitions = role("button", { name: "transition" })
      yield* scene.expect(transitions).toHaveAttribute("aria-pressed", "true")
      yield* scene.click(transitions)
      yield* scene.expect(transitions).toHaveAttribute("aria-pressed", "false")
      yield* scene.expect(text(/transition counter/)).toBeAbsent
      yield* scene
        .expect(role("listitem").in(trace))
        .toHaveTexts([/navigate start/, /loader/, /navigate commit/])
      yield* scene.click(transitions)
      yield* scene.expect(text(/transition counter/)).toBeVisible
    }),
)

it.effect(
  "the router tab shows the location, the matches and the loader timings",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      yield* scene.click(open)
      yield* scene.click(tab("Router"))
      yield* scene.expect(label("Location")).toHaveText("/")
      yield* scene.click(role("link", { name: "Note 1" }))
      yield* scene.expect(label("Location")).toHaveText("/notes/1")
      const matches = role("table", { name: "Matches" })
      yield* scene
        .expect(role("row").in(matches))
        .toHaveTexts([
          /Route\s*Match\s*Status\s*Loader/,
          /^\/\s.*success\s*no loader$/,
          /\/notes\/:id.*success\s*20 ms · success$/,
        ])
      yield* scene
        .expect(role("listitem").in(role("list", { name: "Loaders" })))
        .toHaveTexts([/20 ms · success/])
    }),
)

it.effect(
  "the diagnostics tab shows each reported code with what happened and its fix",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      yield* scene.click(open)
      yield* scene.click(tab("Diagnostics"))
      yield* scene.expect(text("No diagnostics.")).toBeVisible
      yield* scene.run(diagnose(SIGIL_DEAD_LETTER, { where: 'outbox "notes"' }))
      const reported = role("listitem", { name: "SIGIL_DEAD_LETTER" })
      yield* scene.expect(reported).toHaveText(/in outbox "notes"/)
      yield* scene
        .expect(reported)
        .toHaveText(new RegExp(`Fix: ${SIGIL_DEAD_LETTER.fix.slice(0, 20)}`))
    }),
)

it.effect(
  "the timeline steps back, forward, to a step and back to live, and exports the recording",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      const add = role("button", { name: "Add" })
      yield* scene.click(add)
      yield* scene.click(add)
      yield* scene.click(add)
      yield* scene.click(open)
      yield* scene.click(tab("Timeline"))
      const status = role("status", { name: "Replay" })
      // The first navigation's commit and three transitions.
      yield* scene.expect(status).toHaveText("live · 4 steps")

      yield* scene.click(role("button", { name: "◀ Back" }))
      yield* scene.expect(count).toHaveText("2")
      yield* scene.expect(status).toHaveText(/^step 3 of 4/)
      yield* scene.click(role("button", { name: "◀ Back" }))
      yield* scene.expect(count).toHaveText("1")
      yield* scene.click(role("button", { name: "Forward ▶" }))
      yield* scene.expect(count).toHaveText("2")

      const entries = yield* scene.run(
        Effect.map(Effect.service(EventLog), (log) => log.entries()),
      )
      const first = entries.find((entry) => entry.kind === "transition")!
      const steps = role("list", { name: "Steps" })
      yield* scene.click(
        role("button", { name: `#${first.seq} counter#1 Add → Idle` }).in(
          steps,
        ),
      )
      yield* scene.expect(count).toHaveText("1")
      // While the app travels it is read-only; the panel is not.
      yield* scene.click(add)
      yield* scene.expect(count).toHaveText("1")
      yield* scene.click(tab("Actors"))
      yield* scene.click(tab("Timeline"))

      yield* scene.click(role("button", { name: "Resume" }))
      yield* scene.expect(count).toHaveText("3")
      yield* scene.expect(status).toHaveText("live · 4 steps")

      const href = scene.root
        .querySelector<HTMLAnchorElement>("a[download]")!
        .getAttribute("href")!
      expect(href.startsWith("data:application/json,")).toBe(true)
      const recording = yield* Schema.decodeEffect(
        Schema.fromJsonString(Recording),
      )(decodeURIComponent(href.slice("data:application/json,".length)))
      expect(
        recording.entries.filter((entry) => entry.kind === "transition"),
      ).toHaveLength(3)
    }),
)

/** Picks `text` as a file in the panel's file input, and waits for the file to be read. */
const pick = Effect.fnUntraced(function* (
  scene: Scene.Scene<never>,
  text: string,
) {
  const file = new File([text], "recording.json", { type: "application/json" })
  const input = scene.root.querySelector<HTMLInputElement>("input[type=file]")!
  Object.defineProperty(input, "files", { value: [file], configurable: true })
  input.dispatchEvent(new Event("change"))
  // The panel reads the file before it loads it: the same read resolves after its own.
  yield* Effect.promise(() => file.text())
})

it.effect(
  "the timeline loads an exported recording, and says when a file is not one",
  () =>
    Effect.gen(function* () {
      const scene = yield* app()
      const add = role("button", { name: "Add" })
      yield* scene.click(add)
      yield* scene.click(add)
      yield* scene.click(add)
      yield* scene.click(open)
      yield* scene.click(tab("Timeline"))
      const href = scene.root
        .querySelector<HTMLAnchorElement>("a[download]")!
        .getAttribute("href")!
      const exported = decodeURIComponent(
        href.slice("data:application/json,".length),
      )
      yield* scene.click(add)
      yield* scene.expect(count).toHaveText("4")

      yield* pick(scene as never, "not json")
      yield* scene
        .expect(role("alert"))
        .toHaveText("Not a recording: the file does not decode.")

      yield* pick(scene as never, exported)
      yield* scene.expect(count).toHaveText("3")
      yield* scene
        .expect(role("status", { name: "Replay" }))
        .toHaveText(/^step 4 of 4/)
      yield* scene.expect(role("alert")).toHaveText("")
    }),
)
