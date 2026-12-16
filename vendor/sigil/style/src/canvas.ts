import {
  CANVAS_ADAPTER_CAPABILITIES_SCHEMA,
  CANVAS_PAINT_FORMAT,
  createDesignCss,
  defineCanvasAdapter,
  type CanvasAdapter,
  type CanvasPaintFeature,
  type CanvasPaintStyle,
  type CanvasRadii,
} from "yumcss/canvas"
import type { PortableStyle, Preset } from "./index.ts"

/**
 * The canvas style backend: portable styles lowered to yumcss's canvas paint
 * format (`yumcss/canvas`, resolved against the same preset as the web), and
 * a small painter that draws a tree of boxes and text runs with those styles
 * on a 2D canvas context. The painter reads the format through a yumcss
 * canvas adapter (`canvas2d`): a feature it does not draw (a gradient, a
 * shadow, `_hover`) throws instead of being dropped.
 *
 * This styles canvas drawing; it is not a view host. sigil has no canvas
 * host: no signals, events or components on a canvas, the app calls
 * `drawCanvas` again to redraw.
 */

export type { CanvasPaintStyle } from "yumcss/canvas"

export interface CanvasStyleOptions<C extends string = never> {
  /** Conditions the app decides when it draws, by name without `_`: `{ dark: () => scheme === "dark" }`. A style may only use these. */
  readonly conditions?: Readonly<Record<C, () => boolean>>
}

type Frame<P extends Preset> = NonNullable<PortableStyle<P>["$frame"]>
type Layout<P extends Preset> = NonNullable<PortableStyle<P>["$layout"]>
type Text<P extends Preset> = NonNullable<PortableStyle<P>["$text"]>

/** What the painter draws of a box: size, corners, a one-color fill, border, padding. */
type CanvasFrame<P extends Preset> = Pick<
  Frame<P>,
  "w" | "h" | "corners" | "border" | "pad" | "padX" | "padY"
> & { readonly fill?: Exclude<Frame<P>["fill"], ReadonlyArray<unknown>> }

/** How a box lays out its children: a row or a column, and its gaps. */
type CanvasLayout<P extends Preset> = Pick<
  Layout<P>,
  "gap" | "gapX" | "gapY"
> & {
  readonly flow?: "stackX" | "stackY"
}

/**
 * A box's style on the canvas: a portable style narrowed to what the painter
 * draws, so a gradient, an opacity, a shadow, a text style or a condition the
 * canvas does not decide (`_hover`) is a type error, not a throw at draw time.
 */
export type CanvasBoxStyle<P extends Preset, C extends string = never> = {
  readonly $frame?: CanvasFrame<P>
  readonly $layout?: CanvasLayout<P>
} & { readonly [K in C as `_${K}`]?: CanvasBoxStyle<P, C> }

/** A text run's style on the canvas: its box and its type (color, font, weight, size, line height). */
export type CanvasTextStyle<P extends Preset, C extends string = never> = {
  readonly $frame?: CanvasFrame<P>
  readonly $text?: Pick<
    Text<P>,
    "color" | "font" | "weight" | "size" | "spacing"
  >
} & { readonly [K in C as `_${K}`]?: CanvasTextStyle<P, C> }

/** A box or a text run, with its style in the canvas paint format, checked by `canvas2d`. */
export interface CanvasNode {
  readonly style: CanvasPaintStyle
  /** A text run's string, or a box's children. */
  readonly content: string | ReadonlyArray<CanvasNode>
}

export interface CanvasStyle<P extends Preset, C extends string = never> {
  /** The styles in the canvas paint format, merged left to right. */
  readonly paint: (
    ...styles: ReadonlyArray<CanvasBoxStyle<P, C> | CanvasTextStyle<P, C>>
  ) => CanvasPaintStyle
  /** A box laying out its children: `box(card, text(label, "ok"))`. */
  readonly box: (
    style: CanvasBoxStyle<P, C>,
    ...children: ReadonlyArray<CanvasNode>
  ) => CanvasNode
  /** A text run: one line of text in its own box (padding, border, background). */
  readonly text: (style: CanvasTextStyle<P, C>, content: string) => CanvasNode
}

/** The part of `CanvasRenderingContext2D` the painter uses. */
export type Canvas2D = Pick<
  CanvasRenderingContext2D,
  | "beginPath"
  | "roundRect"
  | "fill"
  | "fillText"
  | "measureText"
  | "fillStyle"
  | "font"
  | "textBaseline"
>

/** Where a node was drawn, in canvas pixels. */
export interface CanvasRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

const fail = (message: string): never => {
  throw new Error(`@sigil/style/canvas: ${message}`)
}

