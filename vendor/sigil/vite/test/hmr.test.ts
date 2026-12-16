// Drives a Vite dev server, whose API is Promises.
// @effect-diagnostics asyncFunction:skip-file
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the fixture app is written to disk
import fs from "node:fs"
import os from "node:os"
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the fixture app is written to disk
import path from "node:path"
import { sigil } from "@sigil/vite"
import {
  createServer,
  createServerModuleRunner,
  type ViteDevServer,
} from "vite"
import type { ModuleRunner } from "vite/module-runner"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { find } from "../src/hmr.ts"
import { parseSync } from "oxc-parser"

/**
 * Hot updates through a real Vite dev server: a small app is written to a
 * temporary directory, run by Vite's module runner (which takes HMR updates
 * as a browser does) into happy-dom's document, then its files are edited on
 * disk.
 */

const repo = path.resolve(import.meta.dirname, "../../..")

const machine = (schema: string) => `
import { Schema } from "effect"
import { valueMachine } from "sigil/machine"

export const counter = valueMachine({
  name: "counter",
  schema: ${schema},
  initial: 0,
  events: { Add: {} },
  on: { Add: (n) => n + 1 },
})
`

const counter = (heading: string) => `
import { Effect } from "effect"
import { h } from "sigil/dom"
import { component } from "sigil/render"
import { useMachine } from "sigil/machine"
import { counter } from "./machine.ts"

export const Counter = component(() =>
  Effect.gen(function* () {
    const count = yield* useMachine(counter)
    return h.section(
      h.h1(${JSON.stringify(heading)}),
      h.output(() => String(count.value())),
      h.button({ onClick: () => count.send.Add() }, "Add"),
      h.input({ "aria-label": "Note" }),
    )
  }),
)
`

const settings = (title: string) =>
  `export const title = ${JSON.stringify(title)}\n`

/** A module exporting a component and a value `main` reads. */
const banner = (text: string) => `
import { h } from "sigil/dom"
export const bannerText = ${JSON.stringify(text)}
export const Banner = () => h.p(bannerText)
`

/** A module exporting a component and a value nobody imports. */
const footer = (text: string) => `
import { h } from "sigil/dom"
export const footerNote = "unused"
export const Footer = () => h.footer(${JSON.stringify(text)})
`

const main = `
import { Effect } from "effect"
import { render } from "sigil/dom"
import { h } from "sigil/dom"
import { Counter } from "./Counter.ts"
import { title } from "./settings.ts"
import { Banner, bannerText } from "./Banner.ts"
import { Footer } from "./Footer.ts"

const runs = (globalThis.__sigilRuns = (globalThis.__sigilRuns ?? 0) + 1)
document.body.innerHTML = '<div id="app"></div>'
Effect.runFork(
  Effect.scoped(
    Effect.andThen(
      render(h.main({ "data-runs": String(runs), title, "aria-label": bannerText }, Counter(), Banner(), Footer()), document.getElementById("app")),
      Effect.never,
    ),
  ),
)
`

let dir: string
let server: ViteDevServer
let runner: ModuleRunner

/** Writes `file` in one step (a rename), so the watcher never reads it half written. */
const write = (file: string, code: string) => {
  const temp = path.join(dir, `.${file}.tmp`)
  fs.writeFileSync(temp, code)
  fs.renameSync(temp, path.join(dir, file))
}

const shown = (selector: string) =>
  document.querySelector(selector)?.textContent ?? undefined

