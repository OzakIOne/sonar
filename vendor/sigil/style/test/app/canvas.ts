import { canvasStyle, drawCanvas } from "@sigil/style/canvas"
import { preset } from "./design.ts"
import { card, label } from "./styles.ts"

/** The canvas lane: `styles.ts`'s card and label drawn on a 2D canvas, light (`#light`) and dark (`#dark`). */
for (const dark of [false, true]) {
  const element = document.createElement("canvas")
  element.id = dark ? "dark" : "light"
  element.width = 80
  element.height = 60
  document.body.append(element)
  const canvas = canvasStyle(preset, { conditions: { dark: () => dark } })
  const rect = drawCanvas(
    element.getContext("2d")!,
    canvas.box(card, canvas.text(label, "ok")),
  )
  element.dataset["width"] = String(rect.width)
  element.dataset["height"] = String(rect.height)
}
