import { Effect, type Scope } from "effect"
import type { HostEffectsShape, KeyPress } from "../render/platform.ts"
import { keyPress } from "./normalize.ts"

const focusable =
  "a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex='-1'])"

const byId = (id: string): HTMLElement | null =>
  typeof document === "undefined" ? null : document.getElementById(id)

/** Listens on the document while the Scope is open. */
const listen = <K extends keyof DocumentEventMap>(
  type: K,
  handler: (event: DocumentEventMap[K]) => void,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => document.addEventListener(type, handler)),
    () => Effect.sync(() => document.removeEventListener(type, handler)),
  )

const nextFrame: Effect.Effect<void> = Effect.callback<void>((resume) => {
  const id = requestAnimationFrame(() => resume(Effect.void))
  return Effect.sync(() => cancelAnimationFrame(id))
})

/** Attached, and neither it nor an ancestor is `hidden` or `display: none` (React Native for web hides that way). */
const isShown = (el: HTMLElement | null): el is HTMLElement => {
  if (el === null || !el.isConnected) return false
  for (let x: Element | null = el; x !== null; x = x.parentElement)
    if ((x as HTMLElement).hidden || getComputedStyle(x).display === "none")
      return false
  return true
}

const tabbable = (root: HTMLElement): Array<HTMLElement> =>
  Array.from(root.querySelectorAll<HTMLElement>(focusable)).filter(
    (el) => isShown(el) && el.getAttribute("tabindex") !== "-1",
  )

let locks = 0
let overflow = ""

/**
 * The browser's host effects: `document` listeners, `focus()`, and
 * `overflow: hidden` on the root element for a scroll lock. Used by sigil's
 * `render` and `hydrate`, and by the React and effect/ui adapters.
 */
export const domEffects: HostEffectsShape = {
  focus: (id, options) => {
    const el = byId(id)
    if (el === null) return
    const target = options?.first === true ? (tabbable(el)[0] ?? el) : el
    target.focus()
  },
  focused: () => {
    if (typeof document === "undefined") return undefined
    const id = document.activeElement?.id
    return id === undefined || id === "" ? undefined : id
  },
  // A machine cannot assume when its renderer commits: sigil's DOM host
  // applies a binding synchronously, effect/ui on its next pass, React on its
  // next commit. Waits ten frames at most.
  shown: Effect.fnUntraced(function* (id: string) {
    yield* Effect.yieldNow
    for (let i = 0; i < 10; i++) {
      if (isShown(byId(id))) return
      yield* nextFrame
    }
  }),
  trapFocus: (id) =>
    listen("keydown", (event) => {
      const root = byId(id)
      if (event.key !== "Tab" || root === null) return
      const items = tabbable(root)
      if (items.length === 0) {
        event.preventDefault()
        root.focus()
        return
      }
      const first = items[0]!
      const last = items[items.length - 1]!
      const active = document.activeElement
      const inside = active !== null && root.contains(active)
      if (event.shiftKey && (!inside || active === first || active === root)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault()
        first.focus()
      }
    }),
  restoreFocus: (fallback) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const active = document.activeElement
        return active instanceof HTMLElement && active !== document.body
          ? active
          : null
      }),
      (previous) =>
        Effect.sync(() => {
          const target =
            previous?.isConnected === true ? previous : byId(fallback)
          target?.focus()
        }),
    ),
  keys: (handler: (key: KeyPress) => boolean) =>
    listen("keydown", (event) => {
      if (handler(keyPress(event))) event.preventDefault()
    }),
  outsidePress: (ids, handler) =>
    listen("pointerdown", (event) => {
      const target = event.target as Node | null
      if (ids.some((id) => byId(id)?.contains(target) === true)) return
      handler()
    }),
  lockScroll: Effect.acquireRelease(
    Effect.sync(() => {
      const root = document.documentElement
      if (locks++ === 0) {
        overflow = root.style.overflow
        root.style.overflow = "hidden"
      }
    }),
    () =>
      Effect.sync(() => {
        if (--locks === 0) document.documentElement.style.overflow = overflow
      }),
  ),
}
