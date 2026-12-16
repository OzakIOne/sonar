import { Context, Effect, Option } from "effect"
import { diagnose } from "../diagnostics/index.ts"
import { SIGIL_HOT_STATE_DROPPED } from "../diagnostics/codes.ts"
import {
  nested,
  type InstrumentationShape,
  type Started,
  type Starting,
} from "../instrumentation/instrumentation.ts"
import { codecsOf } from "../log/codecs.ts"
import type { AnyMachine } from "../machine/definition.ts"
import type { Tagged } from "../machine/machine.ts"
import {
  type AnyContent,
  component,
  type HostNode,
  isView,
  nodes,
  view,
  withRuntime,
} from "../render/view.ts"
import { batch, onCleanup, SignalNode, untrack } from "../signal/core.ts"

/**
 * Hot updates in `vite dev` (`@sigil/vite` writes the calls; apps never
 * import this module). Each component a module declares goes through `hot`,
 * which returns a stand-in: every view it makes is a region that builds the
 * component's current code. When Vite runs the edited module again, `update`
 * rebuilds the regions of the components it declares, in place: the router,
 * the services and the components around them are not touched, so route
 * data, query results and the rest of the page stay.
 *
 * What a rebuilt component runs again keeps its state: each actor started in
 * it starts from the state of the actor it replaces, matched by machine name
 * and start order (as the replay matches them). A machine whose definition
 * changed gets its old state encoded with the old state Schema and decoded
 * with the new one; when that fails it starts from its initial state and
 * `SIGIL_HOT_STATE_DROPPED` is reported. The fields the user typed in
 * (`input`, `textarea`, `select`) keep their value, and the focused one its
 * focus and selection.
 */

type Fn = (...args: ReadonlyArray<unknown>) => unknown

/** A component as the module that declares it last defined it, and its views on the page. */
interface Entry {
  impl: Fn
  /** The code the module's last run declared; becomes `impl` on `update`. */
  next: Fn
  readonly instances: Set<Instance>
}

/** The components of one module, by name: kept in `import.meta.hot.data` across its runs. */
export type Registry = Map<string, Entry>

/** A live actor started inside an instance. */
interface Live {
  readonly name: string
  readonly machine: AnyMachine
  readonly snapshot: () => Tagged
}

/** An actor's state when its component was rebuilt. */
interface Kept {
  readonly machine: AnyMachine
  readonly state: Tagged
}

/** A field's value and focus when its component was rebuilt. */
interface Field {
  readonly key: string
  readonly value: string
  readonly checked: boolean
  readonly focused: boolean
  readonly selection: readonly [number | null, number | null] | undefined
}

/** One view of a hot component on the page: its region and the actors inside it. */
interface Instance {
  readonly version: SignalNode<number>
  readonly parent: Instance | undefined
  readonly live: Array<Live>
  /** While it is rebuilt: the states of the actors it had, by machine name, in start order. */
  kept: Map<string, Array<Kept>> | undefined
  /** The region's markers, once built. */
  first: HostNode | undefined
  last: HostNode | undefined
}

/** The instance a component is built in, for the instances built inside it. */
class Within extends Context.Service<Within, Instance>()("sigil/hmr/Within") {}

/** The registry of a module: `import.meta.hot.data`'s, so it outlives the module's runs. */
export const registry = (data: { sigil?: Registry } | undefined): Registry =>
  data === undefined ? new Map() : (data.sigil ??= new Map())

const isEffect = (u: unknown): u is Effect.Effect<unknown, unknown, never> =>
  Effect.isEffect(u)

/** Whether `out` is what a component returns: a view, a body to run, or a list of views. */
const isComponentResult = (out: unknown) =>
  isView(out) ||
  isEffect(out) ||
  (Array.isArray(out) && out.length > 0 && out.every(isView))

/**
 * Declares the component `name` of a module: returns a function called like
 * `impl` whose views rebuild when `update` brings new code. A call that
 * returns something other than a view, a body (an Effect) or a list of views
 * returns it unchanged: a capitalized helper that is not a component.
 */
