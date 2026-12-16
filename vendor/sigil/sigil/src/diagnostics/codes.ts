/**
 * Every mistake sigil reports, by code: what happened and what to do. Plain
 * data (and `SigilError`, from `effect`'s `Data`), so `scripts/check-docs.mjs` reads it to write the
 * errors table of `packages/sigil/AGENTS.md`. Each code is its own export, so
 * a bundle carries only the reports it can make.
 *
 * `kind` says when it is reported: `types` by tsc, `run` as a thrown error or
 * a logged failure, `warning` as a logged warning that changes nothing.
 */

import { Data } from "effect"

export interface Diagnostic {
  readonly code: string
  readonly kind: "types" | "run" | "warning"
  /** How the report starts, as a person or an agent sees it. */
  readonly shows: string
  readonly what: string
  readonly fix: string
}

export const SIGIL_MISSING_SERVICE: Diagnostic = {
  code: "SIGIL_MISSING_SERVICE",
  kind: "types",
  shows: "tsc: `Effect<…, never, Notes>` is not assignable / missing `Notes`",
  what: "A component, page or loader yields a service that nothing provides.",
  fix: "Provide its Layer to the Effect that calls `render` or `Router.layer`.",
}

export const SIGIL_NEEDS_RENDER: Diagnostic = {
  code: "SIGIL_NEEDS_RENDER",
  kind: "types",
  shows: "tsc: needs `render` (a scoped Effect) to provide",
  what: "A view that needs services was given to an `Unsafe` renderer.",
  fix: "Use `render` (or `renderTree`) instead of the `Unsafe` form.",
}

export const SIGIL_NO_RUNTIME: Diagnostic = {
  code: "SIGIL_NO_RUNTIME",
  kind: "run",
  shows: "[SIGIL_NO_RUNTIME]",
  what: "A component whose body is an Effect was built by `renderUnsafe` or `renderTreeUnsafe`.",
  fix: "Render it with `render`, `renderTree` or `mount` (scoped Effects).",
}

export const SIGIL_VIEW_OUTSIDE_RENDERER: Diagnostic = {
  code: "SIGIL_VIEW_OUTSIDE_RENDERER",
  kind: "run",
  shows: "[SIGIL_VIEW_OUTSIDE_RENDERER]",
  what: "A view was built with no renderer running, for example at module top level.",
  fix: "Build views inside `render` or `mount`, not at module top level.",
}

export const SIGIL_NO_ROUTER: Diagnostic = {
  code: "SIGIL_NO_ROUTER",
  kind: "run",
  shows: "[SIGIL_NO_ROUTER]",
  what: "A `Link` or an `Outlet` was rendered where no `Router` service is.",
  fix: "Render it inside `RouterView()`, or give it one with `provideService(view, Router, router)`.",
}

export const SIGIL_UNCHECKED_LOADER: Diagnostic = {
  code: "SIGIL_UNCHECKED_LOADER",
  kind: "run",
  shows: "[SIGIL_UNCHECKED_LOADER]",
  what: "A route loads data or has a fallback (`pendingComponent`, `notFoundComponent`, `errorComponent`) but neither it nor a route below it has a page, so their services are not checked.",
  fix: "Add `Route.page(route, (match) => …)` for it or a child.",
}

export const SIGIL_MISSING_PARAM: Diagnostic = {
  code: "SIGIL_MISSING_PARAM",
  kind: "run",
  shows: "[SIGIL_MISSING_PARAM]",
  what: "An href was printed without one of its route's path params.",
  fix: "Pass every param of the route: `route.href({ params: { … } })`.",
}

export const SIGIL_COMPONENT_FAILED: Diagnostic = {
  code: "SIGIL_COMPONENT_FAILED",
  kind: "run",
  shows: "[SIGIL_COMPONENT_FAILED]",
  what: "A component body failed, or waited, and no error boundary is above it.",
  fix: "Read the cause; load data with a `query` (`yield* query.use(arg)`), and handle failures with `recover`.",
}

export const SIGIL_NAVIGATION_FAILED: Diagnostic = {
  code: "SIGIL_NAVIGATION_FAILED",
  kind: "run",
  shows: "[SIGIL_NAVIGATION_FAILED]",
  what: "A loader, `beforeLoad` or page threw a defect during a navigation.",
  fix: "Read the cause below it; fail with a typed error instead of throwing.",
}

