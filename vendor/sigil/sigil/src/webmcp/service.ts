import type { Effect } from "effect"
import type { Tagged } from "../machine/machine.ts"
import type { Location } from "../router/history.ts"
import type { AnyRoute } from "../router/route.ts"
import type { RouterShape } from "../router/router.ts"

/**
 * WebMCP: a page registers tools that in-browser agents call
 * (`document.modelContext.registerTool`, the W3C Web Machine Learning CG
 * draft, https://webmachinelearning.github.io/webmcp/). `WebMcp.layer` adds
 * hooks to the app's `Instrumentation`: each actor that starts and the router
 * register their tools. An app without it carries none of the code that
 * makes tools.
 */

/** A tool's result, in MCP's shape: text for the model, and the data. */
export interface ToolResult {
  readonly content: ReadonlyArray<{
    readonly type: "text"
    readonly text: string
  }>
  readonly structuredContent?: { readonly [key: string]: unknown }
  readonly isError?: boolean
}

/** What `registerTool` takes (the draft's `ModelContextTool`). */
export interface ModelContextTool {
  readonly name: string
  readonly description: string
  readonly inputSchema?: object
  readonly annotations?: { readonly readOnlyHint?: boolean }
  readonly execute: (
    input: { readonly [key: string]: unknown },
    options?: { readonly signal?: AbortSignal },
  ) => Promise<ToolResult>
}

/** The part of the draft's `ModelContext` sigil uses. */
export interface ModelContext {
  readonly registerTool: (
    tool: ModelContextTool,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<unknown>
}

/** A running machine as its tools read it: its state, and the send of its handle. */
export interface MachineClient {
  readonly getSnapshot: () => Tagged
  readonly send: (event: Tagged) => void
  readonly subscribe: (listener: (state: Tagged) => void) => () => void
}

/** A machine `useMachine` started: what its tools read and send to. */
export interface MachineLike {
  readonly stateSchema: unknown
  readonly eventSchema: { readonly variants: object }
}

/** What the `navigate` tool reads of the router. */
export interface RouterLike {
  readonly navigate: RouterShape["navigate"]
  readonly settled: Effect.Effect<void>
  readonly location: () => Location
  readonly matches: () => ReadonlyArray<{
    readonly route: AnyRoute
    readonly status: () => string
  }>
}