const level = (
  drawn: ReadonlyArray<CanvasPaintFeature>,
  partial: ReadonlyArray<CanvasPaintFeature>,
  feature: CanvasPaintFeature,
) =>
  drawn.includes(feature)
    ? "exact"
    : partial.includes(feature)
      ? "partial"
      : "unsupported"
const exact: ReadonlyArray<CanvasPaintFeature> = [
  "background",
  "border",
  "radius",
]
const partial: ReadonlyArray<CanvasPaintFeature> = ["text", "layout"]
const features: ReadonlyArray<CanvasPaintFeature> = [
  "background",
  "linear-gradient",
  "radial-gradient",
  "conic-gradient",
  "border",
  "border-pattern",
  "radius",
  "shadow",
  "shadow-list",
  "shadow-spread",
  "inset-shadow",
  "outline",
  "opacity",
  "visibility",
  "z-index",
  "text",
  "letter-spacing",
  "text-transform",
  "text-decoration",
  "text-decoration-color",
  "text-shadow",
  "text-shadow-list",
  "text-wrap",
  "text-overflow",
  "path",
  "object-fit",
  "layout",
  "states",
]

/** The layout keys the painter places with: a flex row or column, its gaps and padding, a pixel size. */
const layoutKeys: ReadonlySet<string> = new Set([
  "display",
  "flexDirection",
  "rowGap",
  "columnGap",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "width",
  "height",
])

/**
 * sigil's canvas painter as a yumcss canvas adapter: `toNative` refuses the
 * features marked unsupported (yumcss's check), then the parts of `text` and
 * `layout` the painter does not draw, and returns the style it draws.
 */
export const canvas2d: CanvasAdapter<CanvasPaintStyle> = defineCanvasAdapter({
  id: "sigil-2d",
  capabilities: {
    schema: CANVAS_ADAPTER_CAPABILITIES_SCHEMA,
    format: CANVAS_PAINT_FORMAT,
    features: Object.fromEntries(
      features.map((feature) => [feature, level(exact, partial, feature)]),
    ) as Record<CanvasPaintFeature, "exact" | "partial" | "unsupported">,
  },
  toNative: (style) => {
    if (style.textAlign !== undefined)
      fail("textAlign is not drawn: a text run is as wide as its text")
    const layout = style.layout ?? {}
    for (const key of Object.keys(layout))
      if (!layoutKeys.has(key)) fail(`layout.${key} is not drawn`)
    if (
      layout.flexDirection !== undefined &&
      layout.flexDirection !== "row" &&
      layout.flexDirection !== "column"
    )
      fail(`layout.flexDirection "${layout.flexDirection}" is not drawn`)
    for (const key of ["width", "height"] as const) {
      const size = layout[key]
      if (size !== undefined && size !== "auto" && typeof size !== "number")
        fail(`layout.${key} "${size}" is not a pixel size`)
    }
    return style
  },
})

const textKeys = [
  "color",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontFamily",
  "lineHeight",
] as const

/** `canvasStyle(preset)` resolves portable styles for the canvas painter. */
export const canvasStyle = <P extends Preset, const C extends string = never>(
  preset: P,
  options: CanvasStyleOptions<C> = {},
): CanvasStyle<P, C> => {
  const css = createDesignCss(
    preset,
    options.conditions === undefined
      ? {}
      : {
          conditions: options.conditions as Readonly<
            Record<string, () => boolean>
          >,
        },
  )
  // The canvas styles are portable styles; the painter's checks stay for styles cast past the types.
  const paint = (
    ...styles: ReadonlyArray<CanvasBoxStyle<P, C> | CanvasTextStyle<P, C>>
  ) => canvas2d.toNative(css(...(styles as ReadonlyArray<PortableStyle<P>>)))
  return {
    paint,
    box: (style, ...children) => {
      const painted = paint(style)
      // Canvas text does not inherit: a box's text style would color nothing.
      for (const key of textKeys)
        if (painted[key] !== undefined)
          fail(`a box draws no text: ${key} goes on its text run`)
      return { style: painted, content: children }
    },
    text: (style, content) => {
      const painted = paint(style)
      for (const key of ["flexDirection", "rowGap", "columnGap"] as const)
        if (painted.layout?.[key] !== undefined)
          fail(`a text run lays out no children: it has no ${key}`)
      return { style: painted, content }
    },
  }
}

/** CSS's defaults where the format leaves a text value out; `normal` line height is 1.2 × the font size. */
const fontOf = (style: CanvasPaintStyle) => {
  const size = style.fontSize ?? 16
  const lineHeight =
    style.lineHeight === undefined || style.lineHeight === "normal"
      ? size * 1.2
      : "px" in style.lineHeight
        ? style.lineHeight.px
        : style.lineHeight.multiple * size
  return {
    font: `${style.fontStyle ?? "normal"} ${style.fontWeight ?? 400} ${size}px ${style.fontFamily ?? "sans-serif"}`,
    lineHeight,
  }
}

