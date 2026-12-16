import { Effect, Layer } from "effect"
import { Inspector } from "sigil/devtools"
import { render } from "sigil/dom"
import type { EventLog } from "sigil/log"
import { Panel } from "./PanelView.ts"

export { groupsOf, Panel } from "./PanelView.ts"
import { stylesheet } from "./theme.ts"

/**
 * The panel's Layer: lists the actors and the router of the app it is
 * provided to (`Inspector.layer`) and renders the panel in a shadow root on
 * `document.body` (`<sigil-devtools>`), removed when the Layer's Scope
 * closes. The panel renders unwatched: its own actors are not in the event
 * log, the replay or WebMCP, and it stays usable while the replay travels.
 * Provide it inside `EventLog.layer` (and `Replay.layer`, for the timeline)
 * and around the Layer that renders the app.
 */
export const layer: Layer.Layer<Inspector, never, EventLog> =
  Layer.effectDiscard(
    Effect.gen(function* () {
      const host = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const element = document.createElement("sigil-devtools")
          document.body.append(element)
          return element
        }),
        (element) => Effect.sync(() => element.remove()),
      )
      const root = host.attachShadow({ mode: "open" })
      const style = document.createElement("style")
      style.textContent = stylesheet()
      const container = document.createElement("div")
      root.append(style, container)
      yield* render(Panel(), container)
    }),
  ).pipe(Layer.provideMerge(Inspector.layer))
