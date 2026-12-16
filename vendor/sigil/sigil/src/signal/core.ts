/**
 * Push-pull signal graph with ownership, in the Reactively/alien-signals
 * family: writes push CHECK/DIRTY marks down, reads pull and recompute only
 * what is stale. Watchers flush synchronously once the outermost batch ends.
 */

import type { Runtime } from "./services.ts"

const CLEAN = 0
const CHECK = 1
const DIRTY = 2
type NodeState = typeof CLEAN | typeof CHECK | typeof DIRTY

export interface Accessor<A> {
  (): A
}

export interface Signal<A> extends Accessor<A> {
  readonly set: (value: A) => void
  readonly update: (f: (value: A) => A) => void
  readonly peek: () => A
}

export interface Owner {
  readonly parent: Owner | undefined
  children: Array<Owner> | undefined
  cleanups: Array<() => void> | undefined
  /** What runs Effects here: the services and Scope of the nearest component, inherited from the parent. */
  runtime: Runtime | undefined
  disposed: boolean
}

let currentOwner: Owner | undefined
let currentObserver: Computation | undefined
/**
 * While a computation runs: how many of its previous sources it read again,
 * in the same order (kept without allocating), and the sources it read after
 * the first difference.
 */
let sourceIndex = 0
let newSources: Array<Source> | undefined
/** Stamped on each source the running computation read, so a second read adds no edge. */
let currentEpoch = 0
let epochs = 0
let batchDepth = 0
const pendingWatchers: Array<WatcherNode> = []

interface Source {
  observers: Array<Computation> | undefined
  /** The epoch of the last computation run that read it. */
  seen: number
  refresh(): void
}

/**
 * `[...list, item]`, exactly sized while the list is short: a push on a
 * one-item array reserves 17 slots, which per row of a list adds up.
 */
const append = <A>(list: Array<A> | undefined, item: A): Array<A> => {
  if (list === undefined) return [item]
  if (list.length < 4) return list.concat([item])
  list.push(item)
  return list
}

const disposeOwner = (owner: Owner): void => {
  if (owner.children !== undefined) {
    const children = owner.children
    owner.children = undefined
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i]!
      child.disposed = true
      if (child instanceof Computation) child.detach()
      disposeOwner(child)
    }
  }
  if (owner.cleanups !== undefined) {
    const cleanups = owner.cleanups
    owner.cleanups = undefined
    for (let i = cleanups.length - 1; i >= 0; i--) cleanups[i]!()
  }
  if (owner instanceof OwnerNode) owner.teardown()
}

/**
 * An owner a renderer subclasses to run its own teardown last, without a
 * cleanup closure (a component closes its Scope). `adopt` makes it a child of
 * the current owner, disposed with it.
 */
export abstract class OwnerNode implements Owner {
  readonly parent: Owner | undefined
  children: Array<Owner> | undefined = undefined
  cleanups: Array<() => void> | undefined = undefined
  runtime: Runtime | undefined
  disposed = false
  constructor(parent: Owner | undefined) {
    this.parent = parent
    this.runtime = parent?.runtime
    if (parent === undefined) return
    if (parent.disposed) this.disposed = true
    else parent.children = append(parent.children, this)
  }
  /** Runs after its children and cleanups, when it is disposed. */
  abstract teardown(): void
}

/**
 * The owner of code that runs in a fiber started by a component (set by the
 * Effect runtime), so a computation created there is disposed with it.
 */
let fiberOwner: () => Owner | undefined = () => undefined

export const setFiberOwner = (lookup: () => Owner | undefined): void => {
  fiberOwner = lookup
}

/** The owner a computation created now belongs to (internal: lazily made handle accessors keep their handle's). */
export const ownerNow = (): Owner | undefined => currentOwner ?? fiberOwner()

const adopt = (node: Owner, parent: Owner | undefined): void => {
  if (parent === undefined) return
  if (parent.disposed) {
    node.disposed = true
    return
  }
  parent.children = append(parent.children, node)
}

