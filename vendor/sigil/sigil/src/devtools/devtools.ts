import { Context, Effect, Layer, Schema } from "effect"
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import * as codes from "../diagnostics/codes.ts"
import { Entry, Kind } from "../log/entry.ts"
import { Batch, BatchReply, Travel } from "./wire.ts"

/**
 * The Node side of the event log. Pages running `Devtools.layerClient` post
 * their entries to `${path}/log`; the devtools keep them per page and answer
 * agents through an MCP server at `${path}/mcp`. An agent's `go_to` waits
 * in the store until the page's next post, whose reply carries it.
 */

/** An entry with the page it came from. */
export const PageEntry = Schema.Struct({
  page: Schema.String,
  ...Entry.fields,
})
export type PageEntry = typeof PageEntry.Type

export const PageSummary = Schema.Struct({
  page: Schema.String,
  href: Schema.optionalKey(Schema.String),
  entries: Schema.Number,
  lastSeq: Schema.Number,
  firstAt: Schema.Number,
  lastAt: Schema.Number,
})
export type PageSummary = typeof PageSummary.Type

interface Page {
  href: string | undefined
  entries: Array<Entry>
  travel: Array<Travel>
}

/** The entries received, per page. */
class Store extends Context.Service<
  Store,
  {
    /** Keeps the batch's new entries; returns the travel requests waiting for its page. */
    readonly add: (batch: Batch) => ReadonlyArray<Travel>
    /** Queues a travel request for `page`; false when no such page posted. */
    readonly travel: (page: string, request: Travel) => boolean
    readonly pages: () => ReadonlyArray<PageSummary>
    /** Every entry, ordered by time then by seq. */
    readonly entries: (page?: string) => ReadonlyArray<PageEntry>
  }
>()("sigil/devtools/Store") {}

const storeLayer = (capacity: number) =>
  Layer.sync(Store, () => {
    const pages = new Map<string, Page>()
    return Store.of({
      add: (batch) => {
        let page = pages.get(batch.page)
        if (page === undefined)
          pages.set(
            batch.page,
            (page = { href: batch.href, entries: [], travel: [] }),
          )
        if (batch.href !== undefined) page.href = batch.href
        // A resent batch carries entries already kept: keep each seq once.
        const last = page.entries.at(-1)?.seq ?? 0
        for (const entry of batch.entries)
          if (entry.seq > last) page.entries.push(entry)
        if (page.entries.length > capacity)
          page.entries.splice(0, page.entries.length - capacity)
        return page.travel.splice(0)
      },
      travel: (id, request) => {
        const page = pages.get(id)
        if (page === undefined) return false
        page.travel.push(request)
        return true
      },
      pages: () =>
        [...pages].flatMap(([id, page]) => {
          const first = page.entries[0]
          const last = page.entries.at(-1)
          return first === undefined || last === undefined
            ? []
            : [
                {
                  page: id,
                  ...(page.href === undefined ? {} : { href: page.href }),
                  entries: page.entries.length,
                  lastSeq: last.seq,
                  firstAt: first.at,
                  lastAt: last.at,
                },
              ]
        }),
      entries: (only) =>
        [...pages]
          .filter(([id]) => only === undefined || id === only)
          .flatMap(([id, page]) =>
            page.entries.map((entry) => ({ page: id, ...entry })),
          )
          .sort((a, b) => a.at - b.at || a.seq - b.seq),
    })
  })

const Entries = Schema.Struct({ entries: Schema.Array(PageEntry) })

const Diagnostic = Schema.Struct({
  page: Schema.String,
  seq: Schema.Number,
  at: Schema.Number,
  code: Schema.String,
  where: Schema.optionalKey(Schema.String),
  level: Schema.optionalKey(Schema.String),
  what: Schema.optionalKey(Schema.String),
  fix: Schema.optionalKey(Schema.String),
  traceId: Schema.optionalKey(Schema.String),
})

/** The tools agents call. */
export const DevtoolsToolkit = Toolkit.make(
  Tool.make("list_pages", {
    description:
      "The pages that sent event log entries: id, URL, entry count, last seq.",
    success: Schema.Struct({ pages: Schema.Array(PageSummary) }),
  }),
  Tool.make("get_log", {
    description:
      "Event log entries (navigate, loader, reload, invalidate, transition, diagnostic), oldest first. Filter by page, kinds, and seq (entries after `since`).",
    parameters: Schema.Struct({
      page: Schema.optionalKey(Schema.String),
      kinds: Schema.optionalKey(Schema.Array(Kind)),
      since: Schema.optionalKey(Schema.Number),
      limit: Schema.optionalKey(Schema.Number),
    }),
    success: Entries,
  }),
  Tool.make("get_trace", {
    description:
      "Every entry recorded under one trace id (a navigation and its loaders), in order.",
    parameters: Schema.Struct({ traceId: Schema.String }),
    success: Entries,
  }),
  Tool.make("get_recording", {
    description:
      "One page's recording, oldest first: every entry, with each machine actor's start (`actor`) and each transition carrying the Schema-encoded event (`fields`) and resulting state (`state`). Pass a seq of a `transition` or `navigate` commit to go_to.",
    parameters: Schema.Struct({ page: Schema.String }),
    success: Schema.Struct({ entries: Schema.Array(Entry) }),
  }),
  Tool.make("go_to", {
    description:
      "Shows a page as it was right after entry `seq` (time travel): every machine in its recorded state, the router at its recorded location; the page ignores user events meanwhile. Without `seq`, the page goes back to live. Applied at the page's next post (within 250 ms).",
    parameters: Schema.Struct({
      page: Schema.String,
      seq: Schema.optionalKey(Schema.Number),
    }),
    success: Schema.Struct({ queued: Schema.Boolean }),
  }),
  Tool.make("get_diagnostics", {
    description:
      "The diagnostics sigil reported, each with what happened and how to fix it.",
    parameters: Schema.Struct({
      page: Schema.optionalKey(Schema.String),
    }),
    success: Schema.Struct({ diagnostics: Schema.Array(Diagnostic) }),
  }),
)

