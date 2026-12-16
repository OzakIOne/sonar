import type { Context, Effect, Scope } from "effect"
import {
  SigilError,
  SIGIL_NO_RUNTIME,
  SIGIL_VIEW_OUTSIDE_RENDERER,
} from "../diagnostics/codes.ts"
import {
  type Accessor,
  batch,
  computed,
  getOwner,
  onCleanup,
  owner,
  runWithOwner,
  SignalNode,
  untrack,
  watch,
  WatcherNode,
} from "../signal/core.ts"
import type { Runtime } from "../signal/services.ts"
import type { Binding } from "./platform.ts"

/**
 * The renderer port. Views are descriptions that do not know their host: a
 * renderer supplies a Host and builds them into its own node type. The DOM
 * host is `sigil/dom`, the in-memory tree host (strings, terminals, tests) is
 * `sigil/tree`, and an adapter for another engine implements these ten calls.
 *
 * Nodes are created in document order, except a multi-node `For` row whose
 * `(` marker comes after its content: `hydrate` relies on it to adopt
 * server-rendered nodes instead of creating them.
 */
export interface HostNode {
  readonly "~sigil/HostNode": unique symbol
}

export interface Host {
  /**
   * `parent` is the element it is built in (set or not), or `null` at the
   * top of a mount into a fragment: the DOM takes its namespace from it.
   */
  readonly createElement: (tag: string, parent: HostNode | null) => HostNode
  readonly createText: (text: string) => HostNode
  readonly isText: (node: HostNode) => boolean
  readonly setText: (node: HostNode, text: string) => void
  /**
   * An invisible node that marks the edge of a reactive range. Labels: `[`
   * `]` a region, `for` `/for` a list, `(` `)` a list row, `sigil` `/sigil`
   * a mount.
   */
  readonly createMarker: (label: string) => HostNode
  /** A detached container, so a range can update before it is attached. */
  readonly createFragment: () => HostNode
  readonly parent: (node: HostNode) => HostNode | null
  readonly next: (node: HostNode) => HostNode | null
  readonly insert: (
    parent: HostNode,
    node: HostNode,
    before: HostNode | null,
  ) => void
  readonly remove: (node: HostNode) => void
  /** Optional: removes every node strictly between two siblings in one call. */
  readonly clearBetween?: (start: HostNode, end: HostNode) => void
  /** Sets one prop; `on*` keys are event handlers, `undefined` removes. */
  readonly setProp: (element: HostNode, key: string, value: unknown) => void
  /** Turns a part's binding into this host's props (what `bind` sets). */
  readonly normalize: (binding: Binding) => Props
}

let activeHost: Host | undefined
/** The element whose children are being built: what `createElement` is told. */
let filling: HostNode | null = null

/** Runs `fn` with `parent` as the element new elements are built in. */
const fillingIn = <A>(parent: HostNode | null, fn: () => A): A => {
  const previous = filling
  filling = parent
  try {
    return fn()
  } finally {
    filling = previous
  }
}

/** Runs `fn` with `host` as the host every View built inside it uses. */
export const withHost = <A>(host: Host, fn: () => A): A => {
  const previous = activeHost
  activeHost = host
  try {
    return fn()
  } finally {
    activeHost = previous
  }
}

const currentHost = (): Host => {
  if (activeHost === undefined)
    throw new SigilError(SIGIL_VIEW_OUTSIDE_RENDERER)
  return activeHost
}

const ViewTypeId: unique symbol = Symbol.for("sigil/View")

/**
 * The tag of a member view: one that fits only in the children of `Parent`,
 * typed `Members<Parent>`, and not in any other child (`Child` holds
 * only string tags). `component({ tag: "Avatar", inside: "AvatarGroup" }, …)`
 * makes views tagged `Inside<"AvatarGroup", "Avatar">`.
 */
export interface Inside<Parent extends string, Name extends string = string> {
  readonly "only inside": Parent
  readonly member: Name
}

/** What a view's tag can be: an element or component tag, or a member's `Inside`. */
export type Tag = string | Inside<string, string>