export const hot = <F>(registry: Registry, name: string, impl: F): F => {
  if (typeof impl !== "function") return impl
  let entry = registry.get(name)
  if (entry === undefined) {
    entry = { impl: impl as Fn, next: impl as Fn, instances: new Set() }
    registry.set(name, entry)
  } else entry.next = impl as Fn
  const known = entry
  const proxy = (...args: ReadonlyArray<unknown>) => {
    const out = known.impl(...args)
    return isComponentResult(out) ? instanceOf(known, name, args, out) : out
  }
  Object.defineProperty(proxy, "name", { value: (impl as Fn).name })
  return Object.assign(proxy, impl) as F
}

/** What a component's result renders as: a body runs as a component's. */
const contentOf = (name: string, out: unknown): AnyContent =>
  isEffect(out)
    ? component({ tag: name }, () => out as Effect.Effect<AnyContent>)()
    : (out as AnyContent)

const instanceOf = (
  entry: Entry,
  name: string,
  args: ReadonlyArray<unknown>,
  out: unknown,
) =>
  view(() => {
    let instance: Instance | undefined
    return withRuntime(
      (runtime) => {
        instance = makeInstance(
          Option.getOrUndefined(Context.getOption(runtime.context, Within)),
        )
        // Its hooks under its own key, after an outer boundary's: the other features' are kept.
        return runtime.merge(
          Context.add(
            nested(runtime.context, "sigil/hmr", hooksOf(instance)),
            Within,
            instance,
          ),
        )
      },
      // Without a runtime (`renderUnsafe`) nothing runs actors: the instance only rebuilds.
      () => build(entry, name, args, out, instance ?? makeInstance(undefined)),
    )
  })

const makeInstance = (parent: Instance | undefined): Instance => ({
  version: new SignalNode(0),
  parent,
  live: [],
  kept: undefined,
  first: undefined,
  last: undefined,
})

const build = (
  entry: Entry,
  name: string,
  args: ReadonlyArray<unknown>,
  out: unknown,
  instance: Instance,
): Array<HostNode> => {
  entry.instances.add(instance)
  onCleanup(() => entry.instances.delete(instance))
  let first: unknown = out
  const built = nodes(() => {
    instance.version.read()
    const next = first ?? untrack(() => entry.impl(...args))
    first = undefined
    return contentOf(name, next)
  })
  instance.first = built[0]
  instance.last = built[built.length - 1]
  return built
}

/** How the actors started inside `instance` are watched: listed while they run, started from a kept state. */
const hooksOf = (instance: Instance): InstrumentationShape => ({
  actor: Effect.fnUntraced(function* ({ machine, name }: Starting) {
    const kept = instance.kept?.get(name)?.shift()
    const from = kept === undefined ? undefined : carry(kept, machine)
    if (kept !== undefined && from === undefined)
      yield* diagnose(SIGIL_HOT_STATE_DROPPED, {
        where: `machine "${name}"`,
      })
    const started = ({ actor }: Started) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const live: Live = {
            name,
            machine,
            snapshot: () => actor.getSnapshot(),
          }
          instance.live.push(live)
          return live
        }),
        (live) =>
          Effect.sync(() => {
            const at = instance.live.indexOf(live)
            if (at !== -1) instance.live.splice(at, 1)
          }),
      ).pipe(Effect.asVoid)
    return from === undefined ? { started } : { from, started }
  }),
})

/** `kept`'s state for `machine`: as is for the same machine, else through the old and new state Schemas. */
const carry = (kept: Kept, machine: AnyMachine): Tagged | undefined => {
  if (kept.machine === machine) return kept.state
  const encoded = codecsOf(kept.machine).encodeState(kept.state)
  if (Option.isNone(encoded)) return undefined
  return Option.getOrUndefined(
    codecsOf(machine).decode(encoded.value as never),
  ) as Tagged | undefined
}

