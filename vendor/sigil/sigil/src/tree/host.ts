import { Effect, type Scope } from "effect"
import { normalize } from "../dom/normalize.ts"
import { mount } from "../render/scoped.ts"
import type { Runtime } from "../signal/services.ts"
import {
  type Child,
  type Host,
  type HostNode,
  mountUnsafe,
  type ServicesOf,
} from "../render/view.ts"

/**
 * An in-memory host: plain objects instead of DOM nodes. It renders views to
 * HTML strings (server rendering, snapshots) and is the base of non-browser
 * renderers such as `@sigil/terminal`, which paints the same tree with ANSI.
 */

export type TreeNode = TreeElement | TreeText | TreeMarker | TreeFragment

interface Base {
  parent: TreeParent | null
}

export interface TreeElement extends Base {
  readonly kind: "element"
  readonly tag: string
  readonly props: Map<string, unknown>
  readonly children: Array<TreeNode>
}
export interface TreeText extends Base {
  readonly kind: "text"
  text: string
}
export interface TreeMarker extends Base {
  readonly kind: "marker"
  readonly label: string
}
export interface TreeFragment extends Base {
  readonly kind: "fragment"
  readonly children: Array<TreeNode>
}
export type TreeParent = TreeElement | TreeFragment

const t = (node: HostNode): TreeNode => node as unknown as TreeNode
const n = (node: TreeNode): HostNode => node as unknown as HostNode

export const makeElement = (tag: string): TreeElement => ({
  kind: "element",
  tag,
  props: new Map(),
  children: [],
  parent: null,
})

export const makeRoot = (): TreeFragment => ({
  kind: "fragment",
  children: [],
  parent: null,
})

/**
 * A tree host. `onChange` runs after every mutation, so a painter can
 * schedule a redraw (the terminal renderer coalesces them). Bindings become
 * the web's props; a renderer of another platform replaces `normalize`.
 */
export const treeHost = (onChange: () => void = () => {}): Host => ({
  createElement: (tag) => n(makeElement(tag)),
  createText: (text) => n({ kind: "text", text, parent: null }),
  isText: (node) => t(node).kind === "text",
  setText: (node, text) => {
    ;(t(node) as TreeText).text = text
    onChange()
  },
  createMarker: (label) => n({ kind: "marker", label, parent: null }),
  createFragment: () => n(makeRoot()),
  parent: (node) => {
    const parent = t(node).parent
    return parent === null ? null : n(parent)
  },
  next: (node) => {
    const self = t(node)
    const siblings = self.parent?.children
    if (siblings === undefined) return null
    const next = siblings[siblings.indexOf(self) + 1]
    return next === undefined ? null : n(next)
  },
  insert: (parentNode, node, before) => {
    const parent = t(parentNode) as TreeParent
    const child = t(node)
    if (child.kind === "fragment") {
      while (child.children.length > 0) {
        const c = child.children.shift()!
        c.parent = null
        insertOne(parent, c, before === null ? null : t(before))
      }
    } else {
      insertOne(parent, child, before === null ? null : t(before))
    }
    onChange()
  },
  remove: (node) => {
    const self = t(node)
    const siblings = self.parent?.children
    if (siblings !== undefined) siblings.splice(siblings.indexOf(self), 1)
    self.parent = null
    onChange()
  },
  setProp: (node, key, value) => {
    const el = t(node) as TreeElement
    if (value === undefined || value === null || value === false)
      el.props.delete(key)
    else el.props.set(key, value)
    onChange()
  },
  // The web's props, so server HTML is what the browser builds.
  normalize,
})

const insertOne = (
  parent: TreeParent,
  child: TreeNode,
  before: TreeNode | null,
) => {
  if (child.parent !== null) {
    const siblings = child.parent.children
    siblings.splice(siblings.indexOf(child), 1)
  }
  child.parent = parent
  const index = before === null ? -1 : parent.children.indexOf(before)
  if (index < 0) parent.children.push(child)
  else parent.children.splice(index, 0, child)
}

/**
 * Renders into a tree root outside Effect; returns the root and dispose. Only
 * for views that need nothing (no Effect component bodies), unless a `runtime` (`yield* makeRuntime`) runs
 * their component bodies.
 */
