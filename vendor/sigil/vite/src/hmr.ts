// @effect-diagnostics-next-line nodeBuiltinImport:off -- a Vite plugin reads what the watcher saw
import fs from "node:fs"
// @effect-diagnostics-next-line nodeBuiltinImport:off -- a Vite plugin resolves paths
import path from "node:path"
import { parseSync } from "oxc-parser"
import type { Plugin } from "vite"

/**
 * Hot updates in `vite dev`. Each app module that exports a component gets
 * its components declared through `sigil/hmr`'s `hot` and accepts the update
 * of those exports: when it is edited (or a module only it imports, such as
 * its machine), Vite runs it again and `update` rebuilds the views of its
 * components in place, their actors started from the states they had. An
 * edit to anything else a module exports (a route, a service, a Layer) goes
 * up to the modules that import it, and to a page reload when nothing above
 * accepts it.
 *
 * A component is a top-level binding whose name starts with a capital letter
 * (or a default export) and whose value is a function: `function Page()`,
 * `const Item = (props) => …`, `component(…)`, `Effect.fn(…)` /
 * `Effect.fnUntraced(…)`. At runtime a call that returns no view is passed
 * through unchanged, so a capitalized helper keeps working.
 */

interface Node {
  readonly type: string
  readonly start: number
  readonly end: number
  // eslint-disable-next-line typescript/no-explicit-any -- an oxc AST node: its fields depend on its `type`
  readonly [key: string]: any
}

const capital = /^[A-Z]/

const calls = new Set(["component", "fn", "fnUntraced"])

/** Whether `init` declares a component: a function, or a call that makes one. */
const isComponentInit = (init: Node | null | undefined): boolean => {
  if (init == null) return false
  if (
    init.type === "ArrowFunctionExpression" ||
    init.type === "FunctionExpression"
  )
    return true
  if (init.type !== "CallExpression") return false
  const callee = init.callee as Node
  const name =
    callee.type === "Identifier"
      ? callee.name
      : callee.type === "MemberExpression" &&
          callee.property.type === "Identifier"
        ? callee.property.name
        : undefined
  return name !== undefined && calls.has(name)
}

interface Edit {
  readonly at: number
  readonly text: string
}

interface Found {
  readonly edits: ReadonlyArray<Edit>
  /** The exported names whose value is a component. */
  readonly exported: ReadonlyArray<string>
}

const hotCall = (name: string) =>
  `__sigilHot(__sigil, ${JSON.stringify(name)}, `

/** @internal The edits that declare a module's components through `hot`, and its exported ones. */
export const find = (program: Node): Found => {
  const edits: Array<Edit> = []
  /** Local name of each component, for `export { Local as Name }`. */
  const components = new Set<string>()
  const exported: Array<string> = []
  const wrap = (init: Node, name: string) => {
    edits.push({ at: init.start, text: hotCall(name) })
    edits.push({ at: init.end, text: ")" })
  }
  const declare = (statement: Node, isExported: boolean) => {
    if (statement.type === "VariableDeclaration") {
      for (const declarator of statement.declarations as ReadonlyArray<Node>) {
        const id = declarator.id as Node
        if (id.type !== "Identifier" || !capital.test(id.name)) continue
        if (!isComponentInit(declarator.init)) continue
        wrap(declarator.init, id.name)
        components.add(id.name)
        if (isExported) exported.push(id.name)
      }
    } else if (
      statement.type === "FunctionDeclaration" &&
      statement.id != null &&
      capital.test(statement.id.name)
    ) {
      // A function declaration stays hoisted; its binding takes the stand-in right after it.
      const name = statement.id.name as string
      edits.push({
        at: statement.end,
        text: `;${name} = ${hotCall(name)}${name});`,
      })
      components.add(name)
      if (isExported) exported.push(name)
    }
  }
  for (const statement of program.body as ReadonlyArray<Node>) {
    if (statement.type === "ExportNamedDeclaration") {
      if (statement.declaration != null) declare(statement.declaration, true)
    } else if (statement.type === "ExportDefaultDeclaration") {
      const declaration = statement.declaration as Node
      if (
        declaration.type === "FunctionDeclaration" &&
        declaration.id != null
      ) {
        declare(declaration, false)
        if (components.has(declaration.id.name)) exported.push("default")
      } else if (
        declaration.type === "FunctionDeclaration" ||
        isComponentInit(declaration)
      ) {
        wrap(declaration, "default")
        exported.push("default")
      }
    } else declare(statement, false)
  }
  for (const statement of program.body as ReadonlyArray<Node>) {
    if (statement.type !== "ExportNamedDeclaration" || statement.source != null)
      continue
    for (const specifier of statement.specifiers as ReadonlyArray<Node>) {
      const local = specifier.local as Node
      const name = specifier.exported as Node
      if (local.type === "Identifier" && components.has(local.name))
        exported.push(name.type === "Identifier" ? name.name : name.value)
    }
  }
  return { edits, exported }
}

