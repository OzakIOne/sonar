import { Effect, Layer } from "effect"
import { layer as hooks } from "../instrumentation/instrumentation.ts"
import type { ToolsOptions } from "../machine/signal.ts"
import { navigateTool } from "./navigate.ts"
import type { ModelContext } from "./service.ts"
import { machineTools, makeRegistry } from "./tools.ts"

export type { ToolsOptions } from "../machine/signal.ts"
export type { ModelContext } from "./service.ts"

/**
 * Registers tools on `modelContext` (a page's, a polyfill's, a test's fake):
 * each running machine's events, `run` and state, until it stops, and the
 * router's `navigate`.
 */
export const layerFor = (modelContext: ModelContext): Layer.Layer<never> =>
  hooks(
    "sigil/webmcp",
    Effect.sync(() => {
      const registry = makeRegistry(modelContext)
      return {
        actor: ({ machine, name, tools }) =>
          Effect.succeed({
            started: ({ actor }) =>
              machineTools(
                registry,
                machine,
                actor,
                name,
                tools as ToolsOptions | false | undefined,
              ),
          }),
        router: ({ router, routes }) => navigateTool(registry, routes, router),
      }
    }),
  )

/**
 * Registers tools on the page's `document.modelContext`; where there is none,
 * nothing. Provide it around the Layers that render and that make the router.
 */
export const layer: Layer.Layer<never> = Layer.unwrap(
  Effect.sync(() => {
    const modelContext = (
      globalThis as {
        readonly document?: { readonly modelContext?: ModelContext }
      }
    ).document?.modelContext
    return modelContext === undefined ? Layer.empty : layerFor(modelContext)
  }),
)
export type { ModelContextTool, ToolResult } from "./service.ts"