export function renderTreeUnsafe<C extends Child>(
  child: C &
    ([ServicesOf<C>] extends [never]
      ? unknown
      : {
          readonly "needs `renderTree` (a scoped Effect) to provide": ServicesOf<C>
        }),
  options?: { readonly onChange?: () => void },
): { readonly root: TreeFragment; readonly dispose: () => void }
/** With a `runtime` (`yield* makeRuntime`) that already holds the view's services. */
export function renderTreeUnsafe(
  child: Child,
  options: { readonly onChange?: () => void; readonly runtime: Runtime },
): { readonly root: TreeFragment; readonly dispose: () => void }
export function renderTreeUnsafe(
  child: Child,
  options: { readonly onChange?: () => void; readonly runtime?: Runtime } = {},
): { readonly root: TreeFragment; readonly dispose: () => void } {
  const root = makeRoot()
  const dispose = mountUnsafe(
    treeHost(options.onChange),
    child,
    n(root),
    options.runtime,
  )
  return { root, dispose }
}

/** Renders into a tree root for the lifetime of the Scope; requires the view's services. */
export const renderTree = <C extends Child>(
  child: C,
  options: { readonly onChange?: () => void } = {},
): Effect.Effect<TreeFragment, never, Scope.Scope | ServicesOf<C>> =>
  Effect.gen(function* () {
    const root = makeRoot()
    yield* mount(treeHost(options.onChange), child, n(root))
    return root
  })

const escape = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")

const voidTags = new Set(["input", "img", "br", "hr", "meta", "link"])

/**
 * Serialises a tree to HTML. Event handlers and functions are left out;
 * markers become comments (`<!--[-->`), which `hydrate` adopts. An element's
 * `innerHTML` is printed as it is, in place of its children.
 */
export const toHtml = (node: TreeNode): string => {
  switch (node.kind) {
    case "text":
      return escape(node.text)
    case "marker":
      return `<!--${node.label}-->`
    case "fragment":
      return node.children.map(toHtml).join("")
    case "element": {
      const attrs = [...node.props]
        .filter(
          ([key, value]) =>
            key !== "innerHTML" &&
            !key.startsWith("on") &&
            typeof value !== "function",
        )
        .map(([key, value]) => {
          const name = key === "className" ? "class" : key
          if (value === true) return ` ${name}`
          if (typeof value === "object") {
            return ` ${name}="${escape(
              Object.entries(value as Record<string, unknown>)
                .map(([k, v]) => `${k}:${String(v)}`)
                .join(";"),
            )}"`
          }
          return ` ${name}="${escape(String(value))}"`
        })
        .join("")
      if (voidTags.has(node.tag)) return `<${node.tag}${attrs}>`
      const raw = node.props.get("innerHTML")
      const content =
        raw === undefined ? node.children.map(toHtml).join("") : String(raw)
      return `<${node.tag}${attrs}>${content}</${node.tag}>`
    }
  }
}

/**
 * Renders a view once to an HTML string and disposes it: the simplest SSR.
 * The browser adopts it with `hydrate` from `sigil/dom`. Text nodes that the
 * HTML parser merges are split again there, so the string has no separators,
 * and the mount's own markers are left out: a static view is plain HTML.
 */
export const renderToString = <C extends Child>(
  child: C,
): Effect.Effect<string, never, Exclude<ServicesOf<C>, Scope.Scope>> =>
  Effect.scoped(
    Effect.map(renderTree(child), (root) =>
      root.children.slice(1, -1).map(toHtml).join(""),
    ),
  ) as Effect.Effect<string, never, Exclude<ServicesOf<C>, Scope.Scope>>

/** The text content of a subtree, like `Node.textContent`. */
export const textOf = (node: TreeNode): string =>
  node.kind === "text"
    ? node.text
    : node.kind === "marker"
      ? ""
      : node.children.map(textOf).join("")

/** Every element in the subtree matching `predicate`, in document order. */
export const findAll = (
  node: TreeNode,
  predicate: (element: TreeElement) => boolean,
): Array<TreeElement> => {
  const out: Array<TreeElement> = []
  const walk = (current: TreeNode) => {
    if (current.kind === "element" && predicate(current)) out.push(current)
    if (current.kind === "element" || current.kind === "fragment")
      current.children.forEach(walk)
  }
  walk(node)
  return out
}
