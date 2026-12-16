import { describe, expect, it } from "vitest"
import * as kit from "@sigil/kit"
import * as style from "@sigil/style"
import * as styleNative from "@sigil/style/native"
import * as styleTerminal from "@sigil/style/terminal"
import * as diagnostics from "sigil/diagnostics"
import * as dom from "sigil/dom"
import * as host from "sigil/host"
import * as fn from "sigil/fn"
import * as machine from "sigil/machine"
import * as render from "sigil/render"
import * as router from "sigil/router"
import * as signal from "sigil/signal"
import * as live from "sigil/live"
import * as query from "sigil/query"
import * as server from "sigil/server"
import * as outbox from "sigil/outbox"
import * as online from "sigil/online"
import * as log from "sigil/log"
import * as devtools from "sigil/devtools"
import * as replay from "sigil/replay"
import * as tree from "sigil/tree"
import * as webmcp from "sigil/webmcp"
import * as test from "sigil/test"

const { readFileSync } = process.getBuiltinModule("node:fs")
const { join } = process.getBuiltinModule("node:path")
const agents = readFileSync(join(import.meta.dirname, "../AGENTS.md"), "utf8")

const namespaces = new Set([
  "Route",
  "Router",
  "History",
  "Query",
  "Live",
  "Outbox",
  "Scene",
  "ServerFn",
])

/** packages/sigil/AGENTS.md is the API page agents read: every runtime export must be in it. */
describe("AGENTS.md", () => {
  const modules = {
    signal,
    render,
    dom,
    host,
    fn,
    tree,
    router,
    machine,
    diagnostics,
    query,
    live,
    server,
    outbox,
    online,
    log,
    devtools,
    replay,
    webmcp,
    test,
    kit,
    style,
    styleTerminal,
    styleNative,
  }
  for (const [name, mod] of Object.entries(modules)) {
    it(`names every export of ${name}`, () => {
      const missing = Object.entries(mod).flatMap(([key, value]) => [
        ...(agents.includes(`\`${key}\``) ? [] : [key]),
        ...(namespaces.has(key)
          ? Object.keys(value as object).filter(
              (member) => !agents.includes(`\`${member}\``),
            )
          : []),
      ])
      expect(missing).toEqual([])
    })
  }
})
