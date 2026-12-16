import { Effect, type Scope } from "effect"
import { mount } from "../render/scoped.ts"
import { HostEffects } from "../render/platform.ts"
import { domEffects } from "./effects.ts"
import { normalize } from "./normalize.ts"
import {
  type Child,
  type Host,
  type HostNode,
  mountUnsafe,
  type ServicesOf,
} from "../render/view.ts"

const n = (node: Node): HostNode => node as unknown as HostNode
const d = (node: HostNode): Node => node as unknown as Node

const html = "http://www.w3.org/1999/xhtml"
const namespaces: Record<string, string> = {
  svg: "http://www.w3.org/2000/svg",
  math: "http://www.w3.org/1998/Math/MathML",
}

/**
 * An element in its parent's namespace: inside an `<svg>` every tag (`defs`,
 * `use`, `clipPath`, …) is SVG, and a `foreignObject`'s children are HTML
 * again. `svg` and `math` start their own.
 */
const createElement = (tag: string, parent: HostNode | null): HostNode => {
  let namespace = namespaces[tag]
  if (namespace === undefined && parent !== null) {
    const el = d(parent) as Element
    if (
      el.nodeType === 1 &&
      el.namespaceURI !== html &&
      el.namespaceURI !== null &&
      el.localName !== "foreignObject"
    )
      namespace = el.namespaceURI
  }
  return n(
    namespace === undefined
      ? document.createElement(tag)
      : document.createElementNS(namespace, tag),
  )
}

const booleanAttributes = new Set([
  "disabled",
  "hidden",
  "checked",
  "readonly",
  "required",
  "open",
  "selected",
  "multiple",
  "autofocus",
  "inert",
])
const propertyKeys = new Set(["value", "checked", "selected", "indeterminate"])

type Handler = (event: Event) => void

/**
 * One listener function shared by every element: it reads the handler from a
 * property on the element, so swapping a handler (a machine part changing)
 * never re-adds a listener, and an element costs no Map and no closure. A
 * handler is a plain function: it sends events, and work the user causes is
 * the `.task` of the state they lead to.
 */
function dispatch(this: Element, event: Event): void {
  ;(
    (this as unknown as Record<string, unknown>)[`$$${event.type}`] as
      Handler | undefined
  )?.(event)
}

const setEvent = (el: Element, type: string, value: unknown): void => {
  const slot = el as unknown as Record<string, unknown>
  const key = `$$${type}`
  if (!(key in slot)) {
    // No handler (an optional prop left `undefined`): no listener until one comes.
    if (value === undefined || value === null) return
    el.addEventListener(type, dispatch)
  }
  slot[key] = value ?? undefined
}

/**
 * A `<select>`'s `value` names one of its options: set on a select whose
 * options are not in yet (it is built before its children), the browser drops
 * it. The select keeps the value it was given and sets it again whenever its
 * options change: one inserted or removed, an option's value or text set.
 */
const selectValue = "$$selectValue"

const selectOf = (node: Node | null): HTMLSelectElement | null => {
  for (let at = node; at !== null && at.nodeType === 1; at = at.parentNode) {
    const name = (at as Element).localName
    if (name === "select") return at as HTMLSelectElement
    if (name !== "option" && name !== "optgroup") return null
  }
  return null
}

const syncSelect = (node: Node | null): void => {
  const select = selectOf(node)
  if (select === null || !(selectValue in select)) return
  select.value = (select as unknown as Record<string, string>)[selectValue]!
}

const setProp = (node: HostNode, key: string, value: unknown): void => {
  const el = node as unknown as HTMLElement
  if (key.startsWith("on") && key.length > 2) {
    setEvent(el, key.slice(2).toLowerCase(), value)
    return
  }
  if (key === "class" || key === "className") {
    // No class is no attribute, as the server prints it.
    if (value === undefined || value === null) el.removeAttribute("class")
    else el.setAttribute("class", String(value))
    return
  }
  if (key === "innerHTML") {
    el.innerHTML = value === undefined || value === null ? "" : String(value)
    return
  }
  if (key === "style" && typeof value === "object" && value !== null) {
    for (const [name, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || v === null) el.style.removeProperty(name)
      else el.style.setProperty(name, String(v))
    }
    return
  }
  const name = key === "htmlFor" ? "for" : key
  if (name === "value" && el.localName === "select") {
    const slot = el as unknown as Record<string, unknown>
    if (value === undefined || value === null) delete slot[selectValue]
    else slot[selectValue] = String(value)
  }
  if (propertyKeys.has(name)) {
    ;(el as unknown as Record<string, unknown>)[name] = value
  } else if (value === undefined || value === null || value === false) {
    el.removeAttribute(name)
  } else if (value === true || booleanAttributes.has(name)) {
    el.setAttribute(name, "")
  } else {
    el.setAttribute(name, String(value))
  }
  if (name === "value" && el.localName === "option") syncSelect(el)
}

/** The browser host: real DOM nodes, comment markers, delegated per element. */
export const domHost: Host = {
  createElement,
  createText: (text) => n(document.createTextNode(text)),
  isText: (node) => d(node).nodeType === 3,
  setText: (node, text) => {
    d(node).textContent = text
    // An option without a `value` is worth its text.
    syncSelect(d(node).parentNode)
  },
  createMarker: (label) => n(document.createComment(label)),
  createFragment: () => n(document.createDocumentFragment()),
  parent: (node) => {
    const parent = d(node).parentNode
    return parent === null ? null : n(parent)
  },
  next: (node) => {
    const next = d(node).nextSibling
    return next === null ? null : n(next)
  },
  insert: (parent, node, before) => {
    d(parent).insertBefore(d(node), before === null ? null : d(before))
    syncSelect(d(parent))
  },
  remove: (node) => {
    const parent = d(node).parentNode
    parent?.removeChild(d(node))
    syncSelect(parent)
  },
  clearBetween: (start, end) => {
    if (d(start).nextSibling === d(end)) return
    const range = document.createRange()
    range.setStartAfter(d(start))
    range.setEndBefore(d(end))
    range.deleteContents()
    syncSelect(d(start).parentNode)
  },
  setProp,
  normalize,
}

/**
 * Renders into a DOM container under a fresh owner, outside Effect; returns
 * its dispose. Only for views that need nothing, not even a Scope: a view with
 * Effect component bodies, or JSX (whose type cannot say), needs `render`. In
 * exchange an app rendered only with it does not bundle Effect.
 */
export const renderUnsafe = <C extends Child>(
  child: C &
    ([ServicesOf<C>] extends [never]
      ? unknown
      : {
          readonly "needs `render` (a scoped Effect) to provide": ServicesOf<C>
        }),
  container: Node,
): (() => void) => mountUnsafe(domHost, child, n(container))

/**
 * Renders into a DOM container for the lifetime of the Scope; requires the
 * view's services. Its machines run with the browser's `HostEffects`.
 */
export const render = <C extends Child>(
  child: C,
  container: Node,
): Effect.Effect<void, never, Scope.Scope | ServicesOf<C>> =>
  mount(domHost, child, n(container)).pipe(
    Effect.provideService(HostEffects, domEffects),
  )
