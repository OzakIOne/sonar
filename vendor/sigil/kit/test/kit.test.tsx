import { it } from "@effect/vitest"
import { Context, Effect, Exit, Layer, Schema, Scope } from "effect"
import { afterEach, expect } from "vitest"
import { Dialog, Tabs } from "@sigil/kit"
import { Reactivity } from "effect/reactivity"
import { render } from "sigil/dom"
import { inertEffects } from "sigil/host"
import {
  component,
  HostEffects,
  provideService,
  type ServiceFreeChild,
} from "sigil/render"
import { History, Route, Router, RouterView } from "sigil/router"
import { simulate, useMachine, valueMachine } from "sigil/machine"
import { watch } from "sigil/signal"
import { role, Scene, text } from "sigil/test"

const disposers: Array<() => void> = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  document.body.innerHTML = ""
})

const mount = (child: ServiceFreeChild) => {
  const container = document.createElement("div")
  document.body.append(container)
  const scope = Scope.makeUnsafe()
  Effect.runSync(render(child, container).pipe(Scope.provide(scope)))
  disposers.push(() => Effect.runFork(Scope.close(scope, Exit.void)))
  return container
}

const DialogDemo = component(
  (props: {
    readonly input: () => Dialog.DialogInput
    readonly open?: () => boolean
    readonly onOpenChange?: (open: boolean) => void
  }) =>
    Effect.gen(function* () {
      const api = yield* Dialog.use(props.input)
      const open = props.open
      if (open !== undefined) watch(() => api.setOpen(open()))
      // The parent hears of a change by watching `api.open`, not its first value.
      const onOpenChange = props.onOpenChange
      if (onOpenChange !== undefined) {
        let seen = api.open()
        watch(() => {
          const now = api.open()
          if (now !== seen) onOpenChange((seen = now))
        })
      }
      return (
        <div>
          <button bind={api.trigger}>Open</button>
          <div bind={api.content}>
            <h2 bind={api.title}>Title</h2>
            <button bind={api.closeTrigger}>x</button>
          </div>
          <p id="outside">outside</p>
        </div>
      )
    }),
)

it.effect(
  "a dialog opens, wires ARIA, moves focus in, and Escape returns focus to the trigger",
  () =>
    Effect.gen(function* () {
      const changes: Array<boolean> = []
      const scene = yield* Scene.make(
        <DialogDemo
          input={() => ({})}
          onOpenChange={(open) => changes.push(open)}
        />,
      )
      const trigger = role("button", { name: "Open" })
      const dialog = role("dialog", { name: "Title" })
      yield* scene.expect(dialog).toBeHidden
      const content = scene.root.querySelector("[data-part=content]")!
      yield* scene.expect(trigger).toHaveAttribute("aria-controls", content.id)
      yield* scene.click(trigger)
      yield* scene.expect(dialog).toBeVisible
      yield* scene.expect(trigger).toHaveAttribute("aria-expanded", "true")
      yield* scene.expect(role("button", { name: "Close" })).toBeFocused
      const escape = yield* scene.press("Escape")
      // The dialog handled the key, so the browser's default is cancelled.
      expect(escape.defaultPrevented).toBe(true)
      yield* scene.expect(dialog).toBeHidden
      yield* scene.expect(trigger).toBeFocused
      expect(changes).toEqual([true, false])
    }).pipe(Effect.scoped),
)

it.effect(
  "a pointer down outside dismisses, and the listener is gone once closed",
  () =>
    Effect.gen(function* () {
      const changes: Array<boolean> = []
      const scene = yield* Scene.make(
        <DialogDemo
          input={() => ({ defaultOpen: true })}
          onOpenChange={(open) => changes.push(open)}
        />,
      )
      yield* scene.expect(role("dialog")).toBeVisible
      yield* scene.click(text("outside"))
      yield* scene.expect(role("dialog")).toBeHidden
      yield* scene.click(text("outside"))
      expect(changes).toEqual([false])
    }).pipe(Effect.scoped),
)

/** The owner of a controlled dialog: its `open` is this machine's state. */
const toggle = valueMachine({
  name: "toggle",
  schema: Schema.Boolean,
  initial: false,
  events: { Set: { open: Schema.Boolean } },
  on: { Set: (_, { open }) => open },
})

it.live("a controlled dialog follows its prop", () =>
  Effect.sync(() => {
    let setOpen!: (open: boolean) => void
    const Owner = component(() =>
      Effect.gen(function* () {
        const owner = yield* useMachine(toggle)
        setOpen = (open) => owner.send.Set({ open })
        return <DialogDemo input={() => ({})} open={owner.value} />
      }),
    )
    const container = mount(() => <Owner />)
    const content = container.querySelector<HTMLElement>("[data-part=content]")!
    setOpen(true)
    expect(content.hidden).toBe(false)
    setOpen(false)
    expect(content.hidden).toBe(true)
  }),
)

