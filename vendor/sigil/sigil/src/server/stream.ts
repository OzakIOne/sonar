import { Cause, Effect, Exit, Schema, type Scope } from "effect"
import { AsyncResult } from "effect/reactivity"
import { mount } from "../render/scoped.ts"
import type { Host, HostNode } from "../render/view.ts"
import { RouterView } from "../router/components.ts"
import {
  type DeferredField,
  Router,
  type RouterShape,
  fieldSchema,
} from "../router/router.ts"
import {
  makeRoot,
  toHtml,
  treeHost,
  type TreeElement,
  type TreeFragment,
  type TreeNode,
  type TreeParent,
} from "../tree/host.ts"
import { CauseJson, type Settled } from "./wire.ts"

/**
 * The pieces of a streamed page (`renderDocument`): the view stays mounted on
 * the server after its first HTML is sent, and each time a deferred field
 * (a route's `defer`) settles, what it changed is sent again as a **swap**: the
 * new content of the elements whose children changed, addressed by their path
 * of element indexes from the app's container (text the parser merges and
 * comments do not move element indexes), with the field's value encoded with
 * its Schema. Before `start` hydrates, an inline script puts each swap in the
 * page and keeps the values; once it has, the values go to the router and the
 * view updates itself.
 */

/** An element whose content is sent again: its path from the container, and its new inner HTML. */
export interface Swap {
  readonly path: ReadonlyArray<number>
  readonly html: string
}

/** A deferred field the first HTML showed pending, and the match it belongs to. */
export interface Streamed {
  readonly id: string
  readonly key: string
  readonly schema: Schema.Codec<unknown, unknown>
  readonly field: DeferredField
}

const t = (node: HostNode): TreeNode => node as unknown as TreeNode

/**
 * `RouterView()` drawn into a tree that stays mounted for the Scope, and the
 * elements whose content changed since the last `swaps()`.
 */
export const liveTree = (
  router: RouterShape,
): Effect.Effect<
  {
    /** The page's HTML now; later `swaps()` hold what changed after it. */
    readonly html: () => string
    readonly swaps: () => ReadonlyArray<Swap>
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const root = makeRoot()
    const changed = new Set<TreeParent>()
    const touch = (parent: TreeParent | null) => {
      if (parent !== null) changed.add(parent)
    }
    const base = treeHost()
    const host: Host = {
      ...base,
      insert: (parent, node, before) => {
        touch(t(node).parent)
        base.insert(parent, node, before)
        touch(t(parent) as TreeParent)
      },
      remove: (node) => {
        touch(t(node).parent)
        base.remove(node)
      },
      setText: (node, text) => {
        base.setText(node, text)
        touch(t(node).parent)
      },
      // An attribute changed: the element is sent again, inside its parent.
      setProp: (node, key, value) => {
        base.setProp(node, key, value)
        touch(t(node).parent)
      },
    }
    yield* mount(host, RouterView(), root as unknown as HostNode).pipe(
      Effect.provideService(Router, router),
    )
    return {
      html: () => {
        changed.clear()
        return inner(root, root)
      },
      swaps: () => swapsOf(root, changed),
    }
  })

/** The HTML of `parent`'s children; at the root, without the mount's own markers. */
const inner = (root: TreeFragment, parent: TreeParent): string =>
  (parent === root ? parent.children.slice(1, -1) : parent.children)
    .map(toHtml)
    .join("")

const attached = (root: TreeFragment, node: TreeParent): boolean => {
  let x: TreeParent | null = node
  while (x !== null && x !== root) x = x.parent
  return x === root
}

/** Element indexes from the container down to `node`. */
const pathOf = (root: TreeFragment, node: TreeParent): Array<number> => {
  const path: Array<number> = []
  for (let x: TreeParent = node; x !== root; x = x.parent!)
    path.unshift(
      x
        .parent!.children.filter((c) => c.kind === "element")
        .indexOf(x as TreeElement),
    )
  return path
}

/** The outermost changed parents still in the page, each sent once. */
const swapsOf = (
  root: TreeFragment,
  changed: Set<TreeParent>,
): ReadonlyArray<Swap> => {
  const live = new Set([...changed].filter((node) => attached(root, node)))
  changed.clear()
  const out: Array<Swap> = []
  for (const node of live) {
    let inside = false
    for (let x = node.parent; x !== null && !inside; x = x.parent)
      inside = live.has(x)
    if (!inside) out.push({ path: pathOf(root, node), html: inner(root, node) })
  }
  return out
}

/** A deferred field's result, encoded; a value its Schema refuses is sent as that failure. */
export const settle = (streamed: Streamed): Settled => {
  const { id, key } = streamed
  const result = streamed.field.cell.peek()
  const own = fieldSchema(streamed.schema, key)
  let cause: Cause.Cause<unknown>
  if (AsyncResult.isSuccess(result) && own !== undefined) {
    const value = Schema.encodeUnknownExit(Schema.toCodecJson(own))(
      result.value,
    )
    if (Exit.isSuccess(value)) return { id, key, value: value.value }
    cause = value.cause
  } else if (AsyncResult.isFailure(result)) cause = result.cause
  else cause = Cause.die(`sigil: the deferred field "${key}" has no value`)
  return { id, key, cause: Schema.encodeSync(CauseJson)(cause) }
}

const json = (value: unknown): string =>
  JSON.stringify(value).replace(/</g, "\\u003c")

/**
 * The script after the app's HTML, inside its container: it moves the state
 * script before it out of the container (hydration finds only the app there),
 * removes itself, and defines `$sigil.s(swaps, settled)`, which the streamed
 * chunks call. Until `start` sets `$sigil.h`, a swap replaces the content of
 * the element at its path and the values are kept in `$sigil.d`; after, the
 * values go to `$sigil.h` and the hydrated view draws them.
 */
export const bootstrap = `<script>(function(){var s=document.currentScript,c=s.parentNode;document.head.appendChild(s.previousElementSibling);s.remove();var $=self.$sigil={d:[],h:null,s:function(w,d){for(var i=0;i<w.length;i++){var t=document.getElementById(w[i][1]);if(!$.h){for(var e=c,p=w[i][0],j=0;j<p.length;j++)e=e.children[p[j]];e.replaceChildren(t.content)}t.remove()}if($.h)$.h(d);else $.d.push.apply($.d,d);document.currentScript.remove()}}})()</script>`

/** A streamed chunk: each swap's HTML in a `<template>`, then the script that applies it with the settled values. */
export const chunk = (
  swaps: ReadonlyArray<Swap>,
  settled: ReadonlyArray<Settled>,
  next: () => number,
): string => {
  const ids = swaps.map(() => `sigil-s${next()}`)
  const templates = swaps
    .map((swap, i) => `<template id="${ids[i]}">${swap.html}</template>`)
    .join("")
  const targets = swaps.map((swap, i) => [swap.path, ids[i]])
  return `${templates}<script>$sigil.s(${json(targets)},${json(settled)})</script>`
}
