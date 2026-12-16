import type { Accessor } from "sigil/signal"
import { type Binding, type Child, type View } from "sigil/render"
import { type Content, element, isView, type Props } from "sigil/host"

/**
 * The terminal vocabulary: three tags with their own content model, typed in
 * the builder signatures (JSX cannot express this, every JSX node is one type).
 *
 *   t.box({ border: "round" }, t.text("hi"))   // ok
 *   t.box("hi")                                 // type error: a box holds views, not text
 *   t.text(t.box())                             // type error: text holds strings and text runs
 *   t.spacer(t.text("x"))                       // type error: a spacer has no children
 */

type Reactive<A> = A | Accessor<A>

export type Color =
  | "black"
  | "red"
  | "green"
  | "yellow"
  | "blue"
  | "magenta"
  | "cyan"
  | "white"
  | "gray"

export interface TextStyle {
  readonly bold?: Reactive<boolean>
  readonly dim?: Reactive<boolean>
  readonly italic?: Reactive<boolean>
  readonly underline?: Reactive<boolean>
  readonly inverse?: Reactive<boolean>
  readonly color?: Reactive<Color | undefined>
  readonly background?: Reactive<Color | undefined>
  /** A part's binding from `connect`, normalized to terminal props: `hidden`, focus, `onPress`, `onKey`. */
  readonly bind?: () => Binding
}

export type Border = "single" | "round" | "double" | "bold"

export interface BoxProps {
  readonly direction?: Reactive<"row" | "column">
  readonly border?: Reactive<Border | undefined>
  readonly borderColor?: Reactive<Color | undefined>
  /** Shown in the top border. */
  readonly title?: Reactive<string | undefined>
  readonly paddingX?: Reactive<number>
  readonly paddingY?: Reactive<number>
  readonly gap?: Reactive<number>
  /** Outer width in cells; without it a box shares the free width of its row. */
  readonly width?: Reactive<number | undefined>
  readonly hidden?: Reactive<boolean | undefined>
  /** A part's binding from `connect`, normalized to terminal props: `hidden`, focus, `onPress`, `onKey`. */
  readonly bind?: () => Binding
}

export type TerminalTag = "box" | "text" | "spacer"

/** A box holds terminal views only: text must be wrapped in `t.text`. */
export type BoxChild = Content<View<TerminalTag>>
/** Text holds strings, numbers and nested text runs (which inherit and override style). */
export type TextChild = Content<string | number | View<"text">>

interface Builder<P, C, T extends string> {
  (props: P, ...children: ReadonlyArray<C>): View<T>
  (...children: ReadonlyArray<C>): View<T>
}

const isProps = (u: unknown): u is Props =>
  typeof u === "object" &&
  u !== null &&
  !Array.isArray(u) &&
  !isView(u) &&
  Object.getPrototypeOf(u) === Object.prototype

const builder =
  <P, C, T extends string>(tag: T): Builder<P, C, T> =>
  (...args: ReadonlyArray<unknown>) => {
    const [first, ...rest] = args
    return isProps(first)
      ? element(tag, first, rest as Child)
      : element(tag, {}, args as Child)
  }

export const t = {
  box: builder<BoxProps, BoxChild, "box">("box"),
  text: builder<TextStyle, TextChild, "text">("text"),
  /** Takes the free width of a row. */
  spacer: (): View<"spacer"> => element("spacer", {}),
}