/** Subscribes the running computation to `source`. */
const track = (source: Source): void => {
  const observer = currentObserver
  if (observer === undefined || source.seen === currentEpoch) return
  source.seen = currentEpoch
  if (newSources === undefined) {
    if (observer.sources?.[sourceIndex] === source) {
      sourceIndex++
      return
    }
    newSources = [source]
  } else newSources.push(source)
}

/**
 * A writable value: the cell behind `signal`, projections and handle state.
 * Internal code holds the node itself (one object per value); `signal` wraps
 * it in the accessor apps see.
 */
export class SignalNode<A> implements Source {
  observers: Array<Computation> | undefined = undefined
  seen = 0
  value: A
  constructor(value: A) {
    this.value = value
  }
  equals(a: A, b: A): boolean {
    return Object.is(a, b)
  }
  refresh(): void {}
  read(): A {
    if (currentObserver !== undefined) track(this)
    return this.value
  }
  write(value: A): void {
    if (this.equals(this.value, value)) return
    this.value = value
    if (this.observers === undefined) return
    batchDepth++
    for (const observer of this.observers) observer.mark(DIRTY)
    batchDepth--
    if (batchDepth === 0) flush()
  }
}

/** A `SignalNode` with its own equality. */
class EqualsSignalNode<A> extends SignalNode<A> {
  readonly #equals: (a: A, b: A) => boolean
  constructor(value: A, equals: (a: A, b: A) => boolean) {
    super(value)
    this.#equals = equals
  }
  override equals(a: A, b: A): boolean {
    return this.#equals(a, b)
  }
}

/** How many times a computed or a watcher has run, ever: what a scene's step counts. */
let runs = 0

/** @internal The runs of computeds and watchers so far (`sigil/test` counts a step's). */
export const computationRuns = (): number => runs

/**
 * What computeds and watchers share: an owner that tracks what it reads while
 * `execute` runs and is refreshed when one of those changes.
 */
abstract class Computation implements Owner {
  sources: Array<Source> | undefined = undefined
  children: Array<Owner> | undefined = undefined
  cleanups: Array<() => void> | undefined = undefined
  runtime: Runtime | undefined
  disposed = false
  state: NodeState = DIRTY
  readonly parent: Owner | undefined
  constructor(parent: Owner | undefined) {
    this.parent = parent
    this.runtime = parent?.runtime
  }

  abstract mark(state: NodeState): void
  /** Runs the body under tracking. */
  abstract execute(): void

  refresh(): void {
    if (this.disposed) return
    if (this.state === CHECK) {
      for (const source of this.sources!) {
        source.refresh()
        if ((this.state as NodeState) === DIRTY) break
      }
    }
    if (this.state === DIRTY) this.run()
    this.state = CLEAN
  }

  run(): void {
    runs++
    disposeOwner(this)
    const previousOwner = currentOwner
    const previousObserver = currentObserver
    const previousIndex = sourceIndex
    const previousSources = newSources
    const previousEpoch = currentEpoch
    currentOwner = this
    currentObserver = this
    sourceIndex = 0
    newSources = undefined
    currentEpoch = ++epochs
    try {
      this.execute()
    } finally {
      const kept = sourceIndex
      const added = newSources
      currentOwner = previousOwner
      currentObserver = previousObserver
      sourceIndex = previousIndex
      newSources = previousSources
      currentEpoch = previousEpoch
      this.relink(kept, added)
    }
  }

  /**
   * The run read the first `kept` previous sources again, in order, then
   * `added`: unlink the previous ones after `kept`, link the added ones.
   */
  relink(kept: number, added: Array<Source> | undefined): void {
    const previous = this.sources
    if (previous !== undefined)
      for (let i = kept; i < previous.length; i++) unlink(previous[i]!, this)
    if (added === undefined) {
      if (previous !== undefined && kept < previous.length)
        this.sources = kept === 0 ? undefined : previous.slice(0, kept)
      return
    }
    for (const source of added)
      source.observers = append(source.observers, this)
    this.sources =
      kept === 0
        ? added.length > 1
          ? added.slice()
          : added
        : previous!.slice(0, kept).concat(added)
  }

