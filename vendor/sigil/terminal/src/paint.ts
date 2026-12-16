import type { TreeElement, TreeNode } from "sigil/host"
import type { Border, Color } from "./elements.ts"

/**
 * The painter: a pure function from a tree to terminal lines. Every node
 * becomes a block of lines of exactly the width it was given, so composing
 * is padding and concatenation. One cell per code unit (no wide glyphs).
 */

interface Style {
  readonly bold?: boolean
  readonly dim?: boolean
  readonly italic?: boolean
  readonly underline?: boolean
  readonly inverse?: boolean
  readonly color?: Color
  readonly background?: Color
}

interface Segment {
  readonly text: string
  readonly style: Style
}

type Line = ReadonlyArray<Segment>

const styleKeys = [
  "bold",
  "dim",
  "italic",
  "underline",
  "inverse",
  "color",
  "background",
] as const

const colors: Record<Color, number> = {
  black: 30,
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 37,
  gray: 90,
}

const borders: Record<Border, string> = {
  single: "┌┐└┘─│",
  round: "╭╮╰╯─│",
  double: "╔╗╚╝═║",
  bold: "┏┓┗┛━┃",
}

const widthOf = (line: Line): number =>
  line.reduce((n, s) => n + s.text.length, 0)

/** Clips or pads `line` to exactly `width` cells. */
const fit = (line: Line, width: number): Line => {
  const out: Array<Segment> = []
  let left = width
  for (const segment of line) {
    if (left <= 0) break
    const text = segment.text.slice(0, left)
    out.push({ text, style: segment.style })
    left -= text.length
  }
  if (left > 0) out.push({ text: " ".repeat(left), style: {} })
  return out
}

const blank = (width: number): Line => [{ text: " ".repeat(width), style: {} }]

/** Children in order, without markers (regions and `For` rows leave only those behind). */
const visible = (el: TreeElement): Array<TreeNode> =>
  el.children.filter(
    (c) =>
      c.kind === "text" ||
      (c.kind === "element" && c.props.get("hidden") !== true),
  )

const num = (el: TreeElement, key: string, fallback: number): number => {
  const value = el.props.get(key)
  return typeof value === "number" ? value : fallback
}

const styleOf = (el: TreeElement, inherited: Style): Style => {
  const style: Record<string, unknown> = { ...inherited }
  for (const key of styleKeys)
    if (el.props.has(key)) style[key] = el.props.get(key)
  // The focused element (the terminal host marks it) is underlined.
  if (el.props.get("focused") === true) style["underline"] = true
  return style as Style
}

/** The lines of a text element: runs flattened, split on newlines. */
const textLines = (node: TreeNode, style: Style): Array<Array<Segment>> => {
  const lines: Array<Array<Segment>> = [[]]
  const walk = (current: TreeNode, inherited: Style) => {
    if (current.kind === "text") {
      current.text.split("\n").forEach((part, i) => {
        if (i > 0) lines.push([])
        if (part !== "")
          lines[lines.length - 1]!.push({ text: part, style: inherited })
      })
    } else if (current.kind === "element") {
      const own = styleOf(current, inherited)
      current.children.forEach((c) => walk(c, own))
    }
  }
  walk(node, style)
  return lines
}

/** The width a node asks for in a row; `undefined` means it shares the free width. */
const natural = (node: TreeNode): number | undefined => {
  if (node.kind === "text") return node.text.length
  if (node.kind !== "element") return 0
  if (node.tag === "text")
    return Math.max(0, ...textLines(node, {}).map(widthOf))
  if (node.tag === "box") {
    const width = node.props.get("width")
    return typeof width === "number" ? width : undefined
  }
  return undefined
}

const layout = (node: TreeNode, width: number): Array<Line> => {
  if (node.kind === "text" || (node.kind === "element" && node.tag === "text"))
    return textLines(node, {}).map((line) => fit(line, width))
  if (node.kind !== "element" || node.tag === "spacer") return []
  return box(node, width)
}