/**
 * A lazily built piece of UI. `T` is the tag of its root element, or the tag
 * its component declares, which lets a view API type children: a list
 * accepts only `View<"li">`, an `AvatarGroup` only `View<Inside<"AvatarGroup">>`. `E` and `R`
 * are in `Effect<A, E, R>`'s order. `E` is the typed errors its component
 * bodies can fail with: renderers take only views whose `E` is `never`, so a
 * failure nothing handles is a type error (`recover` handles them). `R` is
 * the Effect services its components need: `render` requires them, so a
 * missing service is a type error too. Views built
 * by fragments, components without a declared tag and regions are
 * `View<string>`.
 */
export interface View<
  out T extends Tag = string,
  out E = never,
  out R = never,
> {
  readonly [ViewTypeId]: {
    readonly tag: T
    readonly services: () => R
    readonly errors: () => E
  }
  readonly build: () => ReadonlyArray<HostNode>
}

/** Content made of `V`: a value, nothing, an accessor of content or a list of content. */
export type Content<V> =
  | V
  | null
  | undefined
  | false
  | Accessor<Content<V>>
  | ReadonlyArray<Content<V>>

/**
 * Any child: views, text, and their reactive or list forms. `E` is the typed
 * errors its views may fail with: `never` by default, which is what renderers
 * take; builders take `Child<unknown>` and collect them (`ErrorsOf`).
 */
export type Child<E = never> = Content<
  View<string, E, unknown> | string | number | true
>

/** Children restricted to views whose tag is one of `T`. */
export type Only<T extends Tag> = Content<View<T, unknown, unknown>>

/**
 * The children of a compound component's parent: views of its members
 * (`Name` narrows which), whose typed errors are `E` and which need the
 * services `R` (and a body's `Scope`). By default they cannot fail and need
 * no service: a member that does is placed through `recover` or
 * `provideService`, or the parent declares what it lets them need. It then
 * provides those services to them (`members(parent, children, services)`),
 * or needs them itself.
 */
export type Members<
  Parent extends string,
  Name extends string = string,
  E = never,
  R = never,
> = Content<View<Inside<Parent, Name>, E, R | Scope.Scope>>

/**
 * Any content a builder passes through without placing it in an element:
 * children and member views. `component`, `For`, `Show` and `recover` take
 * it, and their view keeps its tag (`TagOf`), so a member stays a member.
 */
export type AnyContent = Content<
  View<Tag, unknown, unknown> | string | number | true
>

/**
 * A child that needs no services. Components with Effect bodies (`Scope`)
 * are allowed: they run with the services of whatever renders them. JSX
 * children and islands are this.
 */
export type ServiceFreeChild = Content<
  View<string, never, Scope.Scope> | string | number | true
>

/**
 * The services every view in `C` needs, through accessors and lists. The
 * search stops 8 levels deep, which only the recursive `Content` type itself
 * reaches (its views were counted on the way down).
 */
export type ServicesOf<
  C,
  Depth extends ReadonlyArray<0> = [],
> = Depth["length"] extends 8
  ? never
  : C extends View<Tag, unknown, infer R>
    ? R
    : C extends () => infer X
      ? ServicesOf<X, [...Depth, 0]>
      : C extends ReadonlyArray<infer X>
        ? ServicesOf<X, [...Depth, 0]>
        : never

/**
 * The typed errors every view in `C` may fail with, through accessors and
 * lists: what a `recover` above them must handle.
 */
export type ErrorsOf<
  C,
  Depth extends ReadonlyArray<0> = [],
> = Depth["length"] extends 8
  ? never
  : // A child whose type is `any` (an expression that did not type-check) adds
    // no error: its own error is already reported, not a second one here.
    0 extends 1 & C
    ? never
    : C extends View<Tag, infer E, unknown>
      ? E
      : C extends () => infer X
        ? ErrorsOf<X, [...Depth, 0]>
        : C extends ReadonlyArray<infer X>
          ? ErrorsOf<X, [...Depth, 0]>
          : never

export const view = <T extends Tag = string, R = never, E = never>(
  build: () => ReadonlyArray<HostNode>,
): View<T, E, R> => ({ [ViewTypeId]: brand, build }) as unknown as View<T, E, R>

const brand = { tag: undefined as never }

export const isView = (u: unknown): u is View =>
  typeof u === "object" && u !== null && ViewTypeId in u

