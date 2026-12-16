import { Context, Effect, type Scope } from "effect"

/**
 * What a component says about its parts without naming a platform. `connect`
 * returns bindings; each host's `normalize` turns one into the props its
 * nodes take (`aria-*` and `onClick` on the web, `accessibilityRole` and
 * `onPress` in React Native, `onKey` handlers in a terminal). Platform work a
 * machine needs (focus, keys, outside presses, scroll) is the host's
 * `HostEffects`, so the same machine runs on every host.
 */

/** A key press, named like `KeyboardEvent.key` (`"Escape"`, `"ArrowRight"`, `" "`). */
export interface KeyPress {
  readonly key: string
  readonly shift: boolean
  readonly ctrl: boolean
}

/** The roles kit parts use (WAI-ARIA names). */
export type Role =
  | "button"
  | "dialog"
  | "alertdialog"
  | "tab"
  | "tablist"
  | "tabpanel"
  | "group"
  | "region"

/** A part's renderer-neutral props. Every field is optional (`undefined` is absent); ids point at other parts. */
export interface Binding {
  /** A stable id (`elements.id(part)`), the target of other parts' references. */
  readonly id?: string | undefined
  /** The component this part belongs to (`data-component` on the web). */
  readonly component?: string | undefined
  /** The part's name (`data-part` on the web). */
  readonly part?: string | undefined
  readonly role?: Role | undefined
  /** Its accessible name, when it has no visible one. */
  readonly label?: string | undefined
  /** The id of the part that names it. */
  readonly labelledBy?: string | undefined
  /** The id of the part that describes it. */
  readonly describedBy?: string | undefined
  /** The id of the part it shows, hides or selects. */
  readonly controls?: string | undefined
  readonly expanded?: boolean | undefined
  readonly selected?: boolean | undefined
  readonly pressed?: boolean | undefined
  /** A dialog that keeps the rest of the app out of reach while open. */
  readonly modal?: boolean | undefined
  /** What pressing it opens. */
  readonly popup?: "dialog" | undefined
  readonly orientation?: "horizontal" | "vertical" | undefined
  readonly hidden?: boolean | undefined
  /**
   * `true`: a stop of the Tab sequence. `false`: focusable only by the
   * component (arrow keys, focus moved in on open). A part with `onPress`
   * is a stop unless this says `false`.
   */
  readonly tabStop?: boolean | undefined
  /** A short state name for styling (`data-state` on the web). */
  readonly state?: string | undefined
  /** Activation: a click, a tap, Enter or Space. */
  readonly onPress?: (() => void) | undefined
  /**
   * A key pressed while focus is on this part or inside it, before the
   * host's own handling. Returns `true` when it used the key, which stops
   * the host's default (scrolling, moving focus).
   */
  readonly onKey?: ((key: KeyPress) => boolean) | undefined
}

/**
 * The platform work machines need, implemented by each host and read by
 * machine work as a service. Elements are named by id (`elements.id(part)`).
 * Each `Scope`d effect lasts until its Scope closes, so work owned by a state
 * stops when the state is left.
 */
export interface HostEffectsShape {
  /** Gives focus to the element `id`; with `first`, to the first focusable element inside it (itself when none). */
  readonly focus: (id: string, options?: { readonly first?: boolean }) => void
  /** The id of the element that has focus. */
  readonly focused: () => string | undefined
  /** Waits until the element `id` is attached and shown: renderers commit at different times. */
  readonly shown: (id: string) => Effect.Effect<void>
  /** Tab and Shift+Tab cycle inside the element `id`. */
  readonly trapFocus: (id: string) => Effect.Effect<void, never, Scope.Scope>
  /** Remembers what has focus; when the Scope closes, focus goes back to it, or to `fallback` when nothing had it. */
  readonly restoreFocus: (
    fallback: string,
  ) => Effect.Effect<void, never, Scope.Scope>
  /**
   * `handler` sees every key press, after the focused part's `onKey`. It
   * returns whether it handled the key: the host then cancels the key's
   * default (the browser's `preventDefault()`, so an arrow key does not
   * scroll the page; a terminal's Tab or Enter).
   */
  readonly keys: (
    handler: (key: KeyPress) => boolean,
  ) => Effect.Effect<void, never, Scope.Scope>
  /** `handler` runs when a pointer goes down outside every element of `ids`. */
  readonly outsidePress: (
    ids: ReadonlyArray<string>,
    handler: () => void,
  ) => Effect.Effect<void, never, Scope.Scope>
  /** What is behind does not scroll. */
  readonly lockScroll: Effect.Effect<void, never, Scope.Scope>
}

/** The host's platform work, as machines read it. Every mount provides its host's. */
export class HostEffects extends Context.Service<
  HostEffects,
  HostEffectsShape
>()("sigil/render/HostEffects") {}

/** The host effects of a host nobody interacts with (server rendering, a test without a renderer): they do nothing. */
export const inertEffects: HostEffectsShape = {
  focus: () => {},
  focused: () => undefined,
  shown: () => Effect.void,
  trapFocus: () => Effect.void,
  restoreFocus: () => Effect.void,
  keys: () => Effect.void,
  outsidePress: () => Effect.void,
  lockScroll: Effect.void,
}