export const SIGIL_HYDRATION_MISMATCH: Diagnostic = {
  code: "SIGIL_HYDRATION_MISMATCH",
  kind: "warning",
  shows: "[SIGIL_HYDRATION_MISMATCH]",
  what: "The browser built another view than the server drew; the differing nodes were drawn again.",
  fix: "Render both from the same state: start the browser with `start(container)`, which hydrates `RouterView()` once the router took the server's state, and give routes a `schema`.",
}

export const SIGIL_DATA_NOT_SENT: Diagnostic = {
  code: "SIGIL_DATA_NOT_SENT",
  kind: "warning",
  shows: "[SIGIL_DATA_NOT_SENT]",
  what: "A route's loader ran on the server, but the route has no `schema`, so its data was not put in the page: the browser runs the loader again.",
  fix: "Give the route a `schema` for its data (`schema: Schema.Array(Note)`).",
}

export const SIGIL_NO_APP_MARKER: Diagnostic = {
  code: "SIGIL_NO_APP_MARKER",
  kind: "run",
  shows: "[SIGIL_NO_APP_MARKER]",
  what: "The template given to `renderDocument` has no `<!--app-->` marker, so the page has nowhere to go.",
  fix: 'Put `<!--app-->` inside the app\'s container in `index.html`: `<div id="app"><!--app--></div>`.',
}

export const SIGIL_LOADER_WATERFALL: Diagnostic = {
  code: "SIGIL_LOADER_WATERFALL",
  kind: "warning",
  shows: "[SIGIL_LOADER_WATERFALL]",
  what: "A `beforeLoad` took longer than `slowBeforeLoadMs`: every loader of the navigation waited for it, one step after the other.",
  fix: "Keep `beforeLoad` to checks and route context; load data in `loader`, where all the loaders of a navigation run in parallel.",
}

export const SIGIL_DEAD_LETTER: Diagnostic = {
  code: "SIGIL_DEAD_LETTER",
  kind: "warning",
  shows: "[SIGIL_DEAD_LETTER]",
  what: "An outbox write was refused by the server (it failed, not the network) and moved to the dead letters.",
  fix: "Show it to the user from `outbox.dead`, then `retry` or `discard` it.",
}

export const SIGIL_TOOL_REJECTED: Diagnostic = {
  code: "SIGIL_TOOL_REJECTED",
  kind: "warning",
  shows: "[SIGIL_TOOL_REJECTED]",
  what: "The browser refused to register a WebMCP tool (`document.modelContext.registerTool` rejected), so agents do not see it.",
  fix: "Read the cause: a tool of the same name registered outside sigil, or a page that is not a secure context.",
}

export const SIGIL_PORT_REJECTED: Diagnostic = {
  code: "SIGIL_PORT_REJECTED",
  kind: "warning",
  shows: "[SIGIL_PORT_REJECTED]",
  what: "A message came in through a port that its `incoming` Schema does not decode (or a socket frame that is not JSON); it was dropped before any machine saw it.",
  fix: "Send what the port's `incoming` Schema decodes (the Schema's issue follows `in:`), or change the Schema.",
}

export const SIGIL_HOT_STATE_DROPPED: Diagnostic = {
  code: "SIGIL_HOT_STATE_DROPPED",
  kind: "warning",
  shows: "[SIGIL_HOT_STATE_DROPPED]",
  what: "A hot update in `vite dev` changed a machine whose new state Schema does not decode the state its actor had, so the new actor started from its initial state.",
  fix: "Nothing, if the state's shape was meant to change; else keep the new Schema able to decode the old state (an optional field, a default).",
}

/** The report of `diagnostic`: `[CODE] what`, then where it happened, then what to do. */
export const report = (diagnostic: Diagnostic, where?: string): string =>
  [
    `[${diagnostic.code}] ${diagnostic.what}`,
    ...(where === undefined ? [] : [`  in: ${where}`]),
    `  fix: ${diagnostic.fix}`,
  ].join("\n")

/**
 * A mistake sigil throws, while a view is built or a router is made: a
 * defect, never a typed failure. Its message is the report of `code`. It is
 * a `Data.TaggedError`, so Effect code that sees it (a defect it catches, a
 * test) tells it apart with `_tag` and `Effect.catchTag("SigilError")`.
 */
export class SigilError extends Data.TaggedError("SigilError")<{
  readonly code: string
  readonly message: string
}> {
  constructor(diagnostic: Diagnostic, where?: string) {
    super({ code: diagnostic.code, message: report(diagnostic, where) })
  }
}
