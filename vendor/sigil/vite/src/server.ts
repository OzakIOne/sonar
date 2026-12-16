import {
  isRunnableDevEnvironment,
  type Connect,
  type Plugin,
  type PreviewServer,
  type ViteDevServer,
} from "vite"

/**
 * The `server` option of `sigil()`: the app's server entry answers page
 * requests (and server functions) in `vite dev` and `vite preview`, and
 * `vite build` builds it with the client.
 *
 * The server entry's `export default` is a Layer of `HttpRouter` routes (its
 * services provided), such as a `GET /*` that answers with `renderDocument`
 * and `serverFns(...)` merged in (`Layer.provideMerge`: it gives those
 * requests their `ServerFns`). `virtual:sigil/template` is the app's `index.html`
 * with Vite's asset tags: the dev one in `vite dev`, the built one after a
 * build.
 *
 * The server handler is what the build makes of the entry:
 *
 * - `node` (the default): `dist/server/index.js` serves the app with Node
 *   (`node dist/server/index.js`, on `PORT`, 3000 by default): the files of
 *   `dist/client`, then the entry's routes. `handler.js` exports the same
 *   app as `app` (a Layer of routes) and `listener` (a Node request listener).
 * - `web`: `dist/server/index.js` is one module whose `export default` is
 *   `{ fetch }` (`HttpRouter.toWebHandler`), with no Node import: a Worker's
 *   entry. The platform serves `dist/client` (Workers Assets).
 *
 * - `vite dev`: Vite answers modules and assets first; every other request
 *   goes to the entry, loaded again after an edit.
 * - `vite preview`: `node`: every request goes to the built `listener`;
 *   `web`: the files of `dist/client`, then the built `fetch`.
 */
export interface ServerOptions {
  /** The server entry, from the app's root: `"./src/server.ts"`. */
  readonly entry: string
  /** The server handler the build makes: a Node server (`"node"`, the default) or a Web Fetch handler (`"web"`). */
  readonly handler?: "node" | "web"
}

// The plugin runs in Node; it reads files without an import of Node built-ins.
const fs = process.getBuiltinModule("node:fs/promises")
const path = process.getBuiltinModule("node:path")
const url = process.getBuiltinModule("node:url")
const stream = process.getBuiltinModule("node:stream")

const templateId = "virtual:sigil/template"
const handlerId = "virtual:sigil/handler"
const mainId = "virtual:sigil/main"

type IncomingMessage = Connect.IncomingMessage
type ServerResponse = Parameters<Connect.NextHandleFunction>[1]
type Listener = (request: IncomingMessage, response: ServerResponse) => void
type Fetch = (request: Request) => Promise<Response>

/** What the handler module exports: the entry's routes as a Node listener (`node`) or a `fetch` (`web`). */
interface HandlerModule {
  readonly listener?: Listener
  readonly fetch?: Fetch
  readonly dispose: () => Promise<void>
}

/**
 * The `node` handler module: the entry's routes as a Node request listener
 * (Effect's `NodeHttpServer.makeHandler`) and `app`, the Layer `index.js`
 * serves; built, the client's files come first.
 */
const nodeHandlerSource = (entry: string, built: boolean): string =>
  [
    `import entry from ${JSON.stringify(entry)}`,
    `import { Context, Effect, Exit, Layer, Scope } from "effect"`,
    `import { HttpMiddleware, HttpRouter, HttpStaticServer } from "effect/http"`,
    `import { NodeHttpServer } from "@effect/platform-node"`,
    ...(built
      ? [
          `import { fileURLToPath } from "node:url"`,
          // A request for a file of the client build gets it; the others go to the entry's routes.
          `const files = HttpRouter.middleware(`,
          `  Effect.map(`,
          `    HttpStaticServer.make({ root: fileURLToPath(new URL("../client", import.meta.url)), index: undefined }),`,
          `    (files) => (app) => Effect.catchIf(files, (error) => error.reason?._tag === "RouteNotFound", () => app),`,
          `  ),`,
          `  { global: true },`,
          `)`,
          `export const app = Layer.merge(entry, files)`,
        ]
      : [`export const app = entry`]),
    `const scope = Scope.makeUnsafe()`,
    // The entry's services are the handlers' services, as with `HttpRouter.serve`.
    `export const listener = await Effect.runPromise(`,
    `  Effect.gen(function* () {`,
    `    const services = yield* Layer.buildWithScope(Layer.provideMerge(app, HttpRouter.layer), scope)`,
    `    const httpEffect = Effect.provide(Context.get(services, HttpRouter.HttpRouter).asHttpEffect(), services)`,
    `    return yield* NodeHttpServer.makeHandler(httpEffect, { scope, middleware: HttpMiddleware.logger })`,
    `  }).pipe(Effect.provide(NodeHttpServer.layerHttpServices)),`,
    `)`,
    `export const dispose = () => Effect.runPromise(Scope.close(scope, Exit.void))`,
  ].join("\n")

