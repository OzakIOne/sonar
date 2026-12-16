import { batch, isTracking, SignalNode } from "../signal/core.ts"

/**
 * A projection: a read-only reactive view of a value that only `show`
 * changes. Reading a property inside a computed, a watcher or a view binding
 * subscribes to that property alone, so a new value notifies only the paths
 * that differ: changing the title of row 500 of 10,000 reruns the bindings
 * that read row 500's title. Arrays are matched by key (`key`, by default an
 * item's `id`, else its index), so a row keeps its projection, and `For`
 * keeps its nodes, while it stays in the list. Writing to a projection
 * throws: machines are the only writers.
 *
 * Memory: a node costs one object and one Proxy (the handler is shared); its
 * per-property signals (one `SignalNode` each, no accessor closures), children and shape signal are made when first needed,
 * and a read that subscribes nothing (a `For` key, a value read once while a
 * view is built) makes none.
 */

export type Projected<A> = A extends (...args: never) => unknown
  ? A
  : A extends ReadonlyArray<infer X>
    ? ReadonlyArray<Projected<X>>
    : A extends object
      ? { readonly [K in keyof A]: Projected<A[K]> }
      : A

export type KeyOf = (item: unknown, index: number) => unknown

export const defaultKey: KeyOf = (item, index) =>
  typeof item === "object" &&
  item !== null &&
  "id" in item &&
  (item as { id: unknown }).id !== undefined
    ? (item as { id: unknown }).id
    : index

const isTree = (value: unknown): value is object => {
  if (typeof value !== "object" || value === null) return false
  if (Array.isArray(value)) return true
  return !(
    value instanceof Date ||
    value instanceof Map ||
    value instanceof Set ||
    value instanceof RegExp ||
    ArrayBuffer.isView(value)
  )
}

const has = (o: object, prop: PropertyKey) =>
  Object.prototype.hasOwnProperty.call(o, prop)

/** One projected object or array. An object node is its own Proxy target. */
class Node {
  raw: object
  readonly array: boolean
  readonly key: KeyOf
  /** Keys, length and order: what iteration, `length` and `in` read. */
  shape: SignalNode<number> | undefined = undefined
  /**
   * A signal per property (objects) or index (arrays) a computation read: a
   * leaf's value, or a child's projection.
   */
  props: Map<PropertyKey, SignalNode<unknown>> | undefined = undefined
  /** Children by property (objects) or by key (arrays). */
  children: Map<unknown, Node> | undefined = undefined
  /** For arrays: the key of each index; objects have none. */
  keys: Array<unknown> = noKeys
  readonly proxy: object
  constructor(raw: object, key: KeyOf) {
    this.raw = raw
    this.array = Array.isArray(raw)
    this.key = key
    const target: object = this.array
      ? Object.assign([], { [NODE]: this })
      : this
    this.proxy = new Proxy(target, handler)
    reconcile(this, raw, true)
  }
}

const NODE = Symbol("sigil/projection/node")
const noKeys: Array<unknown> = []

const nodeOf = (target: object): Node =>
  target instanceof Node ? target : (target as { [NODE]: Node })[NODE]

const trackShape = (node: Node) => {
  if (!isTracking()) return
  ;(node.shape ??= new SignalNode(0)).read()
}

const childAt = (node: Node, prop: PropertyKey): Node | undefined =>
  node.children === undefined
    ? undefined
    : node.array
      ? typeof prop === "string" && /^\d+$/.test(prop)
        ? node.children.get(node.keys[Number(prop)])
        : undefined
      : node.children.get(prop)

const valueAt = (node: Node, prop: PropertyKey): unknown => {
  const child = childAt(node, prop)
  return child === undefined
    ? (node.raw as Record<PropertyKey, unknown>)[prop]
    : child.proxy
}

const items = (node: Node): Array<unknown> =>
  Array.from({ length: node.keys.length }, (_, i) => valueAt(node, String(i)))

const refuse = () => {
  throw new TypeError(
    "sigil: a projection is read-only; send an event to the machine that owns it",
  )
}

const mutating = new Set<PropertyKey>([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
])

const handler: ProxyHandler<object> = {
  get: (target, prop) => {
    const node = nodeOf(target)
    if (prop === "length" || typeof prop === "symbol") {
      trackShape(node)
      // Iteration goes through the proxy, so each item is a projection.
      if (prop === Symbol.iterator && node.array)
        return function* () {
          for (let i = 0; i < node.keys.length; i++)
            yield valueAt(node, String(i))
        }
      return Reflect.get(node.raw, prop)
    }
    if (!has(node.raw, prop)) {
      const value = Reflect.get(node.raw, prop)
      // Array methods run over the projected items, and track the shape; the
      // ones that change an array are refused, not run on a copy.
      if (node.array && typeof value === "function") {
        if (mutating.has(prop)) return refuse
        trackShape(node)
        return (...args: Array<unknown>) =>
          (value as (...a: Array<unknown>) => unknown).apply(items(node), args)
      }
      return value
    }
    // An index read subscribes to that index alone; a property read to that property.
    if (!isTracking()) return valueAt(node, prop)
    const props = (node.props ??= new Map())
    let cell = props.get(prop)
    if (cell === undefined) {
      cell = new SignalNode<unknown>(valueAt(node, prop))
      props.set(prop, cell)
    }
    return cell.read()
  },
  has: (target, prop) => {
    const node = nodeOf(target)
    trackShape(node)
    return Reflect.has(node.raw, prop)
  },
  ownKeys: (target) => {
    const node = nodeOf(target)
    trackShape(node)
    return Reflect.ownKeys(node.raw)
  },
  getOwnPropertyDescriptor: (target, prop) => {
    const node = nodeOf(target)
    const descriptor = Reflect.getOwnPropertyDescriptor(node.raw, prop)
    if (descriptor === undefined) return undefined
    // An array target's `length` cannot be reported configurable.
    if (node.array && prop === "length")
      return { ...descriptor, configurable: false }
    return { ...descriptor, configurable: true, value: valueAt(node, prop) }
  },
  set: refuse,
  deleteProperty: refuse,
  defineProperty: refuse,
}