/** Builds every node of `child`, in order. Accessors become reactive regions. */
export const nodes = (
  child: AnyContent,
  out: Array<HostNode> = [],
): Array<HostNode> => {
  if (child === null || child === undefined || typeof child === "boolean")
    return out
  if (typeof child === "string" || typeof child === "number") {
    out.push(currentHost().createText(String(child)))
  } else if (Array.isArray(child)) {
    for (const c of child as ReadonlyArray<AnyContent>) nodes(c, out)
  } else if (isView(child)) {
    out.push(...child.build())
  } else if (typeof child === "function") {
    region(child as Accessor<AnyContent>, out)
  }
  return out
}

const clearBetween = (host: Host, start: HostNode, end: HostNode): void => {
  if (host.clearBetween !== undefined) return host.clearBetween(start, end)
  for (
    let node = host.next(start);
    node !== null && node !== end;
    node = host.next(start)
  )
    host.remove(node)
}

/** The nodes from `start` to `end`, both included, as they are attached now. */
const range = (host: Host, start: HostNode, end: HostNode): Array<HostNode> => {
  const out: Array<HostNode> = []
  for (
    let node: HostNode | null = start;
    node !== null;
    node = host.next(node)
  ) {
    out.push(node)
    if (node === end) break
  }
  return out
}

/**
 * A reactive region. While its value is text it is one text node, updated in
 * place: no markers. The first time it holds anything else it opens a range
 * between two markers, and updates replace whatever is between them now
 * (including nodes a nested region inserted later). One object per region:
 * no closure keeps the view that built it alive.
 */
class Region extends WatcherNode {
  readonly host: Host
  readonly accessor: Accessor<AnyContent>
  /** The element it was built in, where what it shows later is built too. */
  readonly within: HostNode | null = filling
  text: HostNode | undefined = undefined
  /** The markers, once it holds anything other than text. */
  first: HostNode | undefined = undefined
  last: HostNode | undefined = undefined
  constructor(host: Host, accessor: Accessor<AnyContent>) {
    super()
    this.host = host
    this.accessor = accessor
  }

  execute(): void {
    const previous = activeHost
    activeHost = this.host
    try {
      this.update(this.accessor())
    } finally {
      activeHost = previous
    }
  }

  update(value: AnyContent): void {
    const host = this.host
    const isText = typeof value === "string" || typeof value === "number"
    const start = this.first
    const end = this.last
    if (start === undefined || end === undefined) {
      const text = this.text
      if (isText) {
        if (text === undefined) this.text = host.createText(String(value))
        else host.setText(text, String(value))
        return
      }
      const opened = host.createMarker("[")
      const next = untrack(() => fillingIn(this.within, () => nodes(value)))
      const closed = host.createMarker("]")
      let parent = text === undefined ? null : host.parent(text)
      if (parent === null) {
        parent = host.createFragment()
        if (text !== undefined) host.insert(parent, text, null)
      }
      host.insert(parent, opened, text ?? null)
      host.insert(parent, closed, text === undefined ? null : host.next(text))
      if (text !== undefined) host.remove(text)
      this.text = undefined
      this.first = opened
      this.last = closed
      for (const node of next) host.insert(parent, node, closed)
      return
    }
    const only = host.next(start)
    if (
      isText &&
      only !== null &&
      only !== end &&
      host.next(only) === end &&
      host.isText(only)
    ) {
      host.setText(only, String(value))
      return
    }
    const next = untrack(() => fillingIn(this.within, () => nodes(value)))
    clearBetween(host, start, end)
    const parent = host.parent(end)!
    for (const node of next) host.insert(parent, node, end)
  }
}

const region = (accessor: Accessor<AnyContent>, out: Array<HostNode>): void => {
  const self = new Region(currentHost(), accessor).start()
  if (self.first === undefined || self.last === undefined) out.push(self.text!)
  else out.push(...range(self.host, self.first, self.last))
}

/** A reactive prop: sets `key` on `el` to `get()`, again when it changes. */
class PropBinding extends WatcherNode {
  readonly host: Host
  readonly el: HostNode
  readonly key: string
  readonly get: Accessor<unknown>
  constructor(host: Host, el: HostNode, key: string, get: Accessor<unknown>) {
    super()
    this.host = host
    this.el = el
    this.key = key
    this.get = get
  }
  execute(): void {
    this.host.setProp(this.el, this.key, this.get())
  }
}