it.effect("tabs select with arrow keys and keep one tab in the tab order", () =>
  Effect.gen(function* () {
    const values = ["one", "two", "three"] as const
    const TabsDemo = component(() =>
      Effect.gen(function* () {
        const api = yield* Tabs.use({ values })
        return (
          <div bind={api.root}>
            <div bind={api.list}>
              {values.map((value) => (
                <button bind={api.trigger(value)}>{value}</button>
              ))}
            </div>
            {values.map((value) => (
              <section bind={api.content(value)}>{`panel ${value}`}</section>
            ))}
          </div>
        )
      }),
    )
    const scene = yield* Scene.make(TabsDemo())
    const tab = (name: string) => role("tab", { name })
    yield* scene.expect(tab("one")).toHaveAttribute("tabindex", "0")
    yield* scene.expect(tab("two")).toHaveAttribute("tabindex", "-1")
    yield* scene.expect(tab("three")).toHaveAttribute("tabindex", "-1")
    yield* scene.press("ArrowLeft", tab("one"))
    yield* scene.expect(tab("three")).toHaveAttribute("aria-selected", "true")
    yield* scene.expect(tab("three")).toBeFocused
    yield* scene.expect(role("tabpanel")).toHaveTexts(["panel three"])
  }).pipe(Effect.scoped),
)

it.effect("tabs simulate without services", () =>
  Effect.gen(function* () {
    const setup = Tabs.setup({ values: ["a", "b"] })
    const { states } = yield* simulate(
      Tabs.machine,
      [Tabs.TabsEvent.Select({ value: "b" })],
      { input: setup.input },
    ).pipe(Effect.provide(setup.provide))
    expect(states.map((state) => state.value)).toEqual(["a", "b"])
  }),
)

it.live("a renderer hears a new tab selection by watching api.value", () =>
  Effect.gen(function* () {
    const calls: Array<string> = []
    const values = ["one", "two"] as const
    const TabsDemo = component(() =>
      Effect.gen(function* () {
        const api = yield* Tabs.use({ values })
        let seen = api.value()
        watch(() => {
          const now = api.value()
          if (now !== seen) calls.push((seen = now))
        })
        return (
          <div bind={api.list}>
            {values.map((value) => (
              <button bind={api.trigger(value)}>{value}</button>
            ))}
          </div>
        )
      }),
    )
    const container = mount(TabsDemo())
    container.querySelectorAll<HTMLElement>("[role=tab]")[1]!.click()
    yield* Effect.sleep(5)
    expect(calls).toEqual(["two"])
  }),
)

it.effect(
  "Open, Close, Open at once: the first Open's focus trap and scroll lock are released before the second's are taken",
  () =>
    Effect.gen(function* () {
      const steps: Array<string> = []
      const held = (name: string) =>
        Effect.acquireRelease(
          Effect.sync(() => steps.push(`take ${name}`)),
          () => Effect.sync(() => steps.push(`release ${name}`)),
        ).pipe(Effect.asVoid)
      const host = {
        ...inertEffects,
        trapFocus: () => held("trap"),
        lockScroll: held("lock"),
        // As the DOM's: waits a frame for the content to show, so Open's work is suspended when Close comes.
        shown: () => Effect.sleep(16),
      }
      const { handle } = yield* Dialog.use({}).pipe(
        Effect.provideService(HostEffects, host),
      )
      handle.send.Open()
      handle.send.Close()
      handle.send.Open()
      expect(steps).toEqual([
        "take trap",
        "take lock",
        "release lock",
        "release trap",
        "take trap",
        "take lock",
      ])
    }).pipe(Effect.scoped),
)

it.live(
  "a dialog in a routed page gets the browser's host effects: Escape closes it, focus moves in and back",
  () =>
    Effect.gen(function* () {
      const root = Route.root()
      const page = Route.make(root, { path: "/" })
      const container = document.createElement("div")
      document.body.append(container)
      yield* Effect.gen(function* () {
        const router = yield* Layer.build(
          Router.layer({
            root,
            pages: [
              Route.page(page, () =>
                DialogDemo({ input: () => ({ defaultOpen: true }) }),
              ),
            ],
          }),
        ).pipe(Effect.map(Context.get(Router)))
        yield* router.settled
        yield* render(provideService(RouterView(), Router, router), container)
      }).pipe(Effect.provide([History.layerMemory("/"), Reactivity.layer]))
      yield* Effect.sleep(20)
      const content = container.querySelector<HTMLElement>(
        "[data-part=content]",
      )!
      expect(content.hidden).toBe(false)
      expect(document.activeElement).toBe(
        container.querySelector("[data-part=closeTrigger]"),
      )
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
      yield* Effect.sleep(20)
      expect(content.hidden).toBe(true)
      expect(document.activeElement).toBe(
        container.querySelector("[data-part=trigger]"),
      )
    }).pipe(Effect.scoped),
)
