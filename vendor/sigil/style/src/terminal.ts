import type { BoxProps, Color, TextStyle } from "@sigil/terminal"
import { createDesignObjectCss, createObjectBackend } from "yumcss/backends"
import type { PortableStyle, Preset } from "./index.ts"

/**
 * The terminal style backend: portable styles lowered to `@sigil/terminal`
 * props through yumcss's object backend. Tokens resolve against the same
 * preset as the web; lengths become cells and palette colors the terminal's
 * named colors. A declaration the terminal cannot draw throws instead of
 * being dropped.
 */

/** The palette token names of a preset (`$cyan-400`). */
export type PaletteColor<P extends Preset> = Extract<
  keyof NonNullable<P["tokens"]["colors"]>,
  string
>

export interface TerminalStyleOptions<P extends Preset> {
  /** The terminal color each palette color is drawn with; a color left out throws when used. */
  readonly colors: { readonly [K in PaletteColor<P>]?: Color }
  /** Conditions the terminal can decide, by name without `_`: `{ dark: () => true }`. Others throw. */
  readonly conditions?: Readonly<Record<string, () => boolean>>
}

export interface TerminalStyle<P extends Preset> {
  /** `t.box({ ...box(card), title: "CPU" }, …)` */
  readonly box: (...styles: ReadonlyArray<PortableStyle<P>>) => BoxProps
  /** `t.text(text(label), "ok")` */
  readonly text: (...styles: ReadonlyArray<PortableStyle<P>>) => TextStyle
}

const fail = (message: string): never => {
  throw new Error(`@sigil/style/terminal: ${message}`)
}

const px = (value: string) =>
  value.endsWith("px")
    ? Number.parseFloat(value)
    : value === "0"
      ? 0
      : fail(`"${value}" is not a px length`)
/** A terminal cell is about 8px wide and 16px tall, so the two axes round differently. */
const columns = (value: string) => Math.round(px(value) / 8)
const rows = (value: string) => Math.round(px(value) / 16)

export const terminalStyle = <P extends Preset>(
  preset: P,
  options: TerminalStyleOptions<P>,
): TerminalStyle<P> => {
  const palette = (preset.tokens.colors ?? {}) as Readonly<
    Record<string, unknown>
  >
  const named = new Map<string, Color>()
  for (const [token, name] of Object.entries(options.colors)) {
    const value = palette[token]
    if (typeof value !== "string") fail(`${token} is not a palette color`)
    const known = named.get(value as string)
    if (known !== undefined && known !== name)
      fail(`${value} is drawn both ${known} and ${name}`)
    named.set(value as string, name as Color)
  }
  const color = (value: string): Color =>
    named.get(value) ?? fail(`${value} has no terminal color`)

  const convert = (prop: string, value: string): Record<string, unknown> => {
    switch (prop) {
      case "display":
        return {}
      case "flexDirection":
        return { direction: value === "row" ? "row" : "column" }
      case "padding": {
        const [top, right = top, bottom = top, left = right] = value.split(" ")
        if (top !== bottom || right !== left)
          fail(`padding "${value}" differs between opposite sides`)
        return { paddingY: rows(top!), paddingX: columns(right!) }
      }
      case "paddingInline":
        return { paddingX: columns(value) }
      case "paddingBlock":
        return { paddingY: rows(value) }
      case "gap":
        return { gap: columns(value) }
      case "width":
        return { width: columns(value) }
      case "border":
        return { borderColor: color(value.split(" ").at(-1)!) }
      case "borderRadius":
        return { border: px(value) === 0 ? "single" : "round" }
      case "color":
        return { color: color(value) }
      case "backgroundColor":
        return { background: color(value) }
      case "fontWeight":
        return { bold: Number(value) >= 600 }
    }
    return fail(`${prop} has no terminal prop`)
  }

  const resolve = createDesignObjectCss(
    preset,
    createObjectBackend({
      name: "sigil-terminal",
      convert,
      ...(options.conditions === undefined
        ? {}
        : { conditions: options.conditions }),
    }),
  )
  /** Keeps a host's props only: a box draws no text style, a text run no box. */
  const only = (
    host: string,
    props: Record<string, unknown>,
    keys: ReadonlySet<string>,
  ) => {
    for (const key of Object.keys(props))
      if (!keys.has(key)) fail(`a terminal ${host} has no ${key}`)
    return props
  }
  // The casts hold because `convert` writes these props with these types, and `only` keeps the host's.
  return {
    box: (...styles) => {
      const props = only("box", resolve(...styles), boxKeys) as BoxProps
      // A border without corners is drawn with straight ones.
      return props.borderColor !== undefined && props.border === undefined
        ? { ...props, border: "single" }
        : props
    },
    text: (...styles) =>
      only("text", resolve(...styles), textKeys) as TextStyle,
  }
}

const boxKeys: ReadonlySet<string> = new Set([
  "direction",
  "border",
  "borderColor",
  "paddingX",
  "paddingY",
  "gap",
  "width",
])
const textKeys: ReadonlySet<string> = new Set(["color", "background", "bold"])