/** A part's binding: the host's props for it, patched key by key. */
class BindBinding extends WatcherNode {
  readonly host: Host
  readonly el: HostNode
  readonly get: Accessor<Binding>
  previous: Props = {}
  constructor(host: Host, el: HostNode, get: Accessor<Binding>) {
    super()
    this.host = host
    this.el = el
    this.get = get
  }
  execute(): void {
    const { host, el, previous } = this
    const next = host.normalize(this.get())
    for (const key in previous) {
      if (!(key in next)) host.setProp(el, key, undefined)
    }
    for (const key in next) {
      if (previous[key] !== next[key]) host.setProp(el, key, next[key])
    }
    this.previous = next
  }
}

export type Props = Readonly<Record<string, unknown>>

/** One entry of a `class` list: a class name, or a falsy value that adds none. */
export type ClassName = string | false | null | undefined

/**
 * A `class` given as a list (`[styles.num, () => up() && styles.up]`): falsy
 * entries are dropped, and each accessor is its own binding, so a change
 * reruns that entry alone before the class is written again.
 */
export type ClassList = ReadonlyArray<ClassName | Accessor<ClassName>>

/** Writes a `class` list's joined names; each reactive entry fills its own slot. */
class ClassBinding {
  readonly host: Host
  readonly el: HostNode
  readonly key: string
  readonly slots: Array<ClassName>
  written: string | undefined = undefined
  building = true
  constructor(host: Host, el: HostNode, key: string, list: ClassList) {
    this.host = host
    this.el = el
    this.key = key
    this.slots = list.map((entry) =>
      typeof entry === "function" ? undefined : entry,
    )
    list.forEach((entry, index) => {
      if (typeof entry === "function")
        new ClassEntry(this, index, entry).start()
    })
    this.building = false
    this.write()
  }
  write(): void {
    if (this.building) return
    let joined = ""
    for (const slot of this.slots)
      if (slot) joined = joined === "" ? slot : `${joined} ${slot}`
    if (joined === this.written) return
    this.written = joined
    this.host.setProp(this.el, this.key, joined)
  }
}

class ClassEntry extends WatcherNode {
  readonly owner: ClassBinding
  readonly index: number
  readonly get: Accessor<ClassName>
  constructor(owner: ClassBinding, index: number, get: Accessor<ClassName>) {
    super()
    this.owner = owner
    this.index = index
    this.get = get
  }
  execute(): void {
    this.owner.slots[this.index] = this.get()
    this.owner.write()
  }
}

/**
 * Builds one element. A function value for a non-event prop is reactive;
 * `bind` takes a part's reactive binding, which the host normalizes to its
 * props, patching keys that appear, change or disappear; `ref` receives the
 * host node.
 */
export const element = <T extends string>(
  tag: T,
  props: Props,
  children?: Child<unknown>,
): View<T> =>
  view<T>(() => {
    const host = currentHost()
    const el = host.createElement(tag, filling)
    for (const key in props) {
      if (key === "children" || key === "ref" || key === "bind") continue
      const value = props[key]
      if (Array.isArray(value) && (key === "class" || key === "className")) {
        new ClassBinding(host, el, key, value as ClassList)
      } else if (typeof value === "function" && !key.startsWith("on")) {
        new PropBinding(host, el, key, value as Accessor<unknown>).start()
      } else {
        host.setProp(el, key, value)
      }
    }
    const bind = props["bind"]
    if (typeof bind === "function")
      new BindBinding(host, el, bind as Accessor<Binding>).start()
    // `fillingIn`, inlined: no closure per element.
    const outer = filling
    filling = el
    let built: Array<HostNode>
    try {
      built = nodes(children ?? (props["children"] as Child<unknown>))
    } finally {
      filling = outer
    }
    for (const node of built) host.insert(el, node, null)
    const ref = props["ref"]
    if (typeof ref === "function") (ref as (el: HostNode) => void)(el)
    return [el]
  })

/**
 * The tags of every view in `C`, through accessors and lists; text is
 * `string`, nothing (`null`, `false`) adds none. A component keeps it, so
 * `component(() => h.li("a"))` fits in a list and one returning a member
 * stays a member.
 */
export type TagOf<
  C,
  Depth extends ReadonlyArray<0> = [],
