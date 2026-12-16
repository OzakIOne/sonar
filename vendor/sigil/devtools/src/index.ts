import { Effect, Layer } from "effect"
import type { EventLog } from "sigil/log"

/**
 * sigil's in-page devtools. `DevtoolsPanel.layer`, provided inside
 * `EventLog.layer` (and `Replay.layer`) and around the Layer that renders the
 * app, adds a panel to the page in `vite dev`: the live actors and their
 * state, the event log, the router, the diagnostics and the replay timeline.
 * In a production build it is `Layer.empty` and the panel's code is not in
 * the bundle (it is imported only behind `import.meta.env.DEV`).
 */
export const DevtoolsPanel: {
  readonly layer: Layer.Layer<never, never, EventLog>
} = {
  layer: import.meta.env.DEV
    ? Layer.unwrap(
        Effect.map(
          Effect.promise(() => import("./panel.ts")),
          (panel) => panel.layer as Layer.Layer<never, never, EventLog>,
        ),
      )
    : Layer.empty,
}
