import { Context, Effect, Schema } from "effect"
import {
  anatomy,
  Elements,
  Event,
  type Handle,
  Machine,
  State,
  type UseMachineOptions,
  useMachine,
} from "sigil/machine"
import { type Binding, HostEffects } from "sigil/render"

/**
 * Dialog behaviour with no markup and no platform: open state, dismissal
 * (Escape, a press outside), focus moved in on open and back where it was on
 * close, a focus trap and a scroll lock while modal, and an optional
 * auto-close timer. The platform work is the host's `HostEffects`, owned by
 * the `Open` state, so leaving `Open` releases it. Follows the WAI-ARIA
 * modal dialog pattern (docs/kit/dialog.md).
 */

export const DialogState = State({ Closed: {}, Open: {} })
export type DialogState = typeof DialogState.Type

export const DialogEvent = Event({
  Open: {},
  Close: {},
  Toggle: {},
  Dismiss: { reason: Schema.Literals(["escape", "outside"]) },
})
export type DialogEvent = typeof DialogEvent.Type

export interface DialogInput {
  /** Open on start. To control the dialog, send `Open` and `Close` when your prop changes. */
  readonly defaultOpen?: boolean
  readonly modal?: boolean
  readonly closeOnEscape?: boolean
  readonly closeOnOutsideClick?: boolean
  /** Closes the dialog on its own after this many milliseconds. */
  readonly autoCloseMs?: number
}

/** The options a dialog actor reads while it runs; `current` reads the latest props. */
export class DialogOptions extends Context.Service<
  DialogOptions,
  { readonly current: () => DialogInput }
>()("@sigil/kit/DialogOptions") {}

/**
 * What every renderer's `useMachine` takes for a dialog actor, and what
 * `connect` reads. To hear when it opens or closes, the renderer watches
 * `api.open()`, as it sends a controlled `open` prop with `api.setOpen`.
 */
export const setup = (input: DialogInput | (() => DialogInput)) => {
  const current = typeof input === "function" ? input : () => input
  return {
    current,
    input: { open: current().defaultOpen ?? false },
    provide: Context.make(DialogOptions, { current }),
  }
}

export const parts = anatomy("dialog", [
  "trigger",
  "backdrop",
  "content",
  "title",
  "description",
  "closeTrigger",
])

const whileOpen = Effect.fnUntraced(function* (
  send: (event: DialogEvent) => void,
) {
  const options = (yield* DialogOptions).current()
  const elements = yield* Elements
  const host = yield* HostEffects
  const content = elements.id("content")
  const trigger = elements.id("trigger")
  const dismiss = (reason: "escape" | "outside") =>
    send(DialogEvent.Dismiss({ reason }))
  // Acquired first, so it is released last: focus goes back after the trap is gone.
  yield* host.restoreFocus(trigger)
  if (options.modal !== false) {
    yield* host.trapFocus(content)
    yield* host.lockScroll
  }
  if (options.closeOnEscape !== false)
    yield* host.keys((key) => {
      if (key.key !== "Escape") return false
      dismiss("escape")
      return true
    })
  if (options.closeOnOutsideClick !== false)
    yield* host.outsidePress([content, trigger], () => dismiss("outside"))
  yield* host.shown(content)
  host.focus(content, { first: true })
  if (options.autoCloseMs !== undefined) {
    yield* Effect.sleep(options.autoCloseMs)
    send(DialogEvent.Close)
  }
})

export const machine = Machine.make({
  name: "dialog",
  state: DialogState,
  event: DialogEvent,
  initial: (input: { readonly open: boolean }) =>
    input.open ? DialogState.Open : DialogState.Closed,
})
  .on(DialogState.Closed, DialogEvent.Open, () => DialogState.Open)
  .on(DialogState.Closed, DialogEvent.Toggle, () => DialogState.Open)
  .on(DialogState.Open, DialogEvent.Close, () => DialogState.Closed)
  .on(DialogState.Open, DialogEvent.Toggle, () => DialogState.Closed)
  .on(DialogState.Open, DialogEvent.Dismiss, () => DialogState.Closed)
  .spawn(DialogState.Open, ({ self }) => whileOpen(self.client.send))

/** Turns a running dialog into its API: values, commands and one binding per anatomy part. */
export const connect = (
  dialog: Handle<DialogState, DialogEvent>,
  options: { readonly current: () => DialogInput },
) => {
  const { elements } = dialog
  const isOpen = () => dialog.matches("Open")
  const state = () => (isOpen() ? "open" : "closed")
  return {
    open: isOpen,
    /** Makes the dialog match a controlled `open` prop: send it when the prop changes. */
    setOpen: (open: boolean) =>
      open ? dialog.send.Open() : dialog.send.Close(),
    trigger: (): Binding => ({
      ...parts.trigger,
      id: elements.id("trigger"),
      role: "button",
      popup: "dialog",
      expanded: isOpen(),
      controls: elements.id("content"),
      state: state(),
      onPress: () => dialog.send.Toggle(),
    }),
    backdrop: (): Binding => ({
      ...parts.backdrop,
      hidden: !isOpen(),
      state: state(),
    }),
    content: (): Binding => ({
      ...parts.content,
      id: elements.id("content"),
      role: "dialog",
      modal: options.current().modal !== false,
      labelledBy: elements.id("title"),
      describedBy: elements.id("description"),
      tabStop: false,
      hidden: !isOpen(),
      state: state(),
    }),
    title: (): Binding => ({ ...parts.title, id: elements.id("title") }),
    description: (): Binding => ({
      ...parts.description,
      id: elements.id("description"),
    }),
    closeTrigger: (): Binding => ({
      ...parts.closeTrigger,
      id: elements.id("closeTrigger"),
      role: "button",
      label: "Close",
      onPress: () => dialog.send.Close(),
    }),
  }
}

/**
 * Runs a dialog in a component body: starts its actor with the component
 * (stopped when it is removed) and returns its API with the actor's
 * `handle`. `machine`, `setup` and `connect` are what adapters (React,
 * effect/ui) use with their own `useMachine`.
 */
export const use = Effect.fnUntraced(function* (
  input: DialogInput | (() => DialogInput),
  options?: Omit<
    UseMachineOptions<never, never, DialogEvent["_tag"]>,
    "input" | "provide"
  >,
) {
  const configured = setup(input)
  const handle = yield* useMachine(machine, { ...options, ...configured })
  return { ...connect(handle, configured), handle }
})
