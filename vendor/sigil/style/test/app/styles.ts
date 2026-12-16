/**
 * A card and its label in the design vocabulary, typed against `./design.ts`:
 * the terminal and native tests draw these objects. `main.ts` writes the same
 * literals, because the build compiles a `css.class` call only when its style
 * is a constant of the calling module that nothing else reads.
 */
export const card = {
  $frame: { border: "$cyan-400", corners: "md", pad: "sm" },
  $layout: { flow: "stackX", gap: "sm" },
} as const

export const label = {
  $text: { color: "$ink-950", weight: "strong" },
  _dark: { $text: { color: "$white" } },
} as const