describe("hot updates in vite dev", () => {
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "sigil-hmr-"))
    // The app resolves `sigil` and `effect` from the workspace.
    fs.symlinkSync(
      path.join(repo, "node_modules"),
      path.join(dir, "node_modules"),
    )
    write("machine.ts", machine("Schema.Number"))
    write("Counter.ts", counter("One"))
    write("settings.ts", settings("first"))
    write("Banner.ts", banner("hello"))
    write("Footer.ts", footer("first footer"))
    write("main.ts", main)
    server = await createServer({
      root: dir,
      configFile: false,
      logLevel: "silent",
      plugins: [sigil()],
      server: { watch: { usePolling: true, interval: 20 } },
    })
    runner = createServerModuleRunner(server.environments.ssr, {
      hmr: { logger: false },
    })
    await runner.import("/main.ts")
    await vi.waitFor(() => expect(shown("h1")).toBe("One"))
  })

  afterAll(async () => {
    await runner?.close()
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const click = (selector: string) =>
    (document.querySelector(selector) as HTMLElement).click()

  it("an edited component is redrawn without a reload and keeps its state and fields", async () => {
    click("button")
    click("button")
    const input = document.querySelector("input")!
    input.value = "typed before the edit"
    const page = document.querySelector("main")
    expect(shown("output")).toBe("2")

    write("Counter.ts", counter("Two"))
    await vi.waitFor(() => expect(shown("h1")).toBe("Two"), { timeout: 5000 })
    expect(shown("output")).toBe("2")
    expect(document.querySelector("input")!.value).toBe("typed before the edit")
    // No reload: the module that started the app ran once, and the page around the component stayed.
    expect(document.querySelector("main")).toBe(page)
    expect(page!.getAttribute("data-runs")).toBe("1")
  })

  it("a second edit right after the first (a formatter's rewrite) shows too", async () => {
    write("Counter.ts", counter("Saved"))
    // The save is shown; the rewrite comes within the watcher's 50 ms throttle of its change.
    await vi.waitFor(() => expect(shown("h1")).toBe("Saved"), {
      timeout: 5000,
      interval: 1,
    })
    write("Counter.ts", counter("Formatted"))
    await vi.waitFor(() => expect(shown("h1")).toBe("Formatted"), {
      timeout: 5000,
    })
    expect(shown("output")).toBe("2")
  })

  it("an edited machine is made again, from its old state while the Schema decodes it", async () => {
    write("machine.ts", machine("Schema.Number.check(Schema.isInt())"))
    // The component module that imports the machine runs again: its view is rebuilt.
    const before = document.querySelector("output")
    await vi.waitFor(
      () => expect(document.querySelector("output")).not.toBe(before),
      { timeout: 5000 },
    )
    expect(shown("output")).toBe("2")
    click("button")
    expect(shown("output")).toBe("3")

    write("machine.ts", machine("Schema.Number.check(Schema.isLessThan(1))"))
    await vi.waitFor(() => expect(shown("output")).toBe("0"), { timeout: 5000 })
    expect(document.querySelector("main")!.getAttribute("data-runs")).toBe("1")
  })

  it("a module with other exports is updated in place when its importers read only its components", async () => {
    write("Footer.ts", footer("second footer"))
    await vi.waitFor(() => expect(shown("footer")).toBe("second footer"), {
      timeout: 5000,
    })
    expect((globalThis as { __sigilRuns?: number }).__sigilRuns).toBe(1)
  })

  it("an edit nothing accepts reloads the app", async () => {
    write("settings.ts", settings("second"))
    // The module that starts the app runs again (a browser would load a fresh page).
    await vi.waitFor(
      () =>
        expect((globalThis as { __sigilRuns?: number }).__sigilRuns).toBe(2),
      { timeout: 30_000 },
    )
  }, 40_000)

  it("a module that exports a component and a value its importer reads reloads too", async () => {
    write("Banner.ts", banner("bye"))
    await vi.waitFor(
      () =>
        expect((globalThis as { __sigilRuns?: number }).__sigilRuns).toBe(3),
      { timeout: 30_000 },
    )
  }, 40_000)
})

const exportsOf = (code: string) =>
  find(parseSync("x.js", code, { lang: "js" }).program as never).exported

describe("which exports are components", () => {
  it("finds functions, component calls and Effect.fn under a capitalized name or the default export", () => {
    expect(
      exportsOf(`
        export const Page = (match) => h.h1("x")
        export const Item = component(() => h.li("x"))
        export const Body = Effect.fnUntraced(function* () {})
        export function Panel() {}
        const Local = () => h.p()
        export { Local as Renamed }
        export default (note) => h.p()
      `),
    ).toEqual(["Page", "Item", "Body", "Panel", "default", "Renamed"])
  })

  it("leaves values, Layers, Schemas, classes and lowercase functions alone", () => {
    expect(
      exportsOf(`
        export const App = Layer.effectDiscard(start())
        export const Note = Schema.Struct({})
        export class Notes extends Context.Service()("Notes") {}
        export const helper = () => 1
        export const Size = 3
      `),
    ).toEqual([])
  })

  it("a named default function declaration is exported as default", () => {
    expect(exportsOf(`export default function NotePage() {}`)).toEqual([
      "default",
    ])
  })
})