/**
 * The `web` handler module: the entry's routes as a Web Fetch handler
 * (`HttpRouter.toWebHandler`), its services built when the module loads.
 */
const webHandlerSource = (entry: string): string =>
  [
    `import entry from ${JSON.stringify(entry)}`,
    `import { HttpRouter } from "effect/http"`,
    `const web = HttpRouter.toWebHandler(entry)`,
    `export const fetch = (request) => web.handler(request)`,
    `export const dispose = web.dispose`,
  ].join("\n")

/** `node dist/server/index.js`: the app on a Node HTTP server. */
const nodeMainSource = [
  `import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"`,
  `import { Layer } from "effect"`,
  `import { HttpRouter } from "effect/http"`,
  `import { createServer } from "node:http"`,
  `import { app } from ${JSON.stringify(handlerId)}`,
  `const port = Number(process.env.PORT ?? 3000)`,
  `HttpRouter.serve(app).pipe(`,
  `  Layer.provide(NodeHttpServer.layer(createServer, { port })),`,
  `  Layer.launch,`,
  `  NodeRuntime.runMain,`,
  `)`,
].join("\n")

/** `dist/server/index.js` of the `web` handler: a Worker's entry, `export default { fetch }`. */
const webMainSource = [
  `import { fetch } from ${JSON.stringify(handlerId)}`,
  `export default { fetch: (request) => fetch(request) }`,
].join("\n")

/**
 * A Node request answered by a Web Fetch handler: its URL, method, headers
 * and body as a `Request` (aborted when the client goes before the answer
 * ends), the `Response`'s status, headers and streamed body written back.
 */
const fromFetch =
  (handle: Fetch) =>
  (
    request: IncomingMessage,
    response: ServerResponse,
    next: (error?: unknown) => void,
  ): void => {
    const aborted = new AbortController()
    response.once("close", () => {
      if (!response.writableFinished) aborted.abort()
    })
    const headers = new Headers()
    for (const [name, value] of Object.entries(request.headers)) {
      // HTTP/2's pseudo-headers (`:path`) are not headers of a Request.
      if (value === undefined || name.startsWith(":")) continue
      for (const one of Array.isArray(value) ? value : [value])
        headers.append(name, one)
    }
    const encrypted = (request.socket as { encrypted?: boolean }).encrypted
    const origin = `${encrypted === true ? "https" : "http"}://${request.headers.host ?? "localhost"}`
    const method = request.method ?? "GET"
    const body =
      method === "GET" || method === "HEAD"
        ? {}
        : {
            body: stream.Readable.toWeb(request) as ReadableStream<Uint8Array>,
            duplex: "half",
          }
    handle(
      new Request(new URL(request.url ?? "/", origin), {
        method,
        headers,
        signal: aborted.signal,
        ...body,
      }),
    ).then(
      (answer) => {
        response.statusCode = answer.status
        response.statusMessage = answer.statusText
        answer.headers.forEach((value, name) => {
          if (name !== "set-cookie") response.setHeader(name, value)
        })
        const cookies = answer.headers.getSetCookie()
        if (cookies.length > 0) response.setHeader("set-cookie", cookies)
        if (answer.body === null) return response.end()
        stream.Readable.fromWeb(
          answer.body as Parameters<typeof stream.Readable.fromWeb>[0],
        ).pipe(response)
      },
      (error: unknown) => next(error),
    )
  }

/** Answers with the module's handler, or passes a module that failed to load to Vite. */
const answer =
  (load: () => Promise<HandlerModule>) =>
  (
    request: IncomingMessage,
    response: ServerResponse,
    next: (error?: unknown) => void,
  ) => {
    load().then(
      (module) =>
        module.fetch === undefined
          ? module.listener!(request, response)
          : fromFetch(module.fetch)(request, response, next),
      (error: unknown) => next(error),
    )
  }

