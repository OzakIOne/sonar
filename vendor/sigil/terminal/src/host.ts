import { Effect } from "effect"
import type { Binding, HostEffectsShape, KeyPress } from "sigil/render"
import type { Host, Props } from "sigil/host"
import { treeHost, type TreeElement, type TreeNode } from "sigil/host"

/**
 * The terminal's side of bindings: a tree host whose `normalize` keeps
 * `hidden`, an `id`, `onPress`, `onKey` and a `focusable` mark (`"tab"`: a
 * stop of the Tab sequence, `"program"`: focused only by the component), plus
 * the terminal's host effects. Focus is an element id the host keeps; keys
 * from stdin go to `press`.
 */

export interface TerminalHost {
  readonly host: Host
  readonly effects: HostEffectsShape
  /** Dispatches one key press: the focused element's `onKey` and its ancestors', then the global listeners, then the host's default unless one of them handled it. */
  readonly press: (key: KeyPress) => void
  /** The id of the focused element. */
  readonly focused: () => string | undefined
  /** Focuses the first stop of the Tab sequence when nothing has focus. */
  readonly focusStart: () => void
}

/** The terminal's props for a binding. */
export const normalize = (binding: Binding): Props => {
  const props: Record<string, unknown> = {
    id: binding.id,
    hidden: binding.hidden === true ? true : undefined,
    role: binding.role,
    label: binding.label,
    selected: binding.selected,
    expanded: binding.expanded,
    state: binding.state,
    focusable:
      binding.tabStop === false
        ? "program"
        : binding.tabStop === true || binding.onPress !== undefined
          ? "tab"
          : undefined,
    onPress: binding.onPress,
    onKey: binding.onKey,
  }
  for (const key in props) if (props[key] === undefined) delete props[key]
  return props
}

const elementsOf = (node: TreeNode, out: Array<TreeElement> = []) => {
  if (node.kind === "element") out.push(node)
  if (node.kind === "element" || node.kind === "fragment")
    for (const child of node.children) elementsOf(child, out)
  return out
}

const isShown = (el: TreeElement, root: TreeNode): boolean => {
  for (let node: TreeNode | null = el; node !== null; node = node.parent) {
    if (node === root) return true
    if (node.kind === "element" && node.props.get("hidden") === true)
      return false
  }
  return false
}

export const terminalHost = (
  root: TreeNode,
  onChange: () => void,
): TerminalHost => {
  let focusedNode: TreeElement | undefined
  const traps: Array<string> = []
  const listeners = new Set<(key: KeyPress) => boolean>()

  const byId = (id: string): TreeElement | undefined =>
    elementsOf(root).find(
      (el) => el.props.get("id") === id && isShown(el, root),
    )
  const current = (): TreeElement | undefined =>
    focusedNode !== undefined && isShown(focusedNode, root)
      ? focusedNode
      : undefined
  const stops = (within: TreeNode): Array<TreeElement> =>
    elementsOf(within).filter(
      (el) => el.props.get("focusable") === "tab" && isShown(el, root),
    )
  const focusNode = (el: TreeElement | undefined) => {
    if (el === focusedNode) return
    focusedNode?.props.delete("focused")
    focusedNode = el
    el?.props.set("focused", true)
    onChange()
  }

  const move = (backwards: boolean) => {
    const trap = traps.length === 0 ? undefined : byId(traps.at(-1)!)
    const list = stops(trap ?? root)
    if (list.length === 0) {
      if (trap !== undefined) focusNode(trap)
      return
    }
    const at = current()
    const index = at === undefined ? -1 : list.indexOf(at)
    const next =
      index < 0
        ? backwards
          ? list.length - 1
          : 0
        : (index + (backwards ? -1 : 1) + list.length) % list.length
    focusNode(list[next])
  }

  const effects: HostEffectsShape = {
    focus: (id, options) => {
      const el = byId(id)
      if (el === undefined) return
      focusNode(options?.first === true ? (stops(el)[0] ?? el) : el)
    },
    focused: () => current()?.props.get("id") as string | undefined,
    shown: Effect.fnUntraced(function* (id: string) {
      for (let i = 0; i < 10 && byId(id) === undefined; i++)
        yield* Effect.yieldNow
    }),
    trapFocus: (id) =>
      Effect.acquireRelease(
        Effect.sync(() => traps.push(id)),
        () => Effect.sync(() => traps.splice(traps.lastIndexOf(id), 1)),
      ),
    restoreFocus: (fallback) =>
      Effect.acquireRelease(Effect.sync(current), (previous) =>
        Effect.sync(() => {
          if (previous !== undefined && isShown(previous, root))
            focusNode(previous)
          else effects.focus(fallback)
        }),
      ),
    keys: (handler) =>
      Effect.acquireRelease(
        Effect.sync(() => listeners.add(handler)),
        () => Effect.sync(() => listeners.delete(handler)),
      ),
    // A terminal has no pointer, and its frame does not scroll.
    outsidePress: () => Effect.void,
    lockScroll: Effect.void,
  }

  const press = (key: KeyPress) => {
    const focused = current()
    let handled = false
    for (
      let node: TreeNode | null = focused ?? null;
      node !== null && !handled;
      node = node.parent
    ) {
      if (node.kind !== "element") continue
      const onKey = node.props.get("onKey") as Binding["onKey"]
      if (onKey !== undefined) handled = onKey(key)
    }
    for (const listener of listeners) if (listener(key)) handled = true
    if (handled) return
    if (key.key === "Tab") return move(key.shift)
    if ((key.key === "Enter" || key.key === " ") && focused !== undefined)
      (focused.props.get("onPress") as Binding["onPress"])?.()
  }

  return {
    host: { ...treeHost(onChange), normalize },
    effects,
    press,
    focused: effects.focused,
    focusStart: () => {
      if (current() === undefined) move(false)
    },
  }
}