interface Measured {
  readonly node: CanvasNode
  readonly width: number
  readonly height: number
  readonly children: ReadonlyArray<Measured>
}

/** Sizes as CSS's content box: `width` / `height` are the content, padding and border are added. */
const measure = (context: Canvas2D, node: CanvasNode): Measured => {
  const { style, content } = node
  const layout = style.layout ?? {}
  const border = 2 * (style.borderWidth ?? 0)
  const padX = (layout.paddingLeft ?? 0) + (layout.paddingRight ?? 0)
  const padY = (layout.paddingTop ?? 0) + (layout.paddingBottom ?? 0)
  let width: number
  let height: number
  let children: ReadonlyArray<Measured> = []
  if (typeof content === "string") {
    const font = fontOf(style)
    context.font = font.font
    width = context.measureText(content).width
    height = font.lineHeight
  } else {
    children = content.map((child) => measure(context, child))
    const row = layout.flexDirection === "row"
    const gap = (row ? layout.columnGap : layout.rowGap) ?? 0
    const along = (m: Measured) => (row ? m.width : m.height)
    const across = (m: Measured) => (row ? m.height : m.width)
    const main =
      children.reduce((sum, m) => sum + along(m), 0) +
      gap * Math.max(0, children.length - 1)
    const cross = Math.max(0, ...children.map(across))
    width = row ? main : cross
    height = row ? cross : main
  }
  return {
    node,
    width:
      (typeof layout.width === "number" ? layout.width : width) + padX + border,
    height:
      (typeof layout.height === "number" ? layout.height : height) +
      padY +
      border,
    children,
  }
}

const inset = (radii: CanvasRadii, by: number): CanvasRadii =>
  radii.map((r) => Math.max(0, r - by)) as unknown as CanvasRadii

const paintBox = (
  context: Canvas2D,
  { node, children }: Measured,
  { x, y, width, height }: CanvasRect,
) => {
  const { style, content } = node
  const radii = style.radius ?? [0, 0, 0, 0]
  const bw = style.borderWidth ?? 0
  // CSS paints the background under the border, clipped to the border box.
  // `canvas2d` refuses gradients, so a background is a color.
  if (typeof style.background === "string") {
    context.beginPath()
    context.roundRect(x, y, width, height, [...radii])
    context.fillStyle = style.background
    context.fill()
  }
  // The border is the ring between the border box and the padding box, whose corners are the radii less the width.
  if (bw > 0 && style.borderColor !== undefined) {
    context.beginPath()
    context.roundRect(x, y, width, height, [...radii])
    context.roundRect(x + bw, y + bw, width - 2 * bw, height - 2 * bw, [
      ...inset(radii, bw),
    ])
    context.fillStyle = style.borderColor
    context.fill("evenodd")
  }
  const layout = style.layout ?? {}
  const left = x + bw + (layout.paddingLeft ?? 0)
  const top = y + bw + (layout.paddingTop ?? 0)
  if (typeof content === "string") {
    const font = fontOf(style)
    context.font = font.font
    context.fillStyle = style.color ?? "#000000"
    // Centered in its line box, as CSS splits the leading above and below.
    context.textBaseline = "middle"
    context.fillText(content, left, top + font.lineHeight / 2)
    return
  }
  const row = layout.flexDirection === "row"
  const gap = (row ? layout.columnGap : layout.rowGap) ?? 0
  // CSS's `align-items: stretch`: a child without its own size fills the content box across.
  const across = row
    ? height - 2 * bw - (layout.paddingTop ?? 0) - (layout.paddingBottom ?? 0)
    : width - 2 * bw - (layout.paddingLeft ?? 0) - (layout.paddingRight ?? 0)
  let offset = 0
  for (const child of children) {
    const sized = child.node.style.layout?.[row ? "height" : "width"]
    const stretch = typeof sized !== "number"
    paintBox(
      context,
      child,
      row
        ? {
            x: left + offset,
            y: top,
            width: child.width,
            height: stretch ? across : child.height,
          }
        : {
            x: left,
            y: top + offset,
            width: stretch ? across : child.width,
            height: child.height,
          },
    )
    offset += (row ? child.width : child.height) + gap
  }
}

/**
 * Draws a node and its children at `x`, `y`: boxes lay their children out in
 * a row or a column (`$layout.flow`) with their gap, inside their padding and
 * border, children stretched across as CSS does. Returns where it drew, so the app
 * can size the canvas.
 */
export const drawCanvas = (
  context: Canvas2D,
  node: CanvasNode,
  at: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
): CanvasRect => {
  const measured = measure(context, node)
  const rect = { ...at, width: measured.width, height: measured.height }
  paintBox(context, measured, rect)
  return rect
}
