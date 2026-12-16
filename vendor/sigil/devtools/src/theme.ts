import { preset } from "@sigil/design"
import { createCss, type WebStyle } from "@sigil/style"
import { createStylesheet } from "yumcss/css/create-stylesheet"

/**
 * The panel's styles: the examples' design system (`@sigil/design`), drawn
 * in the panel's shadow root. The app's stylesheet does not reach a shadow
 * root, so the panel carries its own: `stylesheet` is the CSS of these
 * styles and of the preset's tokens, scoped to the shadow host.
 */

type Style = WebStyle<typeof preset>

const mono = { fontFamily: "mono", fontSize: "caption" } as const

const button = {
  backgroundColor: "control",
  color: "text",
  borderWidth: "hairline",
  borderStyle: "solid",
  borderColor: "line",
  borderRadius: "sm",
  paddingBlock: "xs",
  paddingInline: "sm",
  fontSize: "small",
  cursor: "pointer",
  _hover: { borderColor: "edge" },
  "&[aria-pressed=true]": { backgroundColor: "accent", color: "panel" },
  "&:disabled": { color: "muted", $raw: { cursor: "default" } },
} as const

const styles = {
  root: {
    display: "flex",
    flexDirection: "column",
    alignItems: "end",
    fontFamily: "body",
    color: "text",
    fontSize: "small",
    $raw: {
      position: "fixed",
      right: "12px",
      bottom: "12px",
      zIndex: "2147483647",
    },
  },
  toggle: { ...button, boxShadow: "raised", fontWeight: "strong" },
  panel: {
    display: "flex",
    flexDirection: "column",
    gap: "sm",
    backgroundColor: "panel",
    borderWidth: "hairline",
    borderStyle: "solid",
    borderColor: "line",
    borderRadius: "lg",
    boxShadow: "overlay",
    padding: "md",
    marginBlock: "sm",
    $raw: {
      width: "min(720px, calc(100vw - 24px))",
      height: "min(480px, 70vh)",
    },
  },
  tabs: {
    display: "flex",
    gap: "xs",
    borderBottomWidth: "hairline",
    borderBottomStyle: "solid",
    borderBottomColor: "line",
    paddingBlock: "xs",
  },
  tab: {
    ...button,
    backgroundColor: "panel",
    borderColor: "panel",
    "&[data-state=active]": { borderColor: "accent", color: "accent" },
  },
  content: { flex: "fill", $raw: { overflow: "auto", minHeight: "0" } },
  row: { display: "flex", gap: "sm", alignItems: "center" },
  list: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: "xs",
  },
  item: {
    borderBottomWidth: "hairline",
    borderBottomStyle: "solid",
    borderBottomColor: "line",
    paddingBlock: "xs",
  },
  group: {
    borderWidth: "hairline",
    borderStyle: "solid",
    borderColor: "line",
    borderRadius: "md",
    padding: "sm",
    marginBlock: "xs",
  },
  heading: {
    fontSize: "small",
    fontWeight: "strong",
    margin: 0,
    paddingTop: "md",
  },
  muted: { color: "muted" },
  mono,
  code: {
    ...mono,
    margin: 0,
    $raw: { whiteSpace: "pre-wrap", wordBreak: "break-all" },
  },
  error: { color: "down" },
  warn: { color: "brand", fontWeight: "strong" },
  table: { width: "full", borderCollapse: "collapse", textAlign: "left" },
  button,
  current: { ...button, backgroundColor: "accent", color: "panel" },
} satisfies Record<string, Style>

const css = createCss(preset)

/** The class of each style. */
export const classes = Object.fromEntries(
  Object.entries(styles).map(([name, style]) => [name, css.class(style)]),
) as { readonly [K in keyof typeof styles]: string }

const raw = (css as unknown as { readonly raw: (style: Style) => unknown }).raw

/**
 * The CSS of the panel's classes and the preset's tokens, for its shadow
 * root. Each style is compiled on its own (`generate` takes what the design
 * css's `raw` makes of it): compiled together, styles sharing a declaration
 * under different conditions lose rules.
 */
export const stylesheet = (): string =>
  [
    ...new Set(
      Object.values(styles).flatMap((style) =>
        createStylesheet(preset as never)
          .generate([raw(style)] as never)
          .split("\n"),
      ),
    ),
  ]
    .join("\n")
    // The tokens and globals are the document's; in a shadow root, the host's.
    .replaceAll(":root", ":host")
    .replaceAll("[data-theme=dark] {", ":host([data-theme=dark]) {")
    .replace(/(^|\n)body\{/, "$1:host{")
