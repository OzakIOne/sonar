// @vitest-environment node
import v8 from "node:v8"
import vm from "node:vm"
import { it } from "@effect/vitest"
import { Effect, Scope } from "effect"
import { describe, expect } from "vitest"
import { h } from "sigil/dom"
import { component, For } from "sigil/render"
import { makeRuntime } from "sigil/host"
import { renderTreeUnsafe } from "sigil/tree"
import { project } from "../src/machine/project.ts"
import { owner, signal, watch } from "../src/signal/core.ts"

/**
 * What one item of a long list keeps alive, measured on the JS heap after
 * forced collections. Each budget is the measured size with room for V8
 * versions, and far under what the bug it guards against costs.
 */

v8.setFlagsFromString("--expose-gc")
const gc = vm.runInNewContext("gc") as () => void

const heap = () => {
  for (let i = 0; i < 4; i++) gc()
  return v8.getHeapStatistics().used_heap_size
}

/** The heap `make` keeps per item, for `count` items. */
const bytesPer = (count: number, make: (count: number) => unknown) => {
  const before = heap()
  const kept = make(count)
  const after = heap()
  expect(kept).toBeDefined()
  return (after - before) / count
}

/** Whether `make`'s object is collected once nothing but what it built holds it. */
const collected = Effect.fnUntraced(function* (make: () => object) {
  const ref = new WeakRef(make())
  // A WeakRef keeps its target until the current job ends.
  yield* Effect.sleep(1)
  heap()
  return ref.deref() === undefined
})

describe("memory per item", () => {
  it("a watcher of two signals: exactly sized edges, no array per run", () => {
    const per = bytesPer(10_000, (count) =>
      owner(() => {
        const cells = []
        for (let i = 0; i < count; i++) {
          const a = signal(i)
          const b = signal(i)
          watch(() => a() + b())
          a.set(i + 1)
          cells.push(a, b)
        }
        return cells
      }),
    )
    // Two signals (a node and four closures each), the watcher and its edges:
    // 1,117 bytes in Node (8-byte pointers). Edge arrays grown by `push`
    // reserve 17 slots each, and a watcher wrapped in closures: 1,559 bytes.
    expect(per).toBeLessThan(1250)
  })

  it("a projected row read by a binding: one signal node per property read", () => {
    const per = bytesPer(10_000, (count) => {
      const rows = Array.from({ length: count }, (_, id) => ({
        id,
        label: "row",
      }))
      const p = project(rows)
      owner(() => {
        for (const row of p.value()) watch(() => row.label)
      })
      return p
    })
    // The row, its node, Proxy and label cell, the watcher and its edges: 773
    // bytes in Node. A cell made with `signal()` adds four closures: 1,080.
    expect(per).toBeLessThan(880)
  })

  it("a row whose component body is an Effect", () => {
    const scope = Scope.makeUnsafe()
    const runtime = Effect.runSync(makeRuntime.pipe(Scope.provide(scope)))
    const Row = component((props: { readonly id: number }) =>
      Effect.succeed(h.span(String(props.id))),
    )
    const per = bytesPer(10_000, (count) => {
      const ids = Array.from({ length: count }, (_, id) => id)
      return renderTreeUnsafe(
        For({ each: () => ids, children: (id) => Row({ id }) }),
        { runtime },
      )
    })
    // The component's owner, runtime, Scope and Context, its span and For's
    // row: 1,421 bytes in Node. A runtime of five closures, and an owner
    // tied to its parent and Scope by three more: 2,525.
    expect(per).toBeLessThan(1600)
  })

  it.live(
    "a mounted view's bindings and owners do not keep the views that built it",
    () =>
      Effect.gen(function* () {
        const kept: Array<() => void> = []
        expect(
          yield* collected(() => {
            const props = { class: () => "row" }
            const { dispose } = renderTreeUnsafe(h.div(props, h.span("text")))
            kept.push(dispose)
            return props
          }),
        ).toBe(true)
        for (const dispose of kept) dispose()
      }),
  )
})