const isDescendant = (instance: Instance, of: ReadonlySet<Instance>) => {
  for (let up = instance.parent; up !== undefined; up = up.parent)
    if (of.has(up)) return true
  return false
}

/**
 * After the module of `registry` ran again: every view of a component it
 * declares is rebuilt with the new code (a view inside another rebuilt one
 * goes with it), its actors started from the states they had and its fields
 * given back what was typed in them.
 */
export const update = (registry: Registry): void => {
  const changed = [...registry.values()].filter(
    (entry) => entry.next !== entry.impl,
  )
  for (const entry of changed) entry.impl = entry.next
  const all = new Set(changed.flatMap((entry) => [...entry.instances]))
  const tops = [...all].filter((instance) => !isDescendant(instance, all))
  const fields = tops.map((instance) => {
    const kept = new Map<string, Array<Kept>>()
    for (const live of instance.live)
      kept.set(live.name, [
        ...(kept.get(live.name) ?? []),
        { machine: live.machine, state: live.snapshot() },
      ])
    instance.kept = kept
    return fieldsIn(instance)
  })
  batch(() => {
    for (const instance of tops)
      instance.version.write(instance.version.value + 1)
  })
  tops.forEach((instance, i) => {
    instance.kept = undefined
    restore(instance, fields[i]!)
  })
}

/** What a field is matched by in the rebuilt view: its tag, type, name and label, in order. */
const keyOf = (el: Element) =>
  [
    el.tagName,
    el.getAttribute("type") ?? "",
    el.getAttribute("name") ?? "",
    el.getAttribute("aria-label") ?? "",
    el.id,
  ].join("|")

const isField = (
  node: Element,
): node is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
  node.tagName === "INPUT" ||
  node.tagName === "TEXTAREA" ||
  node.tagName === "SELECT"

/** The fields between an instance's markers, in document order; none off the DOM. */
const controlsIn = (instance: Instance) => {
  const out: Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement> =
    []
  const first = instance.first as unknown as Node | undefined
  const last = instance.last as unknown as Node | undefined
  if (first === undefined || typeof first.nodeType !== "number") return out
  for (let node: Node | null = first; node !== null; node = node.nextSibling) {
    if (node.nodeType === 1) {
      const el = node as Element
      if (isField(el)) out.push(el)
      for (const inner of el.querySelectorAll("input, textarea, select"))
        out.push(inner as HTMLInputElement)
    }
    if (node === last) break
  }
  return out
}

const fieldsIn = (instance: Instance): ReadonlyArray<Field> =>
  controlsIn(instance).map((el) => {
    const root = el.getRootNode() as Document | ShadowRoot
    const focused = root.activeElement === el
    const selection =
      focused && el.tagName !== "SELECT"
        ? ([
            (el as HTMLInputElement).selectionStart,
            (el as HTMLInputElement).selectionEnd,
          ] as const)
        : undefined
    return {
      key: keyOf(el),
      value: el.value,
      checked: (el as HTMLInputElement).checked === true,
      focused,
      selection,
    }
  })

/** Gives the rebuilt fields their kept value and focus, matched by key in order. */
const restore = (instance: Instance, fields: ReadonlyArray<Field>) => {
  if (fields.length === 0) return
  const queues = new Map<string, Array<Field>>()
  for (const field of fields)
    queues.set(field.key, [...(queues.get(field.key) ?? []), field])
  for (const el of controlsIn(instance)) {
    const field = queues.get(keyOf(el))?.shift()
    if (field === undefined) continue
    if (el.value !== field.value) el.value = field.value
    if (
      el.tagName === "INPUT" &&
      (el as HTMLInputElement).checked !== field.checked
    )
      (el as HTMLInputElement).checked = field.checked
    if (!field.focused) continue
    el.focus()
    if (field.selection !== undefined && field.selection[0] !== null)
      (el as HTMLInputElement).setSelectionRange(
        field.selection[0],
        field.selection[1] ?? field.selection[0],
      )
  }
}
