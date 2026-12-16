import { Effect, Exit, Scope } from "effect"
import { render } from "sigil/dom"
import { type ServiceFreeChild } from "sigil/render"

const disposers: Array<() => void> = []

/** Renders into the document with sigil's DOM host; `cleanup` disposes every mount. */
export const mount = (child: ServiceFreeChild): HTMLElement => {
  const container = document.createElement("div")
  document.body.append(container)
  const scope = Scope.makeUnsafe()
  Effect.runSync(render(child, container).pipe(Scope.provide(scope)))
  disposers.push(() => Effect.runFork(Scope.close(scope, Exit.void)))
  return container
}

export const cleanup = (): void => {
  for (const dispose of disposers.splice(0)) dispose()
  document.body.innerHTML = ""
  document.documentElement.style.overflow = ""
}

const focusable =
  "button:not([disabled]),input:not([disabled]),a[href],[tabindex]:not([tabindex='-1'])"

/**
 * What the browser does with a key nobody cancelled, which happy-dom does
 * not do: Tab moves focus along the tab sequence (document order, hidden
 * elements and `tabindex="-1"` left out), Enter and Space press a button.
 */
const browserDefault = (event: KeyboardEvent): void => {
  const active = document.activeElement as HTMLElement | null
  if (event.key === "Tab") {
    const stops = Array.from(
      document.querySelectorAll<HTMLElement>(focusable),
    ).filter(
      (el) =>
        el.closest("[hidden]") === null && el.getAttribute("tabindex") !== "-1",
    )
    const index = active === null ? -1 : stops.indexOf(active)
    const next = event.shiftKey
      ? index <= 0
        ? stops.length - 1
        : index - 1
      : (index + 1) % stops.length
    stops[next]?.focus()
  } else if (
    (event.key === "Enter" || event.key === " ") &&
    active?.tagName === "BUTTON"
  ) {
    active.click()
  }
}

/**
 * Presses a key the way a browser delivers it: a cancelable `keydown` on the
 * focused element that bubbles to the document, then the default action
 * unless a handler cancelled it. Waits for the host's frame-based work.
 */
export const press = (key: string, shift = false): Effect.Effect<void> =>
  Effect.gen(function* () {
    const target = document.activeElement ?? document.body
    const event = new KeyboardEvent("keydown", {
      key,
      shiftKey: shift,
      bubbles: true,
      cancelable: true,
    })
    target.dispatchEvent(event)
    if (!event.defaultPrevented) browserDefault(event)
    yield* Effect.sleep(20)
  })

/** The focused element's id, if it has one. */
export const focusedId = (): string | undefined => {
  const id = document.activeElement?.id
  return id === undefined || id === "" ? undefined : id
}

/** Whether the element `id` is attached and not inside a hidden element. */
export const isShown = (id: string): boolean => {
  const el = document.getElementById(id)
  return el !== null && el.closest("[hidden]") === null
}
