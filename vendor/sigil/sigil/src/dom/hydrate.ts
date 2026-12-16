import { Effect, type Scope } from "effect"
import { diagnose } from "../diagnostics/index.ts"
import { SIGIL_HYDRATION_MISMATCH } from "../diagnostics/codes.ts"
import { makeRuntime } from "../render/scoped.ts"
import {
  type Child,
  type Host,
  type HostNode,
  mountUnsafe,
  type ServicesOf,
} from "../render/view.ts"
import { HostEffects } from "../render/platform.ts"
import { domEffects } from "./effects.ts"
import { domHost } from "./host.ts"

const n = (node: Node): HostNode => node as unknown as HostNode
const d = (node: HostNode): Node => node as unknown as Node

const isMarker = (node: Node | null, label: string): node is Comment =>
  node !== null && node.nodeType === 8 && (node as Comment).data === label

/** Markers that end a range: a server range with more nodes ends further on. */
const closing = new Set(["]", ")", "/for", "/sigil"])

const describe = (node: Node | null): string =>
  node === null
    ? "nothing"
    : node.nodeType === 1
      ? `<${(node as Element).localName}>`
      : node.nodeType === 3
        ? `text "${node.textContent}"`
        : `<!--${node.textContent}-->`

const attributeName = (key: string) =>
  key === "className" ? "class" : key === "htmlFor" ? "for" : key

/** True when `a` comes before `b` in the document. */
const precedes = (a: Node, b: Node): boolean =>
  b.previousSibling === a || (a.compareDocumentPosition(b) & 4) !== 0

/**
 * A DOM host that, while `claiming`, returns the nodes the server drew in
 * `container`, in document order, instead of creating them, and repairs the
 * places where they differ from the view.
 *
 * While claiming, the view's structure is kept on the side: `parent` and
 * `next` answer from what the view inserted, as they would for new nodes, and
 * fragments only exist there. A node moves in the document only when the
 * view inserts it into an element and it is not already right after the
 * node inserted before it, so adopted nodes stay where they are. A server
 * node the view asks for but that differs (another tag, other text, a missing
 * marker) is created anew and replaces it, or goes before it. At the end,
 * server nodes no view node took are removed. Afterwards it is `domHost`.
 */
