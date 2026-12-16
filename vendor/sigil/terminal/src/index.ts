export {
  type Border,
  type BoxChild,
  type BoxProps,
  type Color,
  t,
  type TerminalTag,
  type TextChild,
  type TextStyle,
} from "./elements.ts"
export { paint } from "./paint.ts"
export { normalize, terminalHost, type TerminalHost } from "./host.ts"
export type { KeyPress } from "sigil/render"
export {
  parseKeys,
  readKeys,
  renderTerminal,
  type Terminal,
  type TerminalInput,
  type TerminalOutput,
} from "./render.ts"
