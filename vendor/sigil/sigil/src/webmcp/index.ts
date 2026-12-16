/**
 * WebMCP tools for every action: `WebMcp.layer` at the app's root registers
 * each running machine's events, `run` and state, and the router's
 * `navigate`, on `document.modelContext`. `WebMcp.layerFor(modelContext)`
 * registers them on a given model context (a test's fake, a polyfill).
 */
export * as WebMcp from "./webmcp.ts"