const claimingHost = (container: Node) => {
  let claiming = true
  let next: Node | null = container.firstChild
  let first: string | undefined
  let redrawn = 0
  let removed = 0
  const rowStarts: Array<Node> = []

  /** Every node the server drew, and text split off them. */
  const server = new Set<Node>()
  const walker = document.createTreeWalker(container)
  while (walker.nextNode()) server.add(walker.currentNode)
  const used = new Set<Node>()
  const created = new Set<Node>()
  /** Elements whose content is raw HTML (`innerHTML`): adopted as drawn, never walked. */
  const raw = new Set<Node>()
  const fragments = new Set<Node>()

  // The view's structure while claiming, as linked lists.
  const up = new Map<Node, Node>()
  const left = new Map<Node, Node | undefined>()
  const right = new Map<Node, Node | undefined>()
  const head = new Map<Node, Node | undefined>()
  const tail = new Map<Node, Node | undefined>()

  const mismatch = (where: string): void => {
    first ??= where
  }

  const detach = (node: Node): void => {
    const parent = up.get(node)
    if (parent === undefined) return
    const l = left.get(node)
    const r = right.get(node)
    if (l === undefined) head.set(parent, r)
    else right.set(l, r)
    if (r === undefined) tail.set(parent, l)
    else left.set(r, l)
    up.delete(node)
    left.delete(node)
    right.delete(node)
  }

  /** Puts `node` in the document right after the node inserted before it. */
  const place = (parent: Node, node: Node): void => {
    const l = left.get(node)
    const r = right.get(node)
    if (
      node.parentNode === parent &&
      (l === undefined || precedes(l, node)) &&
      (r === undefined || precedes(node, r))
    )
      return
    if (server.has(node)) mismatch(`${describe(node)} out of place`)
    const before = l === undefined ? parent.firstChild : l.nextSibling
    if (before !== node) parent.insertBefore(node, before)
  }

  const insert = (parent: Node, node: Node, before: Node | null): void => {
    if (fragments.has(node)) {
      for (let x = head.get(node); x !== undefined; x = head.get(node))
        insert(parent, x, before)
      return
    }
    detach(node)
    const l = before === null ? tail.get(parent) : left.get(before)
    const r = before ?? undefined
    up.set(node, parent)
    left.set(node, l)
    right.set(node, r)
    if (l === undefined) head.set(parent, node)
    else right.set(l, node)
    if (r === undefined) tail.set(parent, node)
    else left.set(r, node)
    if (!fragments.has(parent)) place(parent, node)
  }

  /** The first node after `node` and everything in it. */
  const after = (node: Node): Node | null => {
    for (
      let x: Node | null = node;
      x !== null && x !== container;
      x = x.parentNode
    )
      if (x.nextSibling !== null) return x.nextSibling
    return null
  }
  const claimable = (node: Node): boolean => server.has(node) && !used.has(node)
  const settle = (): void => {
    while (next !== null && !claimable(next)) next = after(next)
  }

  // An element's server attributes, until its props are set.
  let pending: Element | undefined
  let snapshot: Array<readonly [string, string]> = []
  const setNames = new Set<string>()
  /** Removes the attributes the server drew and the view does not set. */
  const flush = (): void => {
    if (pending === undefined) return
    for (const [name, value] of snapshot)
      if (!setNames.has(name) && pending.getAttribute(name) === value) {
        mismatch(`attribute ${name} on ${describe(pending)}`)
        pending.removeAttribute(name)
      }
    pending = undefined
  }

  /** The last server node the cursor passed. */
  let last: Node | undefined
  /** True when the cursor just left the content of an element. */
  const ascended = (): boolean =>
    next !== null &&
    last !== undefined &&
    next.parentNode !== last.parentNode &&
    next.parentNode !== last

  const claim = (node: Node): HostNode => {
    used.add(node)
    last = node
    next = node.firstChild ?? after(node)
    if (node.nodeType === 1) {
      pending = node as Element
      snapshot = Array.from((node as Element).attributes, (a) => [
        a.name,
        a.value,
      ])
      setNames.clear()
    }
    return n(node)
  }
  const fresh = (node: HostNode, expected: string): HostNode => {
    mismatch(`expected ${expected}, found ${describe(next)}`)
    created.add(d(node))
    redrawn++
    return node
  }
  const begin = (): void => {
    flush()
    settle()
    while (isMarker(next, "(")) {
      rowStarts.push(next)
      claim(next)
      settle()
    }
  }

  /**
   * The server node `matches` accepts right after `next` (so `next` is an
   * extra node), or right after the end of an element `next` is in (so the
   * rest of that element is extra).
   */
  const ahead = (matches: (node: Node) => boolean): Node | undefined => {
    if (next === null) return undefined
    const sibling = next.nextSibling
    if (sibling !== null && claimable(sibling) && matches(sibling))
      return sibling
    for (
      let parent = next.parentNode;
      parent !== null && parent !== container;
      parent = parent.parentNode
    ) {
      const x = after(parent)
      if (x === null || x.nodeType === 8) return undefined
      if (claimable(x) && matches(x)) return x
    }
    return undefined
  }
  /**
   * `next` is not the node the view asks for: claims it further on, or
   * draws it again, in place of `next` when it is of the same kind, else
   * before it. Where the cursor just left an element, the view may have
   * more children than the server drew there, so the new node goes before.
   */
  const repair = (
    kind: number,
    matches: (node: Node) => boolean,
    take: (node: Node) => HostNode,
    make: () => HostNode,
    expected: string,
  ): HostNode => {
    const found = ahead(matches)
    if (found !== undefined) {
      mismatch(`expected ${expected}, found ${describe(next)}`)
      return take(found)
    }
    const node = fresh(make(), expected)
    if (next !== null && next.nodeType === kind && !ascended()) {
      last = next
      next = after(next)
    }
    return node
  }

  const element = (tag: string, parent: HostNode | null): HostNode => {
    begin()
    const matches = (node: Node) =>
      node.nodeType === 1 && (node as Element).localName === tag
    if (next !== null && matches(next)) return claim(next)
    return repair(
      1,
      matches,
      claim,
      () => domHost.createElement(tag, parent),
      `<${tag}>`,
    )
  }
  const text = (value: string): HostNode => {
    begin()
    if (value === "") {
      const empty = domHost.createText("")
      created.add(d(empty))
      return empty
    }
    const matches = (node: Node) =>
      node.nodeType === 3 && (node as Text).data.startsWith(value)
    const take = (node: Node): HostNode => {
      if ((node as Text).data.length > value.length)
        server.add((node as Text).splitText(value.length))
      return claim(node)
    }
    if (next !== null && matches(next)) return take(next)
    return repair(
      3,
      matches,
      take,
      () => domHost.createText(value),
      `text "${value}"`,
    )
  }
  const marker = (label: string): HostNode => {
    flush()
    settle()
    if (label === "(") {
      if (isMarker(next, "(")) return claim(next)
      const start = rowStarts.pop()
      if (start !== undefined) return n(start)
    } else {
      begin()
      if (isMarker(next, label)) return claim(next)
      if (closing.has(label))
        for (let x = next; x !== null; x = after(x)) {
          if (!claimable(x) || x.nodeType !== 8) continue
          if ((x as Comment).data !== label) break
          mismatch(`expected <!--${label}-->, found ${describe(next)}`)
          return claim(x)
        }
    }
    return fresh(domHost.createMarker(label), `<!--${label}-->`)
  }

  const host: Host = {
    ...domHost,
    createElement: (tag, parent) =>
      claiming ? element(tag, parent) : domHost.createElement(tag, parent),
    createText: (value) => (claiming ? text(value) : domHost.createText(value)),
    createMarker: (label) =>
      claiming ? marker(label) : domHost.createMarker(label),
    createFragment: () => {
      const fragment = domHost.createFragment()
      if (claiming) fragments.add(d(fragment))
      return fragment
    },
    parent: (node) => {
      if (!claiming) return domHost.parent(node)
      const parent = up.get(d(node))
      return parent === undefined ? null : n(parent)
    },
    next: (node) => {
      if (!claiming) return domHost.next(node)
      const following = right.get(d(node))
      return following === undefined ? null : n(following)
    },
    insert: (parent, node, before) => {
      if (!claiming) return domHost.insert(parent, node, before)
      flush()
      insert(d(parent), d(node), before === null ? null : d(before))
    },
    remove: (node) => {
      if (claiming) detach(d(node))
      else domHost.remove(node)
    },
    clearBetween: (start, end) => {
      if (!claiming) return domHost.clearBetween!(start, end)
      for (
        let x = right.get(d(start));
        x !== undefined && x !== d(end);
        x = right.get(d(start))
      )
        detach(x)
    },
    setProp: (el, key, value) => {
      if (claiming && key === "innerHTML" && used.has(d(el))) {
        // The server printed the same string: keep its nodes, and move past them.
        const node = d(el)
        raw.add(node)
        const inside = document.createTreeWalker(node)
        while (inside.nextNode()) used.add(inside.currentNode)
        if (next !== null && node.contains(next)) {
          last = node
          next = after(node)
        }
        return
      }
      if (claiming && d(el) === pending) {
        setNames.add(key.startsWith("on") ? "" : attributeName(key))
        if (
          (typeof value === "string" || typeof value === "number") &&
          pending.getAttribute(attributeName(key)) === String(value)
        )
          return
      }
      domHost.setProp(el, key, value)
    },
  }

  /** Removes the server nodes no view node took, under `parent`. */
  const sweep = (parent: Node): void => {
    for (let x = parent.firstChild; x !== null;) {
      const following = x.nextSibling
      if (up.get(x) === parent) {
        if (!raw.has(x)) sweep(x)
      } else if (server.has(x) || created.has(x)) {
        if (server.has(x)) {
          mismatch(`${describe(x)} is not in the view`)
          removed++
        }
        parent.removeChild(x)
      }
      x = following
    }
  }

  /**
   * Ends claiming and removes what the view did not take; returns where the
   * HTML first differed and how many nodes were drawn again, if it did.
   */
  const finish = (): string | undefined => {
    flush()
    claiming = false
    sweep(container)
    if (first === undefined) return undefined
    const counts = [
      ...(redrawn > 0
        ? [`${redrawn} ${redrawn === 1 ? "node" : "nodes"} redrawn`]
        : []),
      ...(removed > 0 ? [`${removed} removed`] : []),
    ]
    return counts.length === 0 ? first : `${first}; ${counts.join(", ")}`
  }
  return { host, finish }
}