> = Depth["length"] extends 8
  ? never
  : 0 extends 1 & C
    ? string
    : C extends View<infer T, unknown, unknown>
      ? T
      : C extends () => infer X
        ? TagOf<X, [...Depth, 0]>
        : C extends ReadonlyArray<infer X>
          ? TagOf<X, [...Depth, 0]>
          : C extends string | number
            ? string
            : never

const isEffect = (u: unknown): u is Effect.Effect<AnyContent, unknown, never> =>
  typeof u === "object" && u !== null && "~effect/Effect" in u

const runtimeOf = (caller: string): Runtime => {
  const runtime = getOwner()?.runtime
  if (runtime === undefined) throw new SigilError(SIGIL_NO_RUNTIME, caller)
  return runtime
}

/**
 * Builds `build` under a child owner whose runtime is `f` of the current one:
 * how a view gives its subtree another Context.
 */
export const withRuntime = <A>(
  f: (runtime: Runtime) => Runtime,
  build: () => A,
): A => {
  const parent = getOwner()
  // Without a runtime (`renderUnsafe`) no component body reads a service:
  // one that is an Effect reports SIGIL_NO_RUNTIME itself.
  if (parent?.runtime === undefined) return build()
  const runtime = f(parent.runtime)
  return owner((dispose) => {
    runWithOwner(parent, () => onCleanup(dispose))
    getOwner()!.runtime = runtime
    return build()
  })
}

/** The Context of the component being built, for framework components that read a service at runtime. */
export const currentContext = (caller: string) => runtimeOf(caller).context

/**
 * What `component` can declare about its view: its own `tag`, instead of its
 * root element's, and `inside`, the parent tag it is a member of.
 */
export interface ComponentOptions<
  Name extends string,
  Parent extends string = never,
> {
  readonly tag: Name
  /** The parent whose children it fits in: its view is a member, tagged `Inside<Parent, Name>`, and fits nowhere else. */
  readonly inside?: Parent
}

/** The tag of the views of a component declared with `{ tag: Name, inside?: Parent }`. */
export type DeclaredTag<Name extends string, Parent extends string> = [
  Parent,
] extends [never]
  ? Name
  : Inside<Parent, Name>

/**
 * Where `component` was called: `file:line` of the first frame outside this
 * module, from a stack captured once per declaration (V8's `at … (url:l:c)`
 * and Firefox/Safari's `fn@url:l:c`). Arrows have no name, but every
 * component has a declaration site.
 */
export const declaredAt = (stack: string | undefined): string | undefined => {
  for (const line of (stack ?? "").split("\n").slice(1)) {
    if (line.includes("/render/view.")) continue
    const site = /([^/\\\s(@]+?):(\d+):\d+\)?\s*$/.exec(line)
    if (site !== null) return `${site[1]!.replace(/\?.*$/, "")}:${site[2]}`
  }
  return undefined
}

/**
 * A component's name in failure reports and error boundaries: its declared
 * tag, else its function's name, followed by where it was declared:
 * `Greeting (App.ts:12)`, or `App.ts:12` for an unnamed arrow.
 */
export const nameOf = (
  tag: string | undefined,
  fnName: string,
  site: string | undefined,
): string => {
  const own = tag ?? (fnName === "" ? undefined : fnName)
  return own === undefined
    ? (site ?? "component")
    : site === undefined
      ? own
      : `${own} (${site})`
}

/**
 * Declares a component: `fn` runs when the view is built, under the owner
 * that inserts it. It takes the props `fn` takes, or none: `Item({ label })`,
 * `Outlet()`. Its root tag is kept, so `component((p) => h.li(...))` fits in
 * a list.
 *
 * Options first declare its own tag: `component({ tag: "AvatarGroup" }, fn)`
 * is a `View<"AvatarGroup">`. With `inside`, it is a member of a compound
 * component: `component({ tag: "Avatar", inside: "AvatarGroup" }, fn)` is a
 * `View<Inside<"AvatarGroup", "Avatar">>`, which fits only in children typed
 * `Members<"AvatarGroup">`: not in an element, a page or a renderer. The
 * parent's body places them with `members("AvatarGroup", props.children)`.
 *
 * The body may be an Effect: `component(() => Effect.gen(function* () { const
 * notes = yield* Notes; ... }))`. It runs synchronously (a body must not
 * wait: load data with a `query`), with a Scope that closes when the
 * component is removed. Its services, and `Scope`, become the view's `R`, so
 * the app only compiles once `render` provides them. Its typed errors become
 * the view's `E`, so it only compiles once a `recover` above it handles them;
 * a body that fails with one renders that `recover`'s fallback. A defect (or
 * a body that waits) renders what the nearest `ErrorBoundary` returns for its
 * Cause; with none, it renders nothing and the failure is logged with the
 * component's name: its tag or function name, and where it was declared.
 */
