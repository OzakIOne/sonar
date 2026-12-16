import { createCss, define, presetConditions } from "@sigil/style"

/** A small design system, the single source for every host in `style.test.ts`. */
const tokens = define.tokens({
  colors: {
    "$ink-950": "#0f1115",
    $white: "#ffffff",
    "$cyan-400": "#22d3ee",
    "$green-400": "#4ade80",
  },
  spacing: { sm: "8px", lg: "16px" },
  radii: { none: "0px", md: "6px" },
  fontWeights: { regular: "400", strong: "600" },
})

export const preset = define.preset(
  define.theme({ config: {}, tokens }),
  {
    strict: true,
    conditions: { ...presetConditions, _dark: "[data-theme=dark] &" },
    properties: { display: true, margin: true },
  },
  { globals: { body: { margin: 0 } } },
)

export const css = createCss(preset)
