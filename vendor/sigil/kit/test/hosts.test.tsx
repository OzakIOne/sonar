/**
 * The same `Dialog` and `Tabs` machines and `connect`, driven by keys on two
 * hosts: sigil's DOM host (happy-dom) and the terminal host. Each host
 * normalizes the bindings its own way and runs the machines' platform work
 * with its own `HostEffects`; one scenario asserts focus and keyboard
 * behaviour on both.
 */
import { it } from "@effect/vitest"
import { Effect, type Scope } from "effect"
import { afterEach, describe, expect } from "vitest"
import { Dialog, Tabs } from "@sigil/kit"
import { renderTerminal, t } from "@sigil/terminal"
import { component } from "sigil/render"
import type { Binding } from "sigil/render"
import { cleanup, focusedId, isShown, mount, press } from "./keyboard.ts"

const values = ["one", "two", "three"]

/** What the scenario needs from a host: press a key, read focus and visibility. */
interface Driver {
  readonly press: (key: string, shift?: boolean) => Effect.Effect<void>
  readonly focused: () => string | undefined
  readonly shown: (id: string) => boolean
}

/** A plain button outside the kit, written as a binding so both hosts draw it. */
const confirm = (onPress: () => void) => (): Binding => ({
  id: "confirm",
  role: "button",
  onPress,
})

const useParts = Effect.gen(function* () {
  const dialog = yield* Dialog.use({}, { id: "d" })
  const tabs = yield* Tabs.use({ values }, { id: "t" })
  return { dialog, tabs }
})

const DomDemo = component(() =>
  Effect.gen(function* () {
    const { dialog, tabs } = yield* useParts
    return (
      <div>
        <button bind={dialog.trigger}>Open</button>
        <div bind={dialog.content}>
          <h2 bind={dialog.title}>Title</h2>
          <button bind={confirm(() => {})}>OK</button>
          <button bind={dialog.closeTrigger}>x</button>
        </div>
        <div bind={tabs.list}>
          {values.map((value) => (
            <button bind={tabs.trigger(value)}>{value}</button>
          ))}
        </div>
        {values.map((value) => (
          <section bind={tabs.content(value)}>{value}</section>
        ))}
      </div>
    )
  }),
)

const TerminalDemo = component(() =>
  Effect.gen(function* () {
    const { dialog, tabs } = yield* useParts
    return t.box(
      t.text({ bind: dialog.trigger }, "Open"),
      t.box(
        { bind: dialog.content },
        t.text({ bind: dialog.title }, "Title"),
        t.text({ bind: confirm(() => {}) }, "OK"),
        t.text({ bind: dialog.closeTrigger }, "x"),
      ),
      t.box(
        { direction: "row", bind: tabs.list },
        ...values.map((value) => t.text({ bind: tabs.trigger(value) }, value)),
      ),
      ...values.map((value) =>
        t.box({ bind: tabs.content(value) }, t.text(value)),
      ),
    )
  }),
)

afterEach(cleanup)

const domDriver = Effect.sync((): Driver => {
  mount(DomDemo())
  return { press, focused: focusedId, shown: isShown }
})

const terminalDriver = Effect.gen(function* () {
  const terminal = yield* renderTerminal(TerminalDemo(), {
    stdout: { write: () => undefined },
    width: 30,
  })
  const find = (id: string) => {
    const walk = (node: (typeof terminal.root.children)[number]): boolean => {
      if (node.kind !== "element" && node.kind !== "fragment") return false
      if (node.kind === "element" && node.props.get("id") === id) {
        for (let x: typeof node.parent = node; x !== null; x = x.parent)
          if (x.kind === "element" && x.props.get("hidden") === true)
            return false
        return true
      }
      return node.children.some(walk)
    }
    return terminal.root.children.some(walk)
  }
  return {
    press: Effect.fnUntraced(function* (key: string, shift = false) {
      terminal.press({ key, shift, ctrl: false })
      yield* Effect.sleep(20)
    }),
    focused: terminal.focused,
    shown: find,
  } satisfies Driver
})

const scenario = Effect.fnUntraced(function* (
  makeDriver: Effect.Effect<Driver, never, Scope.Scope>,
) {
  const host = yield* makeDriver
  // Both hosts start with focus on the first tab stop (the DOM by one Tab from the page).
  if (host.focused() === undefined) yield* host.press("Tab")
  expect(host.focused()).toBe("d:trigger")
  expect(host.shown("d:content")).toBe(false)

  // Enter presses the trigger; focus moves to the first focusable element inside.
  yield* host.press("Enter")
  expect(host.shown("d:content")).toBe(true)
  expect(host.focused()).toBe("confirm")

  // Tab and Shift+Tab stay inside the modal dialog, wrapping at both ends.
  yield* host.press("Tab")
  expect(host.focused()).toBe("d:closeTrigger")
  yield* host.press("Tab")
  expect(host.focused()).toBe("confirm")
  yield* host.press("Tab", true)
  expect(host.focused()).toBe("d:closeTrigger")
  yield* host.press("Tab", true)
  expect(host.focused()).toBe("confirm")

  // Escape closes it and gives focus back to the trigger.
  yield* host.press("Escape")
  expect(host.shown("d:content")).toBe(false)
  expect(host.focused()).toBe("d:trigger")

  // Tab reaches the selected tab only (one tab stop per tab list).
  yield* host.press("Tab")
  expect(host.focused()).toBe("t:trigger-one")
  yield* host.press("ArrowRight")
  expect(host.focused()).toBe("t:trigger-two")
  expect(host.shown("t:content-two")).toBe(true)
  expect(host.shown("t:content-one")).toBe(false)
  yield* host.press("ArrowLeft")
  yield* host.press("ArrowLeft")
  expect(host.focused()).toBe("t:trigger-three")
  yield* host.press("Home")
  expect(host.focused()).toBe("t:trigger-one")
  yield* host.press("End")
  expect(host.focused()).toBe("t:trigger-three")
  expect(host.shown("t:content-three")).toBe(true)

  // Tab leaves the tab list for the selected panel.
  yield* host.press("Tab")
  expect(host.focused()).toBe("t:content-three")
}, Effect.scoped)

describe("one Dialog and one Tabs machine on two hosts", () => {
  it.live("on the DOM host", () => scenario(domDriver))
  it.live("on the terminal host", () => scenario(terminalDriver))
})