/** @internal `code` with a module's components declared through `hot`; `undefined` when it exports none. */
export const transform = (code: string, id: string): string | undefined => {
  const { program, errors } = parseSync(id, code, { lang: "js" })
  if (errors.length > 0) return undefined
  const { edits, exported } = find(program as unknown as Node)
  if (exported.length === 0) return undefined
  let out = code
  for (const edit of [...edits].sort((a, b) => b.at - a.at))
    out = out.slice(0, edit.at) + edit.text + out.slice(edit.at)
  // On the first line, so the module's lines keep their numbers (its source map stays right).
  const header =
    'import { hot as __sigilHot, registry as __sigilRegistry, update as __sigilUpdate } from "sigil/hmr";' +
    "const __sigil = __sigilRegistry(import.meta.hot?.data);"
  const footer = [
    "",
    "if (import.meta.hot) {",
    `  import.meta.hot.acceptExports(${JSON.stringify(exported)}, (next) => {`,
    "    if (next !== undefined) __sigilUpdate(__sigil)",
    "  })",
    "}",
    "",
  ].join("\n")
  return header + out + footer
}

const script = /\.[cm]?[jt]sx?$/

/** What tells two versions of a file apart without reading it; `undefined` when it is gone. */
const versionOf = (file: string) => {
  try {
    const stat = fs.statSync(file)
    return `${stat.ino}:${stat.size}:${stat.mtimeMs}`
  } catch {
    return undefined
  }
}

/** Longer than the watcher's throttle of `change` events per file (50 ms). */
const recheckMs = 60

/**
 * The hot update plugin: in `vite dev` only, for the modules under the
 * app's root (not its dependencies). It turns on Vite's
 * `experimental.hmrPartialAccept`, unless the config sets it, so a module
 * accepts the update of its components alone.
 */
export const hmrPlugin = (): Plugin => {
  let root = process.cwd()
  return {
    name: "sigil:hmr",
    apply: "serve",
    // After JSX and TypeScript are compiled: the module is plain JavaScript.
    enforce: "post",
    config: (config) =>
      config.experimental?.hmrPartialAccept === undefined
        ? { experimental: { hmrPartialAccept: true } }
        : undefined,
    configResolved: (config) => {
      root = config.root
    },
    // Vite's watcher (chokidar) drops a file's `change` that comes within
    // 50 ms of the one before: a save followed by a formatter's rewrite, or
    // two quick saves, and the page keeps the first version for good. So
    // each change is looked at again once that window passed, and reported
    // again when the file moved since.
    configureServer: (server) => {
      server.watcher.on("change", (file) => {
        const seen = versionOf(file)
        if (seen === undefined) return
        // A closed watcher has no listeners left: a late emit reaches nobody.
        // @effect-diagnostics-next-line globalTimers:off -- the watcher's callbacks are plain Node
        setTimeout(() => {
          const now = versionOf(file)
          if (now !== undefined && now !== seen)
            server.watcher.emit("change", file)
        }, recheckMs).unref()
      })
    },
    transform(code, id) {
      if (
        id.startsWith("\0") ||
        id.includes("?") ||
        id.includes("/node_modules/") ||
        !script.test(id) ||
        !id.startsWith(root + path.sep) ||
        code.includes("import.meta.hot")
      )
        return undefined
      const out = transform(code, id)
      return out === undefined ? undefined : { code: out, map: null }
    },
  }
}
