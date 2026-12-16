// Drives Vite's builder, dev and preview servers, whose API is Promises.
// @effect-diagnostics asyncFunction:skip-file
// Requests the servers as a browser does.
// @effect-diagnostics globalFetch:skip-file
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the fixture app is written to disk
import fs from "node:fs"
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the fixture app is written to disk
import path from "node:path"
import { pathToFileURL } from "node:url"
import { sigil } from "@sigil/vite"
import { parseSync } from "oxc-parser"
import { createBuilder, createServer, preview } from "vite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

/**
 * The `web` server handler (`server: { entry, handler: "web" }`) through
 * Vite itself: a small app is written to a temporary directory, built, served
 * by `vite preview` and by `vite dev`.
 */

const files: Record<string, string> = {
  "package.json": `{ "type": "module" }\n`,
  "index.html": `<!doctype html>
<html lang="en">
  <head><title>worker</title></head>
  <body>
    <div id="app"><!--app--></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`,
  "src/main.ts": `document.title = "started"\n`,
  "src/worker.ts": `
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { h } from "sigil/dom"
import { Route } from "sigil/router"
import { renderDocument } from "sigil/server"
import template from "virtual:sigil/template"

const rootRoute = Route.root()
const pages = [Route.page(rootRoute, () => h.h1("Rendered by fetch"))]

const echo = HttpRouter.add("POST", "/echo", (request) =>
  Effect.map(request.text, (text) =>
    HttpServerResponse.text(text.toUpperCase(), { headers: { "x-echo": "yes" } }),
  ),
)

export default HttpRouter.add("GET", "/*", (request) =>
  renderDocument(request.url, { root: rootRoute, pages, template }),
).pipe(Layer.merge(echo), Layer.provideMerge(Reactivity.layer))
`,
}

let dir: string

const write = (root: string) => {
  for (const [file, code] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), code)
  }
}

const config = (root: string) => ({
  root,
  configFile: false as const,
  logLevel: "silent" as const,
  plugins: [sigil({ server: { entry: "./src/worker.ts", handler: "web" } })],
})

beforeAll(() => {
  // In the package, not the system's temporary directory: Vitest imports the built server only from
  // under its root. The app resolves `sigil` and `effect` from the workspace.
  const temp = path.join(import.meta.dirname, "../.tmp")
  fs.mkdirSync(temp, { recursive: true })
  dir = fs.mkdtempSync(path.join(temp, "web-"))
  write(dir)
})

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

/** Every module the built server imports, statically or dynamically, as parsed. */
const specifiers = (code: string) => {
  const { module } = parseSync("index.js", code, { lang: "js" })
  return [
    ...module.staticImports.map((each) => each.moduleRequest.value),
    ...module.dynamicImports.map((each) =>
      code.slice(each.moduleRequest.start, each.moduleRequest.end),
    ),
  ]
}

describe("the web server handler", () => {
  it("vite build writes one Worker module, export default { fetch }, with no Node import, that renders the page", async () => {
    const builder = await createBuilder(config(dir))
    await builder.buildApp()
    const server = path.join(dir, "dist/server")
    expect(fs.readdirSync(server)).toEqual(["index.js"])
    expect(fs.existsSync(path.join(dir, "dist/client/index.html"))).toBe(true)
    const code = fs.readFileSync(path.join(server, "index.js"), "utf8")
    // Every dependency is in it: nothing to resolve, nothing from Node.
    expect(specifiers(code)).toEqual([])
    expect(code).not.toMatch(/\b(?:require|import)\(\s*["']node:/)
    expect(code).not.toContain("@effect/platform-node")
    expect(code).not.toContain("HttpStaticServer")

    const worker = (
      (await import(pathToFileURL(path.join(server, "index.js")).href)) as {
        default: { fetch: (request: Request) => Promise<Response> }
      }
    ).default
    const response = await worker.fetch(new Request("http://x/"))
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("text/html")
    const html = await response.text()
    expect(html).toContain("<h1>Rendered by fetch</h1>")
    // The template is the client build's: its script is the built one.
    const script = /<script type="module"[^>]*src="([^"]+)"/.exec(html)?.[1]
    expect(script).toMatch(/^\/assets\/.+\.js$/)
    const posted = await worker.fetch(
      new Request("http://x/echo", { method: "POST", body: "hello" }),
    )
    expect(await posted.text()).toBe("HELLO")
  }, 60_000)

  it("vite preview serves the client's files, then the built fetch", async () => {
    const server = await preview({
      ...config(dir),
      preview: { port: 0 },
    })
    try {
      const base = server.resolvedUrls!.local[0]!
      const page = await fetch(base)
      const html = await page.text()
      expect(page.status).toBe(200)
      expect(html).toContain("<h1>Rendered by fetch</h1>")
      const script = /<script type="module"[^>]*src="([^"]+)"/.exec(html)![1]!
      const asset = await fetch(new URL(script, base))
      expect(asset.status).toBe(200)
      expect(asset.headers.get("content-type")).toContain("javascript")
      expect(await asset.text()).toContain("started")
    } finally {
      await server.close()
    }
  }, 30_000)

  it("vite dev answers page requests and posted bodies through the entry's fetch", async () => {
    const server = await createServer({
      ...config(dir),
      server: { port: 0 },
    })
    await server.listen()
    try {
      const base = server.resolvedUrls!.local[0]!
      const page = await fetch(new URL("/", base))
      const html = await page.text()
      expect(page.status, html).toBe(200)
      expect(page.headers.get("content-type")).toContain("text/html")
      expect(html).toContain("<h1>Rendered by fetch</h1>")
      // The dev template: Vite's client and the source entry.
      expect(html).toContain("/@vite/client")
      expect(html).toContain('src="/src/main.ts"')
      const posted = await fetch(new URL("/echo", base), {
        method: "POST",
        body: "from node",
      })
      expect(posted.headers.get("x-echo")).toBe("yes")
      expect(await posted.text()).toBe("FROM NODE")
    } finally {
      await server.close()
    }
  }, 30_000)
})
