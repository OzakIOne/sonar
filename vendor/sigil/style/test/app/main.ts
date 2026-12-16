import { h, renderUnsafe } from "sigil/dom"
import { css } from "./design.ts"

/** The web lane: `styles.ts`'s card and label as atomic classes, rendered by sigil's DOM host. */
const card = {
  $frame: { border: "$cyan-400", corners: "md", pad: "sm" },
  $layout: { flow: "stackX", gap: "sm" },
} as const
const label = {
  $text: { color: "$ink-950", weight: "strong" },
  _dark: { $text: { color: "$white" } },
} as const

renderUnsafe(
  h.div(
    { class: css.class(card), id: "card" },
    h.span({ class: css.class(label), id: "label" }, "ok"),
  ),
  document.body,
)