export const serverPlugin = (options: ServerOptions): Plugin => {
  const web = options.handler === "web"
  let root = process.cwd()
  let dev: ViteDevServer | undefined
  // `index.html` in dev, the client build's after it.
  let templateFile = ""
  let built = false
  // The app's `build.outDir` (`dist` by default) holds `client/` and `server/`.
  let outDir = "dist"
  return {
    name: "sigil:server",
    sharedDuringBuild: true,
    config: (config, { command, isPreview }) => {
      outDir = config.build?.outDir ?? "dist"
      const ssr = config.environments?.ssr?.build
      // Another plugin (or the app) that already chose the server build's input, such as
      // `@cloudflare/vite-plugin` with the Worker's `main`, keeps it.
      const input =
        (ssr?.rolldownOptions?.input ?? ssr?.rollupOptions?.input)
          ? {}
          : {
              input: web
                ? { index: mainId }
                : { index: mainId, handler: handlerId },
            }
      return {
        // In dev, page requests that Vite does not answer reach the entry; in preview, the node
        // handler serves the client's files itself, the web one after Vite's.
        appType: isPreview && !web ? "mpa" : "custom",
        builder: {},
        environments: {
          client: { build: { outDir: path.join(outDir, "client") } },
          ssr: {
            // A Worker has no packages to import: every dependency goes in its module, in
            // the build packages make for Workers (the conditions `@cloudflare/vite-plugin` uses).
            ...(web && command === "build"
              ? {
                  resolve: {
                    noExternal: true,
                    conditions: ["workerd", "worker", "module", "browser"],
                  },
                }
              : {}),
            build: {
              outDir: path.join(outDir, "server"),
              copyPublicDir: false,
              rolldownOptions: {
                ...input,
                // Next to the entries: the handler finds `../client` from its own URL.
                output: { chunkFileNames: "[name]-[hash].js" },
              },
            },
          },
        },
      }
    },
    configResolved: (config) => {
      root = config.root
      templateFile = path.join(root, "index.html")
    },
    resolveId: (source) =>
      source === templateId || source === handlerId || source === mainId
        ? `\0${source}`
        : undefined,
    load(id) {
      if (id === `\0${templateId}`) {
        const server = dev
        if (server !== undefined) this.addWatchFile(templateFile)
        return fs
          .readFile(templateFile, "utf8")
          .then((html) =>
            server === undefined ? html : server.transformIndexHtml("/", html),
          )
          .then((html) => `export default ${JSON.stringify(html)}`)
      }
      if (id === `\0${handlerId}`) {
        const entry = path.resolve(root, options.entry)
        return web ? webHandlerSource(entry) : nodeHandlerSource(entry, built)
      }
      if (id === `\0${mainId}`) return web ? webMainSource : nodeMainSource
      return undefined
    },
    configureServer(server) {
      dev = server
      const ssr = server.environments.ssr
      // An ssr environment that does not run in Vite's process (a Worker's, from
      // `@cloudflare/vite-plugin`) answers requests itself.
      if (ssr === undefined || !isRunnableDevEnvironment(ssr)) return undefined
      let current: HandlerModule | undefined
      const load = () =>
        ssr.runner.import<HandlerModule>(handlerId).then((module) => {
          // A new module: an edit evaluated the entry again.
          if (module !== current) {
            void current?.dispose()
            current = module
          }
          return module
        })
      server.httpServer?.once("close", () => void current?.dispose())
      // Returned, so it runs after Vite's own middlewares.
      return () => {
        server.middlewares.use(answer(load))
      }
    },
    configurePreviewServer(server: PreviewServer) {
      const file = path.resolve(
        root,
        outDir,
        web ? "server/index.js" : "server/handler.js",
      )
      const module = import(url.pathToFileURL(file).href).then(
        (module: { default?: { fetch: Fetch } } & HandlerModule) =>
          web
            ? { fetch: module.default!.fetch, dispose: () => Promise.resolve() }
            : module,
      )
      if (!web) {
        server.middlewares.use(answer(() => module))
        return undefined
      }
      // Returned, so the client's files (Vite's static middleware) come first, as Workers Assets do.
      return () => {
        server.middlewares.use(answer(() => module))
      }
    },
    buildApp(builder) {
      const { client, ssr } = builder.environments
      // An environment another plugin's `buildApp` built (a Worker's) is not built again.
      const build = (environment: typeof client) =>
        environment!.isBuilt
          ? Promise.resolve()
          : builder.build(environment!).then(() => {})
      return build(client).then(() => {
        templateFile = path.join(
          path.resolve(root, client!.config.build.outDir),
          "index.html",
        )
        built = true
        return build(ssr)
      })
    },
  }
}
