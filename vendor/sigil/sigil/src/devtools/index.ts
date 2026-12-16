/**
 * The devtools. On the Node server, `Devtools.layer({ path })` adds
 * `POST`/`GET ${path}/log` and an MCP server at `${path}/mcp` to the app's
 * `HttpRouter`; in the browser, `Devtools.layerClient({ url, page })` posts
 * what the `EventLog` records there and applies agents' travel requests to
 * the `Replay`. `Inspector` lists the running actors and the router for an
 * in-page panel (`@sigil/devtools`).
 */
export * as Devtools from "./api.ts"
export {
  Inspector,
  type InspectorShape,
  type LiveActor,
  unwatched,
} from "./inspector.ts"