const box = (el: TreeElement, available: number): Array<Line> => {
  const fixed = el.props.get("width")
  const width = Math.min(
    available,
    typeof fixed === "number" ? fixed : available,
  )
  const border = el.props.get("border") as Border | undefined
  const frame = border === undefined ? undefined : borders[border]
  const padX = num(el, "paddingX", 0)
  const padY = num(el, "paddingY", 0)
  const gap = num(el, "gap", 0)
  const inner = Math.max(0, width - (frame === undefined ? 0 : 2) - 2 * padX)
  const children = visible(el)
  const body: Array<Line> = []
  if (el.props.get("direction") === "row") {
    const asked = children.map(natural)
    const flex = asked.filter((w) => w === undefined).length
    const used =
      asked.reduce<number>((n, w) => n + (w ?? 0), 0) +
      gap * Math.max(0, children.length - 1)
    const free = Math.max(0, inner - used)
    let extra = flex === 0 ? 0 : free % flex
    const widths = asked.map((w) => {
      if (w !== undefined) return w
      const share = Math.floor(free / flex) + (extra > 0 ? 1 : 0)
      extra--
      return share
    })
    const blocks = children.map((c, i) => layout(c, widths[i]!))
    const height = Math.max(0, ...blocks.map((b) => b.length))
    for (let row = 0; row < height; row++) {
      const line: Array<Segment> = []
      blocks.forEach((block, i) => {
        if (i > 0 && gap > 0) line.push(...blank(gap))
        line.push(...(block[row] ?? blank(widths[i]!)))
      })
      body.push(fit(line, inner))
    }
  } else {
    children.forEach((c, i) => {
      if (i > 0) for (let g = 0; g < gap; g++) body.push(blank(inner))
      body.push(...layout(c, inner))
    })
  }
  const padded = [
    ...Array.from({ length: padY }, () => blank(inner)),
    ...body,
    ...Array.from({ length: padY }, () => blank(inner)),
  ].map((line) =>
    [...blank(padX), ...line, ...blank(padX)].filter((s) => s.text !== ""),
  )
  if (frame === undefined) return padded
  const borderColor = el.props.get("borderColor") as Color | undefined
  const style: Style = borderColor === undefined ? {} : { color: borderColor }
  const [tl, tr, bl, br, h, v] = [...frame] as [
    string,
    string,
    string,
    string,
    string,
    string,
  ]
  const title = el.props.get("title")
  const label =
    typeof title === "string"
      ? ` ${title} `.slice(0, Math.max(0, width - 3))
      : ""
  const span = Math.max(0, width - 2)
  return [
    [
      { text: tl + h, style },
      { text: label, style: { ...style, bold: true } },
      { text: h.repeat(Math.max(0, span - 1 - label.length)) + tr, style },
    ],
    ...padded.map((line): Line => [
      { text: v, style },
      ...line,
      { text: v, style },
    ]),
    [{ text: bl + h.repeat(span) + br, style }],
  ].map((line) => fit(line, width))
}

const sgr = (style: Style): string => {
  const codes: Array<number> = []
  if (style.bold === true) codes.push(1)
  if (style.dim === true) codes.push(2)
  if (style.italic === true) codes.push(3)
  if (style.underline === true) codes.push(4)
  if (style.inverse === true) codes.push(7)
  if (style.color !== undefined) codes.push(colors[style.color])
  if (style.background !== undefined) codes.push(colors[style.background] + 10)
  return codes.join(";")
}

/**
 * Paints a tree (a `renderTreeUnsafe` root, or any node) into `width`-cell lines.
 * `ansi: false` leaves styles out, for snapshots and tests.
 */
export const paint = (
  root: TreeNode,
  width: number,
  options: { readonly ansi?: boolean } = {},
): Array<string> => {
  const lines =
    root.kind === "fragment"
      ? root.children.flatMap((c) =>
          c.kind === "element" && c.props.get("hidden") === true
            ? []
            : layout(c, width),
        )
      : layout(root, width)
  return lines.map((line) =>
    line
      .map((s) => {
        const codes = options.ansi === false ? "" : sgr(s.style)
        return codes === "" ? s.text : `\x1b[${codes}m${s.text}\x1b[0m`
      })
      .join(""),
  )
}