const byCode = new Map(
  Object.values(codes).flatMap((value) =>
    typeof value === "object" && value !== null && "code" in value
      ? [[value.code, value] as const]
      : [],
  ),
)

const detailField = (detail: unknown, key: string) => {
  if (typeof detail !== "object" || detail === null || !(key in detail))
    return {}
  const value = (detail as Record<string, unknown>)[key]
  return typeof value === "string" ? { [key]: value } : {}
}

const handlers = DevtoolsToolkit.toLayer(
  Effect.gen(function* () {
    const store = yield* Store
    return DevtoolsToolkit.of({
      list_pages: () => Effect.sync(() => ({ pages: store.pages() })),
      get_log: (args) =>
        Effect.sync(() => {
          const entries = store
            .entries(args.page)
            .filter(
              (entry) =>
                (args.kinds === undefined || args.kinds.includes(entry.kind)) &&
                (args.since === undefined || entry.seq > args.since),
            )
          return {
            entries:
              args.limit === undefined
                ? entries
                : entries.slice(0, Math.max(0, args.limit)),
          }
        }),
      get_trace: ({ traceId }) =>
        Effect.sync(() => ({
          entries: store.entries().filter((entry) => entry.traceId === traceId),
        })),
      get_recording: ({ page }) =>
        Effect.sync(() => ({
          entries: store
            .entries(page)
            .map(({ page: _page, ...entry }) => entry),
        })),
      go_to: ({ page, seq }) =>
        Effect.sync(() => ({
          queued: store.travel(page, seq === undefined ? {} : { seq }),
        })),
      get_diagnostics: (args) =>
        Effect.sync(() => ({
          diagnostics: store
            .entries(args.page)
            .filter((entry) => entry.kind === "diagnostic")
            .map((entry) => {
              const known = byCode.get(entry.name)
              return {
                page: entry.page,
                seq: entry.seq,
                at: entry.at,
                code: entry.name,
                ...detailField(entry.detail, "where"),
                ...detailField(entry.detail, "level"),
                ...(known === undefined
                  ? {}
                  : { what: known.what, fix: known.fix }),
                ...(entry.traceId === undefined
                  ? {}
                  : { traceId: entry.traceId }),
              }
            }),
        })),
    })
  }),
)

const decodeBatch = Schema.decodeUnknownEffect(Batch)
const encodeReply = Schema.encodeSync(BatchReply)

const routes = (path: `/${string}`) =>
  HttpRouter.use((router) =>
    Effect.gen(function* () {
      const store = yield* Store
      yield* router.add(
        "POST",
        `${path}/log`,
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest
          const batch = yield* request.json.pipe(Effect.flatMap(decodeBatch))
          const travel = store.add(batch)
          return HttpServerResponse.jsonUnsafe(encodeReply({ travel }))
        }).pipe(
          Effect.orElseSucceed(() =>
            HttpServerResponse.text("not an event log batch", { status: 400 }),
          ),
        ),
      )
      yield* router.add(
        "GET",
        `${path}/log`,
        Effect.sync(() =>
          HttpServerResponse.jsonUnsafe({
            pages: store.pages(),
            entries: store.entries(),
          }),
        ),
      )
    }),
  )

export interface DevtoolsOptions {
  /** Where the routes live (`/__sigil`): `POST`/`GET ${path}/log`, MCP at `${path}/mcp`. */
  readonly path?: `/${string}`
  /** Entries kept per page (10 000). */
  readonly capacity?: number
}

/**
 * Adds the devtools routes to the app's `HttpRouter`: the intake pages post
 * to, the log as JSON, and the MCP server.
 */
export const layer = (options: DevtoolsOptions = {}) => {
  const path = options.path ?? "/__sigil"
  return Layer.mergeAll(
    routes(path),
    McpServer.layerHttp({
      name: "sigil-devtools",
      version: "0.0.0",
      path: `${path}/mcp`,
      protocols: [
        McpProtocol.v2025_11_25,
        McpProtocol.v2025_06_18,
        McpProtocol.v2025_03_26,
      ],
      registrations: McpServer.toolkit(DevtoolsToolkit).pipe(
        Layer.provide(handlers),
      ),
    }),
  ).pipe(Layer.provide(storeLayer(options.capacity ?? 10_000)))
}
