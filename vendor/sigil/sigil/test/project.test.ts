import { describe, expect, it } from "vitest"
import { h, renderUnsafe } from "sigil/dom"
import { For } from "sigil/render"
import { project } from "../src/machine/project.ts"
// test driver: the signal engine, to observe what a projection notifies.
import { computed, owner, watch } from "../src/signal/core.ts"

/** Counts how often `read` reruns as `show` gives the projection new values. */
const runs = <A>(read: () => A) => {
  const seen: Array<A> = []
  owner(() => watch(() => void seen.push(read())))
  return seen
}

describe("project", () => {
  it("a property read reruns only when that property changes", () => {
    const p = project({ a: 1, b: { c: "x" } })
    const a = runs(() => p.value().a)
    const c = runs(() => p.value().b.c)
    p.show({ a: 1, b: { c: "y" } })
    p.show({ a: 2, b: { c: "y" } })
    expect(a).toEqual([1, 2])
    expect(c).toEqual(["x", "y"])
  })

  it("a child keeps its projection while it is the same kind", () => {
    const p = project({ b: { c: 1 } })
    const before = p.value().b
    p.show({ b: { c: 2 } })
    expect(p.value().b).toBe(before)
    expect(p.value().b.c).toBe(2)
  })

  it("added and removed keys notify `in`, Object.keys and the removed property", () => {
    const p = project<Record<string, number>>({ a: 1 })
    const keys = runs(() => Object.keys(p.value()).join(","))
    const hasB = runs(() => "b" in p.value())
    const a = runs(() => p.value().a)
    p.show({ a: 1, b: 2 })
    p.show({ b: 2 })
    expect(keys).toEqual(["a", "a,b", "b"])
    expect(hasB).toEqual([false, true, true])
    expect(a).toEqual([1, undefined])
  })

  it("arrays: keyed rows keep their projection; order, length and primitives reshape", () => {
    const p = project([
      { id: 1, t: "a" },
      { id: 2, t: "b" },
    ])
    const [one, two] = p.value()
    const length = runs(() => p.value().length)
    const ids = runs(() =>
      p
        .value()
        .map((row) => row.id)
        .join(","),
    )
    p.show([
      { id: 2, t: "b" },
      { id: 1, t: "A" },
    ])
    expect(p.value()[0]).toBe(two)
    expect(p.value()[1]).toBe(one)
    expect(one!.t).toBe("A")
    expect(ids).toEqual(["1,2", "2,1"])
    // Order and length share one signal: a reorder reruns a length read too.
    expect(length).toEqual([2, 2])
    p.show([{ id: 2, t: "b" }])
    expect(length).toEqual([2, 2, 1])
    const prims = project([1, 2])
    const sum = runs(() => [...prims.value()].reduce((s, n) => s + n, 0))
    prims.show([1, 3])
    expect(sum).toEqual([3, 4])
  })

  it("a custom key matches rows without an id", () => {
    const p = project(
      [{ name: "x" }, { name: "y" }],
      (item) => (item as { name: string }).name,
    )
    const y = p.value()[1]
    p.show([{ name: "y" }])
    expect(p.value()[0]).toBe(y)
  })

  it("a root that changes kind, or is not an object, is replaced", () => {
    const p = project<unknown>(1)
    const value = runs(() => p.value())
    p.show({ a: 1 })
    p.show([1])
    p.show("x")
    expect(value.map((v) => (typeof v === "object" ? "tree" : v))).toEqual([
      1,
      "tree",
      "tree",
      "x",
    ])
  })

  it("maps and sets are values, not projected trees", () => {
    const counts = new Map([["a", 1]])
    const p = project({ counts, tags: new Set(["a"]) })
    expect(p.value().counts).toBe(counts)
    expect(p.value().tags.has("a")).toBe(true)
  })

  it("writes, deletes and defines throw", () => {
    const p = project({ a: 1, list: [1] })
    const value = p.value() as Record<string, unknown>
    expect(() => {
      value.a = 2
    }).toThrow(/read-only/)
    expect(() => delete value.a).toThrow(/read-only/)
    expect(() => Object.defineProperty(value, "a", { value: 3 })).toThrow(
      /read-only/,
    )
    expect(() => (value.list as Array<number>).push(2)).toThrow(/read-only/)
    expect(() => (value.list as Array<number>).sort()).toThrow(/read-only/)
    // A copy is the caller's: [...list].sort() works.
    expect([...(value.list as Array<number>)].sort()).toEqual([1])
  })

  it("an untracked read makes no signal; a later tracked read still updates", () => {
    const p = project({ a: 1 })
    expect(p.value().a).toBe(1)
    p.show({ a: 2 })
    const a = owner(() => computed(() => p.value().a))
    expect(a()).toBe(2)
    p.show({ a: 3 })
    expect(a()).toBe(3)
  })

  it("is an array for Array.isArray, JSON and spread", () => {
    const p = project([{ id: 1 }])
    expect(Array.isArray(p.value())).toBe(true)
    expect(JSON.stringify(p.value())).toBe('[{"id":1}]')
    expect([...p.value()]).toHaveLength(1)
  })

  it("an index read of an array of strings reruns only when that item changes", () => {
    const p = project(["a", "b", "c"])
    const first = runs(() => p.value()[0])
    const second = runs(() => p.value()[1])
    p.show(["a", "B", "c"])
    expect(first).toEqual(["a"])
    expect(second).toEqual(["b", "B"])
    // A shorter list: the index that went away reads undefined.
    p.show(["a"])
    expect(second).toEqual(["b", "B", undefined])
  })

  it("a part a transition kept (same reference) is not walked again", () => {
    let keyed = 0
    const rows = [{ id: 1 }, { id: 2 }]
    const p = project({ rows, selected: 1 }, (item, index) => {
      keyed++
      return (item as { id?: number }).id ?? index
    })
    keyed = 0
    const selected = runs(() => p.value().selected)
    p.show({ rows, selected: 2 })
    expect(selected).toEqual([1, 2])
    expect(keyed).toBe(0)
  })

  it("renaming one row of a long list reconciles it in place: no Map, no new keys", () => {
    const rows = Array.from({ length: 1000 }, (_, id) => ({
      id,
      label: `${id}`,
    }))
    const p = project(rows)
    const label = runs(() => p.value()[500]!.label)
    const length = runs(() => p.value().length)
    const RealMap = globalThis.Map
    let maps = 0
    globalThis.Map = class extends RealMap<unknown, unknown> {
      constructor(entries?: Iterable<readonly [unknown, unknown]>) {
        super(entries)
        maps++
      }
    } as MapConstructor
    try {
      p.show(
        rows.map((row) =>
          row.id === 500 ? { ...row, label: "renamed" } : row,
        ),
      )
    } finally {
      globalThis.Map = RealMap
    }
    expect(maps).toBe(0)
    expect(label).toEqual(["500", "renamed"])
    expect(length).toEqual([1000])
  })

  it("in place, an item that changes kind under the same key reshapes", () => {
    const p = project<ReadonlyArray<unknown>>([{ t: "a" }, "b"])
    const first = runs(() => JSON.stringify(p.value()[0]))
    const all = runs(() => JSON.stringify([...p.value()]))
    p.show(["a", "b"])
    p.show([{ t: "x" }, "c"])
    expect(first).toEqual(['{"t":"a"}', '"a"', '{"t":"x"}'])
    expect(all).toEqual(['[{"t":"a"},"b"]', '["a","b"]', '[{"t":"x"},"c"]'])
  })
})

describe("For over a projection", () => {
  it("needs no key: a projected row keeps its identity while its id stays, so rows keep their nodes", () => {
    const p = project([
      { id: 1, t: "a" },
      { id: 2, t: "b" },
      { id: 3, t: "c" },
    ])
    const container = document.createElement("div")
    renderUnsafe(
      h.ul(For({ each: p.value, children: (row) => h.li(() => row.t) })),
      container,
    )
    const [one, two, three] = container.querySelectorAll("li")
    p.show([
      { id: 3, t: "c" },
      { id: 1, t: "renamed" },
      { id: 4, t: "d" },
    ])
    const after = [...container.querySelectorAll("li")]
    expect(after.map((li) => li.textContent)).toEqual(["c", "renamed", "d"])
    expect([after[0], after[1]]).toEqual([three, one])
    expect(after).not.toContain(two)
  })
})
