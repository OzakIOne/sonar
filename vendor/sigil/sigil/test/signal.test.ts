import { describe, expect, it } from "vitest"
import {
  batch,
  computed,
  onCleanup,
  owner,
  signal,
  SignalNode,
  watch,
} from "../src/signal/core.ts"

describe("signals", () => {
  it("computes lazily and caches until a source changes", () => {
    const a = signal(1)
    let runs = 0
    const double = computed(() => {
      runs++
      return a() * 2
    })
    expect(runs).toBe(0)
    expect(double()).toBe(2)
    expect(double()).toBe(2)
    expect(runs).toBe(1)
    a.set(2)
    expect(runs).toBe(1)
    expect(double()).toBe(4)
    expect(runs).toBe(2)
  })

  it("runs a diamond once per change, without glitches", () => {
    const a = signal(1)
    const b = computed(() => a() + 1)
    const c = computed(() => a() * 10)
    const seen: Array<string> = []
    owner(() => watch(() => seen.push(`${b()}-${c()}`)))
    a.set(2)
    expect(seen).toEqual(["2-10", "3-20"])
  })

  it("skips watchers whose computed inputs did not change", () => {
    const a = signal(1)
    const parity = computed(() => a() % 2)
    let runs = 0
    owner(() =>
      watch(() => {
        parity()
        runs++
      }),
    )
    a.set(3)
    expect(runs).toBe(1)
    a.set(4)
    expect(runs).toBe(2)
  })

  it("batches writes into one rerun", () => {
    const a = signal(1)
    const b = signal(1)
    let runs = 0
    owner(() =>
      watch(() => {
        a()
        b()
        runs++
      }),
    )
    batch(() => {
      a.set(2)
      b.set(2)
    })
    expect(runs).toBe(2)
  })

  it("cleans up children and cleanups on rerun and dispose", () => {
    const a = signal(1)
    const log: Array<string> = []
    const dispose = owner((dispose) => {
      watch(() => {
        const value = a()
        onCleanup(() => log.push(`cleanup ${value}`))
      })
      return dispose
    })
    a.set(2)
    dispose()
    a.set(3)
    expect(log).toEqual(["cleanup 1", "cleanup 2"])
  })

  it("a computed whose value stays undefined does not notify", () => {
    const a = signal(1)
    const nothing = computed((): undefined => {
      a()
      return undefined
    })
    let runs = 0
    owner(() =>
      watch(() => {
        nothing()
        runs++
      }),
    )
    a.set(2)
    a.set(3)
    expect(runs).toBe(1)
  })

  it("a throwing watcher does not stop the others, and runs again on the next write", () => {
    const a = signal(1)
    const seen: Array<string> = []
    owner(() => {
      watch(() => {
        if (a() === 2) throw new Error("broken binding")
        seen.push(`first ${a()}`)
      })
      watch(() => {
        seen.push(`second ${a()}`)
      })
    })
    expect(() => a.set(2)).toThrow("broken binding")
    expect(seen).toEqual(["first 1", "second 1", "second 2"])
    a.set(3)
    expect(seen).toEqual([
      "first 1",
      "second 1",
      "second 2",
      "first 3",
      "second 3",
    ])
  })

  it("a source read many times, or again after a branch changes, is one edge", () => {
    const flag = new SignalNode(true)
    const a = new SignalNode(1)
    const b = new SignalNode(1)
    let runs = 0
    owner(() =>
      watch(() => {
        runs++
        for (let i = 0; i < 3; i++) a.read()
        if (flag.read()) b.read()
        a.read()
      }),
    )
    expect(a.observers?.length).toBe(1)
    expect(b.observers?.length).toBe(1)
    flag.write(false)
    expect(b.observers).toBeUndefined()
    b.write(2)
    expect(runs).toBe(2)
    flag.write(true)
    expect([a.observers?.length, b.observers?.length]).toEqual([1, 1])
    a.write(2)
    expect(runs).toBe(4)
  })
})
