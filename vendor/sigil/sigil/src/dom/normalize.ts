import type { Binding, KeyPress } from "../render/platform.ts"
import type { Props } from "../render/view.ts"

const flag = (value: boolean | undefined) =>
  value === undefined ? undefined : value ? "true" : "false"

/** The key press a DOM keyboard event is. */
export const keyPress = (event: KeyboardEvent): KeyPress => ({
  key: event.key,
  shift: event.shiftKey,
  ctrl: event.ctrlKey || event.metaKey,
})

/**
 * The web's props for a binding: WAI-ARIA attributes, `data-component`,
 * `data-part` and `data-state`, `tabindex`, `onClick` for `onPress` and
 * `onKeyDown` for `onKey` (its `true` cancels the browser's default). A part
 * with `onPress` is a `<button>` on the web: it gets `type="button"`, and
 * the `button` role, which the element has already, is left out. Used by the
 * DOM and tree hosts, so server HTML is what the browser builds.
 */
export const normalize = (binding: Binding): Props => {
  const { onPress, onKey } = binding
  const props: Record<string, unknown> = {
    id: binding.id,
    "data-component": binding.component,
    "data-part": binding.part,
    "data-state": binding.state,
    type: onPress === undefined ? undefined : "button",
    role: binding.role === "button" ? undefined : binding.role,
    "aria-label": binding.label,
    "aria-labelledby": binding.labelledBy,
    "aria-describedby": binding.describedBy,
    "aria-controls": binding.controls,
    "aria-expanded": flag(binding.expanded),
    "aria-selected": flag(binding.selected),
    "aria-pressed": flag(binding.pressed),
    "aria-modal": binding.modal === true ? "true" : undefined,
    "aria-haspopup": binding.popup,
    "aria-orientation": binding.orientation,
    hidden: binding.hidden === true ? true : undefined,
    tabindex:
      binding.tabStop === undefined ? undefined : binding.tabStop ? "0" : "-1",
    onClick: onPress === undefined ? undefined : () => onPress(),
    onKeyDown:
      onKey === undefined
        ? undefined
        : (event: KeyboardEvent) => {
            if (onKey(keyPress(event))) event.preventDefault()
          },
  }
  for (const key in props) if (props[key] === undefined) delete props[key]
  return props
}
