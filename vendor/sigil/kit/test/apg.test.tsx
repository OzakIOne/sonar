/**
 * One test per row of docs/kit/dialog.md and docs/kit/tabs.md: the keyboard
 * interactions and ARIA attributes the WAI-ARIA Authoring Practices require,
 * through sigil's DOM host in happy-dom. Each name starts with its row id.
 * `pnpm browser:kit` checks the same rows in Chrome.
 */
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { afterEach, describe, expect } from "vitest"
import { Dialog, Tabs } from "@sigil/kit"
import { component } from "sigil/render"
import { cleanup, focusedId, isShown, mount, press } from "./keyboard.ts"

afterEach(cleanup)

const DialogPage = component((props: { readonly modal?: boolean }) =>
  Effect.gen(function* () {
    const dialog = yield* Dialog.use(
      { modal: props.modal ?? true },
      { id: "d" },
    )
    return (
      <div>
        <button id="before">Before</button>
        <button bind={dialog.trigger}>Open</button>
        <div bind={dialog.backdrop} />
        <div bind={dialog.content}>
          <h2 bind={dialog.title}>Delete account?</h2>
          <p bind={dialog.description}>This cannot be undone.</p>
          {/* Focusable, but not a tab stop: focus-in and the trap skip it. */}
          <button id="skipped" tabindex="-1">
            Help
          </button>
          <input id="name" aria-label="Name" />
          <button id="confirm">Delete</button>
          <button bind={dialog.closeTrigger}>x</button>
        </div>
      </div>
    )
  }),
)

const open = Effect.gen(function* () {
  const container = mount(DialogPage({}))
  document.getElementById("d:trigger")!.focus()
  yield* press("Enter")
  return container
})

const attr = (id: string, name: string) =>
  document.getElementById(id)!.getAttribute(name)

describe("Dialog (modal), WAI-ARIA dialog-modal pattern", () => {
  it.live(
    "D-K1 on open, focus moves to the first focusable element inside",
    () =>
      Effect.gen(function* () {
        yield* open
        expect(isShown("d:content")).toBe(true)
        expect(focusedId()).toBe("name")
      }),
  )

  it.live(
    "D-K2 Tab moves to the next element inside; from the last, to the first",
    () =>
      Effect.gen(function* () {
        yield* open
        yield* press("Tab")
        expect(focusedId()).toBe("confirm")
        yield* press("Tab")
        expect(focusedId()).toBe("d:closeTrigger")
        yield* press("Tab")
        expect(focusedId()).toBe("name")
      }),
  )

  it.live(
    "D-K3 Shift+Tab moves to the previous element inside; from the first, to the last",
    () =>
      Effect.gen(function* () {
        yield* open
        yield* press("Tab", true)
        expect(focusedId()).toBe("d:closeTrigger")
        yield* press("Tab", true)
        expect(focusedId()).toBe("confirm")
      }),
  )

  it.live("D-K4 Escape closes the dialog", () =>
    Effect.gen(function* () {
      yield* open
      yield* press("Escape")
      expect(isShown("d:content")).toBe(false)
    }),
  )

  it.live("D-K5 on close, focus returns to the element that opened it", () =>
    Effect.gen(function* () {
      yield* open
      yield* press("Tab")
      yield* press("Escape")
      expect(focusedId()).toBe("d:trigger")
      // Closed by its close button too.
      yield* press("Enter")
      document.getElementById("d:closeTrigger")!.focus()
      yield* press("Enter")
      expect(isShown("d:content")).toBe(false)
      expect(focusedId()).toBe("d:trigger")
    }),
  )

  it.live(
    "D-K6 content outside is out of reach: the page does not scroll, a press outside closes",
    () =>
      Effect.gen(function* () {
        yield* open
        expect(document.documentElement.style.overflow).toBe("hidden")
        document
          .getElementById("before")!
          .dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
        yield* Effect.sleep(20)
        expect(isShown("d:content")).toBe(false)
        expect(document.documentElement.style.overflow).toBe("")
      }),
  )

  it.live("D-K7 a non-modal dialog neither traps Tab nor locks scrolling", () =>
    Effect.gen(function* () {
      mount(DialogPage({ modal: false }))
      document.getElementById("d:trigger")!.focus()
      yield* press("Enter")
      expect(document.documentElement.style.overflow).toBe("")
      expect(attr("d:content", "aria-modal")).toBeNull()
      document.getElementById("d:closeTrigger")!.focus()
      yield* press("Tab")
      expect(focusedId()).toBe("before")
    }),
  )

  it.live("D-A1 the container has role dialog", () =>
    Effect.gen(function* () {
      yield* open
      expect(attr("d:content", "role")).toBe("dialog")
    }),
  )

  it.live("D-A2 a modal dialog has aria-modal=true", () =>
    Effect.gen(function* () {
      yield* open
      expect(attr("d:content", "aria-modal")).toBe("true")
    }),
  )

  it.live("D-A3 aria-labelledby points at its visible title", () =>
    Effect.gen(function* () {
      yield* open
      const title = document.getElementById(
        attr("d:content", "aria-labelledby")!,
      )
      expect(title?.textContent).toBe("Delete account?")
    }),
  )

  it.live("D-A4 aria-describedby points at its description", () =>
    Effect.gen(function* () {
      yield* open
      const description = document.getElementById(
        attr("d:content", "aria-describedby")!,
      )
      expect(description?.textContent).toBe("This cannot be undone.")
    }),
  )

  it.live("D-A5 the trigger says what it opens and whether it is open", () =>
    Effect.gen(function* () {
      mount(DialogPage({}))
      expect(attr("d:trigger", "aria-haspopup")).toBe("dialog")
      expect(attr("d:trigger", "aria-expanded")).toBe("false")
      expect(attr("d:trigger", "aria-controls")).toBe("d:content")
      expect(attr("d:trigger", "type")).toBe("button")
      document.getElementById("d:trigger")!.click()
      expect(attr("d:trigger", "aria-expanded")).toBe("true")
      yield* Effect.void
    }),
  )

  it.live("D-A6 the close button is named Close", () =>
    Effect.gen(function* () {
      yield* open
      expect(attr("d:closeTrigger", "aria-label")).toBe("Close")
    }),
  )
})