export function component<
  const Name extends string,
  Args extends [] | [props: unknown],
  V extends AnyContent,
  E,
  R,
  const Parent extends string = never,
>(
  options: ComponentOptions<Name, Parent>,
  fn: (...args: Args) => Effect.Effect<V, E, R>,
): (
  ...args: Args
) => View<
  DeclaredTag<Name, Parent>,
  ErrorsOf<V> | E,
  ServicesOf<V> | R | Scope.Scope
>
export function component<
  const Name extends string,
  Args extends [] | [props: unknown],
  V extends AnyContent,
  const Parent extends string = never,
>(
  options: ComponentOptions<Name, Parent>,
  fn: (...args: Args) => V,
): (
  ...args: Args
) => View<DeclaredTag<Name, Parent>, ErrorsOf<V>, ServicesOf<V>>
export function component<
  Args extends [] | [props: unknown],
  V extends AnyContent,
  E,
  R,
>(
  fn: (...args: Args) => Effect.Effect<V, E, R>,
): (
  ...args: Args
) => View<TagOf<V>, ErrorsOf<V> | E, ServicesOf<V> | R | Scope.Scope>
export function component<
  Args extends [] | [props: unknown],
  V extends AnyContent,
>(
  fn: (...args: Args) => V,
): (...args: Args) => View<TagOf<V>, ErrorsOf<V>, ServicesOf<V>>
export function component(
  ...declaration: ReadonlyArray<unknown>
): (...args: ReadonlyArray<unknown>) => View<Tag, unknown, unknown> {
  const fn = declaration[declaration.length - 1] as (
    ...args: ReadonlyArray<unknown>
  ) => unknown
  const declared = (declaration[0] as { readonly tag?: string } | undefined)
    ?.tag
  const name = nameOf(
    declaration.length > 1 ? declared : undefined,
    fn.name,
    declaredAt(new Error().stack),
  )
  return (...args) =>
    view(() =>
      untrack(() => {
        const out = fn(...args)
        return isEffect(out)
          ? runtimeOf(`component "${name}"`).runBody(name, out, (child) =>
              nodes(child as AnyContent),
            )
          : nodes(out as AnyContent)
      }),
    )
}

/**
 * Places the members of `parent` in the parent's own markup: a compound
 * component's body writes `h.div(members("AvatarGroup", props.children))`.
 * It keeps their errors and services and drops their placement, so call it
 * only in the body of the component they are members of.
 *
 * With `services`, the parent is their **provider**: the members, and every
 * component inside them, run with those services, which leave the view's
 * `R`. `members("Tabs", props.children, Context.make(TabsContext, handle))`
 * gives each `Tab` the parent's machine handle; a member that reads
 * `TabsContext` then compiles only in a parent that provides it. A nearer
 * provider of the same service wins.
 */
export function members<
  const Parent extends string,
  const C extends Content<View<Inside<NoInfer<Parent>>, unknown, unknown>>,
>(parent: Parent, children: C): View<string, ErrorsOf<C>, ServicesOf<C>>
export function members<
  const Parent extends string,
  const C extends Content<View<Inside<NoInfer<Parent>>, unknown, unknown>>,
  I,
>(
  parent: Parent,
  children: C,
  services: Context.Context<I>,
): View<string, ErrorsOf<C>, Exclude<ServicesOf<C>, I>>
export function members(
  _parent: string,
  children: AnyContent,
  services?: Context.Context<never>,
): View<string, unknown, unknown> {
  return services === undefined
    ? view(() => nodes(children))
    : view(() =>
        withRuntime(
          (runtime) => runtime.merge(services),
          () => nodes(children),
        ),
      )
}

/** Renders `children` while `when` is truthy, else `fallback`. */
export const Show = <
  T,
  V extends AnyContent,
  F extends AnyContent = undefined,