  detach(): void {
    if (this.sources !== undefined) {
      for (const source of this.sources) unlink(source, this)
      this.sources = undefined
    }
  }
}

/** A cached derivation (`computed`): a source for the computations that read it. */
class Memo<A> extends Computation implements Source {
  observers: Array<Computation> | undefined = undefined
  seen = 0
  value: A | undefined = undefined
  ran = false
  readonly fn: (previous: A | undefined) => A
  readonly equals: (a: A, b: A) => boolean
  constructor(
    fn: (previous: A | undefined) => A,
    parent: Owner | undefined,
    equals: (a: A, b: A) => boolean,
  ) {
    super(parent)
    this.fn = fn
    this.equals = equals
  }

  mark(state: NodeState): void {
    if (this.state >= state || this.disposed) return
    this.state = state
    if (this.observers !== undefined) {
      for (const observer of this.observers) observer.mark(CHECK)
    }
  }

  execute(): void {
    const next = this.fn(this.value)
    // A first run always counts as a change, whatever it returned (even `undefined`).
    const changed = !this.ran || !this.equals(this.value as A, next)
    this.ran = true
    this.value = next
    if (changed && this.observers !== undefined) {
      for (const observer of this.observers) observer.state = DIRTY
    }
  }

  read(): A {
    if (currentObserver !== undefined) track(this)
    this.refresh()
    return this.value as A
  }
}

/**
 * A computation run for its effect, again after what it read changes, once
 * the outermost write ends. Renderers subclass it (a text binding, a prop) so
 * a binding is one object instead of a few closures; `start` runs it.
 */
export abstract class WatcherNode extends Computation {
  constructor() {
    const parent = ownerNow()
    super(parent)
    adopt(this, parent)
  }

  mark(state: NodeState): void {
    if (this.state >= state || this.disposed) return
    if (this.state === CLEAN) pendingWatchers.push(this)
    this.state = state
  }

  /** Runs it the first time; later runs follow what it read. */
  start(): this {
    this.refresh()
    return this
  }

  dispose(): void {
    this.disposed = true
    this.detach()
    disposeOwner(this)
  }
}

class FnWatcher extends WatcherNode {
  readonly fn: () => void
  constructor(fn: () => void) {
    super()
    this.fn = fn
  }
  execute(): void {
    this.fn()
  }
}

const unlink = (source: Source, observer: Computation): void => {
  const observers = source.observers
  if (observers === undefined) return
  const index = observers.indexOf(observer)
  if (index < 0) return
  if (observers.length === 1) source.observers = undefined
  else {
    observers[index] = observers[observers.length - 1]!
    observers.pop()
  }
}

/**
 * Runs the pending watchers. One that throws does not stop the others: the
 * rest run, then the first error is thrown.
 */
const flush = (): void => {
  let failed = false
  let error: unknown
  while (pendingWatchers.length > 0) {
    const watchers = pendingWatchers.splice(0)
    for (const watcher of watchers) {
      try {
        watcher.refresh()
      } catch (cause) {
        // A watcher whose run threw stays as it was, so a later write reruns it.
        watcher.state = CLEAN
        if (!failed) {
          failed = true
          error = cause
        }
      }
    }
  }
  if (failed) throw error
}