const values = ["one", "two", "three"] as const

const TabsPage = component(
  (props: { readonly orientation?: "horizontal" | "vertical" }) =>
    Effect.gen(function* () {
      const tabs = yield* Tabs.use(
        {
          values,
          label: "Settings",
          ...(props.orientation === undefined
            ? {}
            : { orientation: props.orientation }),
        },
        { id: "t" },
      )
      return (
        <div>
          <button id="before">Before</button>
          <div bind={tabs.list}>
            {values.map((value) => (
              <button bind={tabs.trigger(value)}>{value}</button>
            ))}
          </div>
          {values.map((value) => (
            <section bind={tabs.content(value)}>{`panel ${value}`}</section>
          ))}
        </div>
      )
    }),
)

const tabsPage = (orientation?: "horizontal" | "vertical") =>
  Effect.sync(() => {
    mount(TabsPage(orientation === undefined ? {} : { orientation }))
    document.getElementById("t:trigger-one")!.focus()
  })

const selected = () =>
  Array.from(document.querySelectorAll("[role=tab]"))
    .filter((tab) => tab.getAttribute("aria-selected") === "true")
    .map((tab) => tab.id)

describe("Tabs, WAI-ARIA tabs pattern (automatic activation)", () => {
  it.live("T-K1 Tab into the tab list focuses the selected tab", () =>
    Effect.gen(function* () {
      mount(TabsPage({}))
      document.getElementById("t:trigger-two")!.click()
      document.getElementById("before")!.focus()
      yield* press("Tab")
      expect(focusedId()).toBe("t:trigger-two")
    }),
  )

  it.live("T-K2 Tab from the tab list moves to the selected panel", () =>
    Effect.gen(function* () {
      yield* tabsPage()
      yield* press("Tab")
      expect(focusedId()).toBe("t:content-one")
    }),
  )

  it.live(
    "T-K3 Left Arrow focuses and selects the previous tab, wrapping to the last",
    () =>
      Effect.gen(function* () {
        yield* tabsPage()
        yield* press("ArrowLeft")
        expect(focusedId()).toBe("t:trigger-three")
        expect(selected()).toEqual(["t:trigger-three"])
        yield* press("ArrowLeft")
        expect(focusedId()).toBe("t:trigger-two")
      }),
  )

  it.live(
    "T-K4 Right Arrow focuses and selects the next tab, wrapping to the first",
    () =>
      Effect.gen(function* () {
        yield* tabsPage()
        yield* press("ArrowRight")
        expect(focusedId()).toBe("t:trigger-two")
        expect(selected()).toEqual(["t:trigger-two"])
        yield* press("ArrowRight")
        yield* press("ArrowRight")
        expect(focusedId()).toBe("t:trigger-one")
      }),
  )

  it.live("T-K5 Enter or Space on a tab selects it", () =>
    Effect.gen(function* () {
      yield* tabsPage()
      document.getElementById("t:trigger-three")!.focus()
      yield* press("Enter")
      expect(selected()).toEqual(["t:trigger-three"])
      document.getElementById("t:trigger-two")!.focus()
      yield* press(" ")
      expect(selected()).toEqual(["t:trigger-two"])
    }),
  )

  it.live("T-K6 Home and End focus and select the first and last tab", () =>
    Effect.gen(function* () {
      yield* tabsPage()
      yield* press("End")
      expect(focusedId()).toBe("t:trigger-three")
      expect(selected()).toEqual(["t:trigger-three"])
      yield* press("Home")
      expect(focusedId()).toBe("t:trigger-one")
      expect(selected()).toEqual(["t:trigger-one"])
    }),
  )

  it.live(
    "T-K7 a vertical tab list moves with Down and Up instead of Right and Left",
    () =>
      Effect.gen(function* () {
        yield* tabsPage("vertical")
        yield* press("ArrowDown")
        expect(focusedId()).toBe("t:trigger-two")
        yield* press("ArrowUp")
        yield* press("ArrowUp")
        expect(focusedId()).toBe("t:trigger-three")
        yield* press("ArrowRight")
        expect(focusedId()).toBe("t:trigger-three")
      }),
  )

  it.live("T-A1 the tab list has role tablist and a name", () =>
    Effect.gen(function* () {
      yield* tabsPage()
      const list = document.querySelector("[role=tablist]")!
      expect(list.getAttribute("aria-label")).toBe("Settings")
      expect(list.querySelectorAll("[role=tab]")).toHaveLength(3)
    }),
  )

  it.live(
    "T-A2 each tab has role tab; only the selected one is a tab stop",
    () =>
      Effect.gen(function* () {
        yield* tabsPage()
        const tabs = Array.from(document.querySelectorAll("[role=tab]"))
        expect(tabs.map((tab) => tab.getAttribute("tabindex"))).toEqual([
          "0",
          "-1",
          "-1",
        ])
      }),
  )

  it.live(
    "T-A3 each panel has role tabpanel, is a tab stop, and only the selected one is shown",
    () =>
      Effect.gen(function* () {
        yield* tabsPage()
        const panels = Array.from(
          document.querySelectorAll<HTMLElement>("[role=tabpanel]"),
        )
        expect(panels.map((panel) => panel.hidden)).toEqual([false, true, true])
        expect(panels.map((panel) => panel.getAttribute("tabindex"))).toEqual([
          "0",
          "0",
          "0",
        ])
      }),
  )

  it.live("T-A4 each tab has aria-controls pointing at its panel", () =>
    Effect.gen(function* () {
      yield* tabsPage()
      for (const value of values)
        expect(attr(`t:trigger-${value}`, "aria-controls")).toBe(
          `t:content-${value}`,
        )
    }),
  )

  it.live(
    "T-A5 the selected tab has aria-selected=true, the others false",
    () =>
      Effect.gen(function* () {
        yield* tabsPage()
        yield* press("ArrowRight")
        expect(
          values.map((value) => attr(`t:trigger-${value}`, "aria-selected")),
        ).toEqual(["false", "true", "false"])
      }),
  )

  it.live("T-A6 each panel has aria-labelledby pointing at its tab", () =>
    Effect.gen(function* () {
      yield* tabsPage()
      for (const value of values)
        expect(attr(`t:content-${value}`, "aria-labelledby")).toBe(
          `t:trigger-${value}`,
        )
    }),
  )

  it.live("T-A7 the tab list says its orientation", () =>
    Effect.gen(function* () {
      yield* tabsPage("vertical")
      expect(
        document
          .querySelector("[role=tablist]")!
          .getAttribute("aria-orientation"),
      ).toBe("vertical")
    }),
  )
})