>(props: {
  readonly when: Accessor<T | null | undefined | false>
  readonly fallback?: F
  readonly children: V | ((value: Accessor<T>) => V)
}): Accessor<V | F | undefined> => {
  const open = computed(() => Boolean(props.when()))
  return () => {
    if (!open()) return props.fallback
    const children = props.children
    return typeof children === "function"
      ? (children as (value: Accessor<T>) => V)(() => props.when() as T)
      : children
  }
}

/** The cases of a `Match`: one view per state tag, each given its state, narrowed. */
export type MatchCases<S extends { readonly _tag: string }> = {
  readonly [K in S["_tag"]]: (
    state: Accessor<Extract<S, { readonly _tag: K }>>,
  ) => AnyContent
}

/**
 * Renders the case of the handle's current state tag. Every tag needs a case
 * (a missing one is a type error), and a case is built once each time the
 * state enters its tag: a change within the tag reaches only what reads its
 * `state` accessor, narrowed to that tag.
 *
 *   Match(feed, { Offline: () => "offline", Retrying: (state) => h.span("retry ", () => state().attempt) })
 */
export const Match = <
  S extends { readonly _tag: string },
  const C extends MatchCases<S>,
>(
  handle: { readonly state: Accessor<S> },
  cases: C,
): Accessor<ReturnType<C[keyof C]>> => {
  const tag = computed(() => handle.state()._tag)
  return () => {
    const current = tag() as S["_tag"]
    // Keeps the last state of this tag, so a read while the case is being left never sees another tag.
    const state = computed<S>((previous) => {
      const next = handle.state()
      return next._tag === current || previous === undefined ? next : previous
    })
    return untrack(() =>
      (cases[current] as unknown as (state: Accessor<S>) => AnyContent)(state),
    ) as ReturnType<C[keyof C]>
  }
}

interface Row {
  readonly start: HostNode
  readonly end: HostNode
  readonly dispose: () => void
  /** Position in the previous render, or -1 for a row built in this one. */
  index: number
  /** Its position now, behind the `index` accessor its children got; none when they take no index. */
  readonly at: SignalNode<number> | undefined
}

/**
 * The positions of the longest run of rows whose previous indices increase:
 * those rows stay where they are, every other row moves. A swap of two rows
 * moves two rows, not everything between them.
 */
const longestIncreasing = (indices: ReadonlyArray<number>): Set<number> => {
  const tails: Array<number> = []
  const previous = new Int32Array(indices.length)
  for (let i = 0; i < indices.length; i++) {
    const value = indices[i]!
    if (value < 0) continue
    let low = 0
    let high = tails.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (indices[tails[mid]!]! < value) low = mid + 1
      else high = mid
    }
    previous[i] = low > 0 ? tails[low - 1]! : -1
    tails[low] = i
  }
  const keep = new Set<number>()
  for (
    let i = tails.length > 0 ? tails[tails.length - 1]! : -1;
    i >= 0;
    i = previous[i]!
  )
    keep.add(i)
  return keep
}

/**
 * A keyed list. Each item keeps its nodes and its owner while it stays in the
 * list (matched by `key`, default identity); only new items are built. Over
 * a projection (`handle.project`) identity is the row's key (`id` by
 * default): a row keeps its projection while it stays, so `For` needs no
 * `key` there. Rows
 * that build one element are that element, with no markers. Moves follow the
 * longest increasing subsequence, a list built from nothing is inserted in
 * one go, and an emptied list is cleared in one host call when it can be.
 * The result keeps the row tag.
 *
 * `index` is an accessor of the row's position, which follows it when the
 * list is reordered: `(row, index) => h.li(() => index() + 1, ". ", …)`.
 * Only a `children` that takes it pays for it (one signal per row).
 */