/**
 * Like `render`, but adopts the HTML `renderToString` put in `container`:
 * its elements, text and markers become the view's nodes, props are applied
 * and handlers attached. Adopted nodes do not move; only empty text nodes,
 * which HTML cannot carry, are created, and text the parser merged is split.
 *
 * Where the HTML does not match the view, only the nodes that differ are
 * drawn again: a node of another tag or other text is replaced by a new one,
 * a missing node is created, server nodes the view does not have are
 * removed, and every other server node is kept. The result is the DOM
 * `render` would build. One `[SIGIL_HYDRATION_MISMATCH]` warning says where
 * the HTML first differed and how many nodes were drawn again.
 */
export const hydrate = <C extends Child>(
  child: C,
  container: Node,
): Effect.Effect<void, never, Scope.Scope | ServicesOf<C>> =>
  hydrateAfter(child, container, () => {})

/**
 * `hydrate`, running `before` in the same synchronous step as the claim: no
 * other task (a streamed chunk changing the page) can run between them.
 */
export const hydrateAfter = Effect.fnUntraced(function* <C extends Child>(
  child: C,
  container: Node,
  before: () => void,
): Effect.fn.Return<void, never, Scope.Scope | ServicesOf<C>> {
  const runtime = yield* Effect.provideService(
    makeRuntime,
    HostEffects,
    domEffects,
  )
  before()
  container.insertBefore(document.createComment("sigil"), container.firstChild)
  container.appendChild(document.createComment("/sigil"))
  const claiming = claimingHost(container)
  const dispose = mountUnsafe(claiming.host, child, n(container), runtime)
  const mismatch = claiming.finish()
  yield* Effect.addFinalizer(() => Effect.sync(dispose))
  if (mismatch !== undefined)
    yield* diagnose(SIGIL_HYDRATION_MISMATCH, { where: mismatch })
})