/** A writable value. Reading it inside a computed or watcher subscribes. */
export const signal = <A>(
  initial: A,
  options?: { readonly equals?: (a: A, b: A) => boolean },
): Signal<A> => {
  const node =
    options?.equals === undefined
      ? new SignalNode(initial)
      : new EqualsSignalNode(initial, options.equals)
  const read = (() => node.read()) as Signal<A> & {
    set: Signal<A>["set"]
    update: Signal<A>["update"]
    peek: Signal<A>["peek"]
  }
  read.set = (value) => node.write(value)
  read.update = (f) => node.write(f(node.value))
  read.peek = () => node.value
  return read
}

/** A lazy, cached derivation. It recomputes only when read after a source changed. */
export const computed = <A>(
  fn: (previous: A | undefined) => A,
  options?: { readonly equals?: (a: A, b: A) => boolean },
): Accessor<A> => {
  const parent = ownerNow()
  const node = new Memo(fn, parent, options?.equals ?? Object.is)
  adopt(node, parent)
  return () => node.read()
}

/**
 * Runs `fn` now and again after any signal it read changes. Children created
 * inside are disposed before each rerun, and `onCleanup` runs then too.
 */
export const watch = (fn: () => void): (() => void) => {
  const node = new FnWatcher(fn).start()
  return () => node.dispose()
}

/**
 * `selector(source)` returns `isSelected(key)`. A computation that asks about
 * one key is notified only when that key starts or stops matching, so moving
 * a selection across a list of n rows reruns two bindings, not n.
 */
export const selector = <K>(source: Accessor<K>): ((key: K) => boolean) => {
  const entries = new Map<
    K,
    { readonly node: SignalNode<boolean>; count: number }
  >()
  let current = untrack(source)
  watch(() => {
    const next = source()
    if (Object.is(next, current)) return
    const previous = current
    current = next
    batch(() => {
      entries.get(previous)?.node.write(false)
      entries.get(next)?.node.write(true)
    })
  })
  return (key) => {
    let entry = entries.get(key)
    if (entry === undefined) {
      entry = {
        node: new SignalNode(Object.is(key, current)),
        count: 0,
      }
      entries.set(key, entry)
    }
    const held = entry
    held.count++
    onCleanup(() => {
      if (--held.count === 0) entries.delete(key)
    })
    return held.node.read()
  }
}

/** Defers watchers until `fn` returns, so several writes cause one rerun. */
export const batch = <A>(fn: () => A): A => {
  batchDepth++
  try {
    return fn()
  } finally {
    batchDepth--
    if (batchDepth === 0) flush()
  }
}

/** Reads signals inside `fn` without subscribing the current computation. */
export const untrack = <A>(fn: () => A): A => {
  const previous = currentObserver
  currentObserver = undefined
  try {
    return fn()
  } finally {
    currentObserver = previous
  }
}

/** Opens a new ownership scope. Nothing created inside outlives `dispose`. */
export const owner = <A>(
  fn: (dispose: () => void) => A,
  parent: Owner | undefined = currentOwner,
): A => {
  const owner: Owner = {
    parent,
    children: undefined,
    cleanups: undefined,
    runtime: parent?.runtime,
    disposed: false,
  }
  const dispose = disposer(owner)
  return runWithOwner(owner, () => untrack(() => fn(dispose)))
}

/** Its own function, so `dispose` holds the owner and not the `fn` that filled it. */
const disposer = (owner: Owner) => () => {
  owner.disposed = true
  disposeOwner(owner)
}

/** Registers `fn` to run when the current owner reruns or is disposed. */
export const onCleanup = (fn: () => void): void => {
  const owner = ownerNow()
  if (owner === undefined) return
  if (owner.disposed) return fn()
  owner.cleanups = append(owner.cleanups, fn)
}

export const getOwner = (): Owner | undefined => currentOwner

/** Whether a read now subscribes a computation (internal: projections skip work when it does not). */
export const isTracking = (): boolean => currentObserver !== undefined

export const runWithOwner = <A>(owner: Owner | undefined, fn: () => A): A => {
  const previous = currentOwner
  currentOwner = owner
  try {
    return fn()
  } finally {
    currentOwner = previous
  }
}
