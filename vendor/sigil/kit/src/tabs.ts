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
import { type Binding, HostEffects, type KeyPress } from "sigil/render"

/**
 * Tabs with automatic activation: arrow keys, Home and End move focus and
 * select. The selected value is state data, so there is no "selected but not
 * in the list" combination to guard against. Follows the WAI-ARIA tabs
 * pattern (docs/kit/tabs.md).
 */

export const TabsState = State({ Ready: { value: Schema.String } })
export type TabsState = typeof TabsState.Type

export const TabsEvent = Event({
  Select: { value: Schema.String },
  Move: { by: Schema.Literals(["next", "previous", "first", "last"]) },
})
export type TabsEvent = typeof TabsEvent.Type

export interface TabsInput {
  readonly values: ReadonlyArray<string>
  /** The tab selected first; the first value by default. To control the selection, send `Select`. */
  readonly defaultValue?: string
  readonly loop?: boolean
  /** The tab list's accessible name, when no visible heading names it. */
  readonly label?: string
  /** Which arrow keys move between tabs: Left/Right (`horizontal`, the default) or Up/Down. */
  readonly orientation?: "horizontal" | "vertical"
}

/** The options a tabs actor reads while it runs; `current` reads the latest props. */
export class TabsOptions extends Context.Service<
  TabsOptions,
  { readonly current: () => TabsInput }
>()("@sigil/kit/TabsOptions") {}

/**
 * What every renderer's `useMachine` takes for a tabs actor, and what
 * `connect` reads. To hear of a new selection, the renderer watches
 * `api.value()`.
 */
export const setup = (input: TabsInput | (() => TabsInput)) => {
  const current = typeof input === "function" ? input : () => input
  return {
    current,
    input: { value: current().defaultValue ?? current().values[0] ?? "" },
    provide: Context.make(TabsOptions, { current }),
  }
}

export const parts = anatomy("tabs", ["root", "list", "trigger", "content"])

const select = (state: TabsState, value: string) =>
  TabsOptions.useSync(({ current }) =>
    value === state.value || !current().values.includes(value)
      ? state
      : TabsState.Ready({ value }),
  )

export const machine = Machine.make({
  name: "tabs",
  state: TabsState,
  event: TabsEvent,
  initial: (input: { readonly value: string }) => TabsState.Ready(input),
})
  .on(TabsState.Ready, TabsEvent.Select, ({ state, event }) =>
    select(state, event.value),
  )
  .on(TabsState.Ready, TabsEvent.Move, ({ state, event }) =>
    TabsOptions.use(({ current }) => {
      const { values, loop = true } = current()
      const index = values.indexOf(state.value)
      const last = values.length - 1
      const target =
        event.by === "first"
          ? 0
          : event.by === "last"
            ? last
            : event.by === "next"
              ? index === last
                ? loop
                  ? 0
                  : last
                : index + 1
              : index === 0
                ? loop
                  ? last
                  : 0
                : index - 1
      return select(state, values[target]!)
    }),
  )
  // Keyboard navigation: when focus is on one of these tabs, it follows the selection. Read from state
  // changes, so it works whenever the renderer delivers the key, and never steals focus from elsewhere.
  .background(({ self }) =>
    Effect.gen(function* () {
      const elements = yield* Elements
      const host = yield* HostEffects
      const prefix = elements.id("trigger-")
      return yield* Effect.callback<never>(() => {
        const unsubscribe = self.client.subscribe((state) => {
          if (host.focused()?.startsWith(prefix) !== true) return
          host.focus(elements.id(`trigger-${state.value}`))
        })
        return Effect.sync(unsubscribe)
      })
    }),
  )

type Move = "next" | "previous" | "first" | "last"

const keys = {
  horizontal: { ArrowRight: "next", ArrowLeft: "previous" },
  vertical: { ArrowDown: "next", ArrowUp: "previous" },
} as const satisfies Record<string, Record<string, Move>>

const moveFor = (
  orientation: "horizontal" | "vertical",
  key: KeyPress,
): Move | undefined =>
  key.key === "Home"
    ? "first"
    : key.key === "End"
      ? "last"
      : (keys[orientation] as Record<string, Move>)[key.key]

/** Turns running tabs into their API: the value, `select` and one binding per anatomy part. */
export const connect = (
  tabs: Handle<TabsState, TabsEvent>,
  options: { readonly current: () => TabsInput },
) => {
  const { elements } = tabs
  const value = () => tabs.state().value
  const orientation = () => options.current().orientation ?? "horizontal"
  return {
    value,
    select: (next: string) => tabs.send.Select({ value: next }),
    root: (): Binding => ({ ...parts.root }),
    list: (): Binding => ({
      ...parts.list,
      role: "tablist",
      label: options.current().label,
      orientation: orientation(),
      onKey: (key) => {
        const by = moveFor(orientation(), key)
        if (by === undefined) return false
        tabs.send.Move({ by })
        return true
      },
    }),
    trigger: (item: string) => (): Binding => ({
      ...parts.trigger,
      id: elements.id(`trigger-${item}`),
      role: "tab",
      selected: value() === item,
      controls: elements.id(`content-${item}`),
      tabStop: value() === item,
      state: value() === item ? "active" : "inactive",
      onPress: () => tabs.send.Select({ value: item }),
    }),
    content: (item: string) => (): Binding => ({
      ...parts.content,
      id: elements.id(`content-${item}`),
      role: "tabpanel",
      labelledBy: elements.id(`trigger-${item}`),
      tabStop: true,
      hidden: value() !== item,
    }),
  }
}

/**
 * Runs a tabs in a component body: starts its actor with the component
 * (stopped when it is removed) and returns its API with the actor's
 * `handle`. `machine`, `setup` and `connect` are what adapters (React,
 * effect/ui) use with their own `useMachine`.
 */
export const use = Effect.fnUntraced(function* (
  input: TabsInput | (() => TabsInput),
  options?: Omit<
    UseMachineOptions<never, never, TabsEvent["_tag"]>,
    "input" | "provide"
  >,
) {
  const configured = setup(input)
  const handle = yield* useMachine(machine, { ...options, ...configured })
  return { ...connect(handle, configured), handle }
})
