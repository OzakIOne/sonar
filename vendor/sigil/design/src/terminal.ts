import { terminalStyle } from "@sigil/style/terminal"
import { preset } from "./index.ts"

/**
 * The examples' design system in a terminal: the palette colors it draws,
 * each with one of the terminal's named colors.
 */
export const { box, text } = terminalStyle(preset, {
  colors: {
    $white: "white",
    "$gray-400": "gray",
    "$gray-500": "gray",
    "$ink-950": "black",
    "$blue-500": "blue",
    "$red-400": "red",
    "$green-400": "green",
    "$amber-400": "yellow",
    "$cyan-400": "cyan",
  },
})
