import {
  createCss,
  define,
  presetConditions,
  type YumCSSProperties,
} from "@sigil/style"

/**
 * The examples' design system, a `@sigil/style` preset: a few raw palette colors (`$…`),
 * semantic colors named by intent that switch with the `_dark` condition, and
 * small spacing, radius, type and shadow scales. Components style with `css`;
 * a property or value outside this file does not type-check.
 */

const tokens = define.tokens({
  colors: {
    $white: "#ffffff",
    "$gray-50": "#fafafa",
    "$gray-100": "#f3f3f4",
    "$gray-200": "#e4e4e7",
    "$gray-400": "#a1a1aa",
    "$gray-500": "#71717a",
    "$gray-900": "#1d1d1f",
    "$ink-950": "#0f1115",
    "$ink-900": "#181b22",
    "$ink-800": "#262a33",
    "$ink-700": "#3a3f4b",
    "$ink-100": "#e6e6e6",
    "$blue-500": "#3b82f6",
    "$blue-900": "#1e3a8a",
    "$red-200": "#e7b0b3",
    "$red-400": "#f87171",
    "$red-600": "#b83f45",
    "$red-900": "#7f1d1d",
    "$green-400": "#4ade80",
    "$green-600": "#16a34a",
    "$green-900": "#14532d",
    "$amber-400": "#facc15",
    "$amber-900": "#713f12",
    "$cyan-400": "#22d3ee",
    $scrim: "rgb(0 0 0 / 0.3)",
  },
  spacing: {
    xs: "4px",
    sm: "8px",
    md: "12px",
    lg: "16px",
    xl: "24px",
    "2xl": "40px",
  },
  sizes: {
    full: "100%",
    bar: "2px",
    sidebar: "200px",
    dialog: "24rem",
    narrow: "520px",
    prose: "44rem",
    page: "960px",
  },
  /** Offsets for positioned elements (`top`, `left`). */
  positions: { edge: "16px", third: "30%", half: "50%" },
  borderWidths: { none: "0", hairline: "1px", thick: "2px" },
  radii: {
    none: "0px",
    sm: "4px",
    md: "6px",
    lg: "10px",
    xl: "12px",
    full: "9999px",
  },
  fonts: {
    body: "system-ui, sans-serif",
    mono: "ui-monospace, SFMono-Regular, monospace",
  },
  fontSizes: {
    caption: "0.75rem",
    small: "0.8125rem",
    body: "1rem",
    lead: "1.125rem",
    title: "1.5rem",
    display: "2.5rem",
  },
  fontWeights: { thin: "200", light: "300", regular: "400", strong: "600" },
  shadows: {
    raised: "0 2px 12px rgb(0 0 0 / 0.1)",
    overlay: "0 10px 40px rgb(0 0 0 / 0.25)",
  },
})

/** Colors by role; `[data-theme=dark]` on an ancestor (the dashboard's `<html>`) switches them. */
const themed = tokens.defineSemanticTokens(
  { base: "", _dark: "[data-theme=dark] &" },
  {
    semantic: {
      surface: { base: "colors.$gray-50", _dark: "colors.$ink-950" },
      panel: { base: "colors.$white", _dark: "colors.$ink-900" },
      control: { base: "colors.$gray-100", _dark: "colors.$ink-800" },
      line: { base: "colors.$gray-200", _dark: "colors.$ink-800" },
      edge: { base: "colors.$gray-400", _dark: "colors.$ink-700" },
      text: { base: "colors.$gray-900", _dark: "colors.$ink-100" },
      muted: { base: "colors.$gray-500", _dark: "colors.$gray-400" },
      accent: { base: "colors.$blue-500", _dark: "colors.$blue-500" },
      brand: { base: "colors.$red-600", _dark: "colors.$red-400" },
      up: { base: "colors.$green-600", _dark: "colors.$green-400" },
      down: { base: "colors.$red-600", _dark: "colors.$red-400" },
      scrim: { base: "colors.$scrim", _dark: "colors.$scrim" },
      ok: { base: "colors.$green-900", _dark: "colors.$green-900" },
      warn: { base: "colors.$amber-900", _dark: "colors.$amber-900" },
      error: { base: "colors.$red-900", _dark: "colors.$red-900" },
      info: { base: "colors.$blue-900", _dark: "colors.$blue-900" },
    },
  },
)

/**
 * Which CSS properties the preset takes, and their values: an interface, so the
 * built declarations name it instead of spelling out yumcss's internal types.
 */
export interface Properties extends YumCSSProperties {}

const config: Properties = {}
const color = { $tokens: "semantic", $strict: false } as const
const space = { $tokens: "spacing" } as const
/** Also takes the property's keywords: `auto` for margins and offsets. */
const offset = { $tokens: "spacing", $strict: false } as const
const position = { $tokens: "positions", $strict: false } as const
const size = { $tokens: "sizes", $strict: false } as const
const stroke = { $tokens: "borderWidths" } as const

export const preset = define.preset(
  define.theme({ config, tokens: themed }),
  {
    strict: true,
    conditions: {
      ...presetConditions,
      _dark: "[data-theme=dark] &",
      md: "@media (min-width: 720px)",
    },
    properties: {
      display: true,
      position: true,
      boxSizing: true,
      flexDirection: true,
      alignItems: true,
      justifyContent: true,
      textAlign: true,
      textDecoration: true,
      borderCollapse: true,
      borderStyle: true,
      borderBottomStyle: true,
      inset: offset,
      top: position,
      left: position,
      margin: offset,
      marginInline: offset,
      marginBlock: offset,
      marginTop: offset,
      marginLeft: offset,
      gap: space,
      padding: space,
      paddingInline: space,
      paddingBlock: space,
      paddingTop: space,
      width: size,
      maxWidth: size,
      height: size,
      borderWidth: stroke,
      borderBottomWidth: stroke,
      color,
      backgroundColor: color,
      background: color,
      borderColor: color,
      borderBottomColor: color,
      borderRadius: { $tokens: "radii" },
      boxShadow: { $tokens: "shadows" },
      fontFamily: { $tokens: "fonts" },
      fontSize: { $tokens: "fontSizes" },
      fontWeight: { $tokens: "fontWeights" },
      flex: { fill: "1" },
      cursor: { pointer: "pointer" },
      listStyle: { none: "none" },
      fontVariantNumeric: { tabular: "tabular-nums" },
      gridTemplateColumns: { sidebar: "200px 1fr", wideNarrow: "3fr 2fr" },
      translate: { center: "-50% -50%", centerX: "-50% 0" },
      transformOrigin: { left: "left" },
      transform: { collapsed: "scaleX(0)", loading: "scaleX(0.8)" },
      transition: {
        quick: "transform 300ms ease-out",
        slow: "transform 2s ease-out",
      },
    },
  },
  {
    globals: {
      body: {
        margin: 0,
        fontFamily: "body",
        color: "text",
        backgroundColor: "surface",
      },
    },
  },
)

/** The css instance every web example imports and passes to `sigil({ style: css })`. */
export const css = createCss(preset)
