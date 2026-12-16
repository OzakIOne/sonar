import { Effect, Schema } from "effect"
import { it } from "@effect/vitest"
import { describe, expect } from "vitest"
import { Tabs } from "@sigil/kit"
import {
  paint,
  parseKeys,
  renderTerminal,
  t,
  type TerminalInput,
} from "@sigil/terminal"
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine"
import { component, HostEffects, type View } from "sigil/render"
import { renderTree, renderTreeUnsafe } from "sigil/tree"

const fakeStdin = () => {
  const listeners = new Set<(chunk: { toString(): string }) => void>()
  const stdin: TerminalInput = {
    on: (_, listener) => listeners.add(listener),
    off: (_, listener) => listeners.delete(listener),
    resume: () => undefined,
    pause: () => undefined,
  }
  return { stdin, type: (text: string) => listeners.forEach((f) => f(text)) }
}

describe("paint", () => {
  it("lays out borders, rows and columns", () => {
    const { root } = renderTreeUnsafe(
      t.box(
        { border: "round", title: "Hi", paddingX: 1 },
        t.box(
          { direction: "row", gap: 1 },
          t.text("a"),
          t.spacer(),
          t.text("right"),
        ),
        t.box({ border: "single" }, t.text("one\ntwo")),
      ),
    )
    expect(paint(root, 16, { ansi: false })).toEqual([
      "╭─ Hi ─────────╮",
      "│ a      right │",
      "│ ┌──────────┐ │",
      "│ │one       │ │",
      "│ │two       │ │",
      "│ └──────────┘ │",
      "╰──────────────╯",
    ])
  })

  it("shares free width between flexible boxes and emits SGR codes", () => {
    const { root } = renderTreeUnsafe(
      t.box(
        { direction: "row" },
        t.box({ border: "single" }, t.text("x")),
        t.box(
          { border: "single" },
          t.text(
            { bold: true, color: "red" },
            "y",
            t.text({ inverse: true }, "z"),
          ),
        ),
      ),
    )
    const lines = paint(root, 10)
    expect(lines[1]).toBe("│x  ││\x1b[1;31my\x1b[0m\x1b[1;7;31mz\x1b[0m │")
  })

  it("types children by the terminal content model", () => {
    // @ts-expect-error a box holds views, not bare text
    t.box("text")
    // @ts-expect-error text holds strings and text runs, not boxes
    t.text(t.box())
    // @ts-expect-error unknown style
    t.text({ blink: true }, "x")
    expect(parseKeys("\x1b[Cq\x03")).toEqual([
      { key: "ArrowRight", shift: false, ctrl: false },
      { key: "q", shift: false, ctrl: false },
      { key: "c", shift: false, ctrl: true },
    ])
  })
})

const counter = valueMachine({
  name: "counter",
  schema: Schema.Number,
  initial: (n: number) => n,
  events: { Set: { n: Schema.Number } },
  on: { Set: (_, { n }) => n },
})

/** A view of a counter machine's state; `set` sends it events. */
const counted = (initial: number, view: (n: () => number) => View<"box">) => {
  let send!: (n: number) => void
  const Counter = component(() =>
    Effect.gen(function* () {
      const count = yield* useMachine(counter, { input: initial })
      send = (n) => count.send.Set({ n })
      return view(count.value)
    }),
  )
  return { view: Counter(), set: (n: number) => send(n) }
}

describe("reactivity", () => {
  it.effect("repaints when a machine's state changes", () =>
    Effect.gen(function* () {
      const count = counted(1, (n) =>
        t.box(
          { border: "single" },
          t.text(() => `count ${n()}`),
        ),
      )
      const root = yield* renderTree(count.view)
      expect(paint(root, 11, { ansi: false })[1]).toBe("│count 1  │")
      count.set(42)
      expect(paint(root, 11, { ansi: false })[1]).toBe("│count 42 │")
    }).pipe(Effect.scoped),
  )

  it.live(
    "coalesces writes into one redraw that rewrites changed lines only",
    () =>
      Effect.gen(function* () {
        const writes: Array<string> = []
        const stdout = {
          columns: 12,
          rows: 10,
          write: (chunk: string) => writes.push(chunk),
        }
        const count = counted(0, (n) =>
          t.box(
            t.text("static"),
            t.text(() => `n=${n()}`),
          ),
        )
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* renderTerminal(count.view, { stdout })
            writes.length = 0
            for (let i = 1; i <= 5; i++) count.set(i)
            yield* Effect.sleep("5 millis")
          }),
        )
        expect(writes[0]).toBe("\x1b[2;1Hn=5         \x1b[K")
        expect(writes.at(-1)).toBe("\x1b[0m\x1b[?25h\x1b[?1049l")
        expect(writes).toHaveLength(2)
      }),
  )
})

describe("kit machines in the terminal", () => {
  const panels = ["One", "Two", "Three"]
  const App = component(() =>
    Effect.gen(function* () {
      const api = yield* Tabs.use({ values: panels })
      return t.box(
        t.box(
          { direction: "row", bind: api.list },
          ...panels.map((panel) =>
            t.text({ bind: api.trigger(panel) }, panel[0]!),
          ),
        ),
        ...panels.map((panel) =>
          t.box({ bind: api.content(panel) }, t.text(`panel ${panel}`)),
        ),
      )
    }),
  )

  it.live("the host gives arrow keys to the focused tab list", () =>
    Effect.gen(function* () {
      const { stdin, type } = fakeStdin()
      const terminal = yield* renderTerminal(App(), {
        stdout: { write: () => undefined },
        stdin,
        width: 12,
      })
      yield* Effect.sleep("1 millis")
      expect(terminal.frame()).toEqual(["OTT         ", "panel One   "])
      type("\x1b[C")
      yield* Effect.sleep("1 millis")
      expect(terminal.frame()[1]).toBe("panel Two   ")
      type("\x1b[D\x1b[D")
      yield* Effect.sleep("1 millis")
      expect(terminal.frame()[1]).toBe("panel Three ")
      expect(terminal.focused()).toMatch(/:trigger-Three$/)
    }),
  )

  it.live("a key a global handler handles skips the host's default", () =>
    Effect.gen(function* () {
      const { stdin, type } = fakeStdin()
      let trapped = false
      const Trap = State({ On: {} })
      const trap = Machine.make({
        name: "trap",
        state: Trap,
        event: Event({ Noop: {} }),
        initial: Trap.On,
      }).background(() =>
        Effect.gen(function* () {
          const host = yield* HostEffects
          // While trapped, Tab is handled here: the focus must not move.
          yield* host.keys((key) => trapped && key.key === "Tab")
          return yield* Effect.never
        }),
      )
      const Trapping = component(() =>
        Effect.gen(function* () {
          yield* useMachine(trap)
          return App()
        }),
      )
      const terminal = yield* renderTerminal(Trapping(), {
        stdout: { write: () => undefined },
        stdin,
        width: 12,
      })
      yield* Effect.sleep("1 millis")
      const first = terminal.focused()
      type("\t")
      yield* Effect.sleep("1 millis")
      const second = terminal.focused()
      expect(second).not.toBe(first)
      trapped = true
      type("\t")
      yield* Effect.sleep("1 millis")
      expect(terminal.focused()).toBe(second)
    }),
  )

  it("parses Shift+Tab", () => {
    expect(parseKeys("\x1b[Z\t")).toEqual([
      { key: "Tab", shift: true, ctrl: false },
      { key: "Tab", shift: false, ctrl: false },
    ])
  })
})