export const For = <T, V extends AnyContent>(props: {
  readonly each: Accessor<ReadonlyArray<T>>
  readonly key?: (item: T) => unknown
  readonly fallback?: V
  readonly children: (item: T, index: Accessor<number>) => V
}): View<TagOf<V>, ErrorsOf<V>, ServicesOf<V>> =>
  view<TagOf<V>, ServicesOf<V>, ErrorsOf<V>>(() => {
    const host = currentHost()
    const start = host.createMarker("for")
    host.insert(host.createFragment(), start, null)
    let end: HostNode | null = null
    const keyOf = props.key ?? ((item: T) => item)
    const outer = filling
    let byKey = new Map<unknown, Row>()
    let current: Array<Row> = []
    let showingFallback = false
    const indexed = props.children.length > 1

    const build = (item: T, index: number, into: HostNode): Row =>
      owner((dispose) => {
        const at = indexed ? new SignalNode(index) : undefined
        const built = nodes(
          props.children(item, at === undefined ? noIndex : () => at.read()),
        )
        if (built.length === 1 && !host.isText(built[0]!)) {
          host.insert(into, built[0]!, null)
          return { start: built[0]!, end: built[0]!, dispose, index: -1, at }
        }
        const rowStart = host.createMarker("(")
        const rowEnd = host.createMarker(")")
        host.insert(into, rowStart, null)
        for (const node of built) host.insert(into, node, null)
        host.insert(into, rowEnd, null)
        return { start: rowStart, end: rowEnd, dispose, index: -1, at }
      })

    watch(() => {
      const items = props.each()
      // Read the length tracked: a projection's array keeps its identity and
      // signals a new length or order through it.
      void items.length
      untrack(() =>
        withHost(host, () =>
          fillingIn(outer, () => {
            const parent = host.parent(start)!
            if (showingFallback) {
              clearBetween(host, start, end!)
              showingFallback = false
            }
            const scratch = host.createFragment()
            const next: Array<Row> = []
            const nextByKey = new Map<unknown, Row>()
            let reused = 0
            for (let i = 0; i < items.length; i++) {
              const item = items[i]!
              const k = keyOf(item)
              let row = nextByKey.has(k) ? undefined : byKey.get(k)
              if (row === undefined) row = build(item, i, scratch)
              else reused++
              nextByKey.set(k, row)
              next[i] = row
            }
            if (reused === 0) {
              for (const row of current) row.dispose()
              if (current.length > 0) clearBetween(host, start, end!)
              host.insert(parent, scratch, end)
            } else {
              const live = new Set(next)
              for (const row of current) {
                if (live.has(row)) continue
                row.dispose()
                for (const node of range(host, row.start, row.end))
                  host.remove(node)
              }
              const keep = longestIncreasing(next.map((row) => row.index))
              let anchor = end!
              for (let i = next.length - 1; i >= 0; i--) {
                const row = next[i]!
                if (!keep.has(i)) {
                  for (const node of range(host, row.start, row.end))
                    host.insert(parent, node, anchor)
                }
                anchor = row.start
              }
            }
            for (let i = 0; i < next.length; i++) next[i]!.index = i
            if (indexed && reused > 0)
              batch(() => {
                for (let i = 0; i < next.length; i++) next[i]!.at!.write(i)
              })
            current = next
            byKey = nextByKey
            if (next.length === 0 && props.fallback !== undefined) {
              for (const node of nodes(props.fallback))
                host.insert(parent, node, end)
              showingFallback = true
            }
            if (end === null) {
              end = host.createMarker("/for")
              host.insert(parent, end, null)
            }
          }),
        ),
      )
    })
    onCleanup(() => {
      for (const row of current) row.dispose()
    })
    return range(host, start, end!)
  })

/** What a `children` that takes no index gets: never read. */
const noIndex: Accessor<number> = () => -1

/**
 * Renders `child` into `container` with `host`, under a fresh owner whose
 * component bodies run with `runtime` (`makeRuntime`). Without one, only plain
 * components can be built, and Effect stays out of the bundle. Returns its
 * dispose.
 */
export const mountUnsafe = (
  host: Host,
  child: Child,
  container: HostNode,
  runtime?: Runtime,
): (() => void) =>
  owner((dispose) => {
    if (runtime !== undefined) getOwner()!.runtime = runtime
    withHost(host, () => {
      const start = host.createMarker("sigil")
      const built = fillingIn(container, () => nodes(child))
      const end = host.createMarker("/sigil")
      host.insert(container, start, null)
      for (const node of built) host.insert(container, node, null)
      host.insert(container, end, null)
      removeOnCleanup(host, start, end)
    })
    return dispose
  }, undefined)

/** Its own function, so the cleanup does not keep the mounted view alive. */
const removeOnCleanup = (host: Host, start: HostNode, end: HostNode): void =>
  onCleanup(() => {
    for (const node of range(host, start, end)) host.remove(node)
  })