/** Whether `list` has the keys `node` shows, in the same order. */
const sameKeys = (node: Node, list: ReadonlyArray<unknown>): boolean => {
  if (list.length !== node.keys.length) return false
  for (let i = 0; i < list.length; i++)
    if (!Object.is(node.key(list[i], i), node.keys[i])) return false
  return true
}

/**
 * The fast path of an array whose keys did not move (a row renamed, every
 * tenth row updated): each item is reconciled into its own child, and the
 * keys and children Map are kept, not rebuilt. Returns whether it reshaped.
 */
const reconcileInPlace = (
  node: Node,
  list: ReadonlyArray<unknown>,
  before: ReadonlyArray<unknown>,
): boolean => {
  let reshaped = false
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    const key = node.keys[i]
    const old = node.children?.get(key)
    if (isTree(item)) {
      if (old !== undefined && old.array === Array.isArray(item))
        reconcile(old, item)
      else {
        ;(node.children ??= new Map()).set(key, new Node(item, node.key))
        reshaped = true
      }
    } else if (old !== undefined) {
      node.children!.delete(key)
      reshaped = true
    } else if (!Object.is(item, before[i])) reshaped = true
  }
  if (node.props !== undefined)
    for (const [index, cell] of node.props) cell.write(valueAt(node, index))
  return reshaped
}

/** Makes `node` show `next`, writing only the signals of what changed. */
const reconcile = (node: Node, next: object, first = false): void => {
  // The same value as before (a transition kept this part): nothing below it changed.
  if (!first && next === node.raw) return
  const previous = node.raw
  node.raw = next
  let reshaped = false
  if (node.array && !first && sameKeys(node, next as ReadonlyArray<unknown>)) {
    reshaped = reconcileInPlace(
      node,
      next as ReadonlyArray<unknown>,
      previous as ReadonlyArray<unknown>,
    )
  } else if (node.array) {
    const list = next as ReadonlyArray<unknown>
    const keys = list.map((item, i) => node.key(item, i))
    let children: Map<unknown, Node> | undefined
    list.forEach((item, i) => {
      if (!isTree(item)) return
      const old = node.children?.get(keys[i])
      let child: Node
      if (old !== undefined && old.array === Array.isArray(item)) {
        reconcile(old, item)
        child = old
      } else child = new Node(item, node.key)
      ;(children ??= new Map()).set(keys[i], child)
    })
    const before = previous as ReadonlyArray<unknown>
    reshaped =
      keys.length !== node.keys.length ||
      keys.some((k, i) => !Object.is(k, node.keys[i])) ||
      // Primitive items have no node of their own: a changed one reshapes the array.
      list.some((item, i) => !isTree(item) && !Object.is(item, before[i])) ||
      (children !== undefined &&
        [...children].some(([k, child]) => node.children?.get(k) !== child))
    node.keys = keys
    node.children = children
    if (node.props !== undefined)
      for (const [index, cell] of node.props) cell.write(valueAt(node, index))
  } else {
    const record = next as Record<PropertyKey, unknown>
    const before = previous as Record<PropertyKey, unknown>
    const props = Reflect.ownKeys(record)
    reshaped =
      !first &&
      (props.length !== Reflect.ownKeys(before).length ||
        props.some((p) => !has(before, p)))
    let children: Map<unknown, Node> | undefined
    for (const prop of props) {
      const value = record[prop]
      let shown: unknown = value
      if (isTree(value)) {
        const old = node.children?.get(prop)
        let child: Node
        if (old !== undefined && old.array === Array.isArray(value)) {
          reconcile(old, value)
          child = old
        } else child = new Node(value, node.key)
        ;(children ??= new Map()).set(prop, child)
        shown = child.proxy
      }
      node.props?.get(prop)?.write(shown)
    }
    if (node.props !== undefined)
      for (const [prop, cell] of node.props)
        if (!has(record, prop)) cell.write(undefined)
    node.children = children
  }
  if (reshaped && !first) node.shape?.write(node.shape.value + 1)
}

export interface Projection<A> {
  readonly value: () => Projected<A>
  readonly show: (next: A) => void
}

/**
 * A projection of `initial`; `show` makes it show a new value. A root that is
 * not an object (a number, a string) is held in one signal.
 */
export const project = <A>(
  initial: A,
  key: KeyOf = defaultKey,
): Projection<A> => {
  let root = isTree(initial) ? new Node(initial, key) : undefined
  const cell = new SignalNode<unknown>(
    root === undefined ? initial : root.proxy,
  )
  return {
    value: () => cell.read() as Projected<A>,
    show: (next) =>
      batch(() => {
        if (!isTree(next)) {
          root = undefined
          cell.write(next)
        } else if (root !== undefined && root.array === Array.isArray(next))
          reconcile(root, next)
        else {
          root = new Node(next, key)
          cell.write(root.proxy)
        }
      }),
  }
}
