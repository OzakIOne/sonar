import type { Binding } from "../render/platform.ts"
import type { Accessor } from "../signal/core.ts"
import {
  type Child,
  type ClassList,
  element,
  type ErrorsOf,
  isView,
  type Only,
  type Props,
  type ServicesOf,
  type View,
} from "../render/view.ts"
import type { EventProp } from "./events.ts"

/**
 * The default view API: one typed function per HTML element, no JSX, no
 * compiler. `h.button({ onClick }, "Save")` or `h.p("text")`.
 *
 * Children follow the HTML content model where it matters, which JSX cannot
 * express (every JSX expression has the one type `JSX.Element`):
 *
 *   h.ul(h.li("a"), h.li("b"))   // ok
 *   h.ul(h.div("a"))             // type error: a list holds only `li`
 *   h.input(h.span())            // type error: `input` has no children
 */

type Reactive<A> = A | Accessor<A>

type Tags = HTMLElementTagNameMap

/**
 * An event handler: a plain function that sends events (`() =>
 * form.send.Save()`). It returns nothing: an Effect, or a function returning
 * one, is a type error, because work the user causes is the `.task` of the
 * state the event leads to (`void | undefined` is what keeps TypeScript from
 * accepting any return value, as it does for `void`).
 */
export type Handler<Ev> = (event: Ev) => void | undefined

type EventProps<K extends keyof Tags> = {
  readonly [E in keyof HTMLElementEventMap as EventProp<E>]?: Handler<
    HTMLElementEventMap[E] & { readonly currentTarget: Tags[K] }
  >
}

interface CommonProps {
  /** A class, an accessor of one, or a list of them (falsy entries dropped). */
  readonly class?: Reactive<string | undefined> | ClassList
  readonly id?: Reactive<string | undefined>
  readonly style?: Reactive<Record<string, string | number | undefined>>
  readonly title?: Reactive<string | undefined>
  readonly role?: Reactive<string | undefined>
  readonly hidden?: Reactive<boolean | undefined>
  readonly tabindex?: Reactive<number | string | undefined>
  readonly [aria: `aria-${string}`]: Reactive<string | boolean | undefined>
  readonly [data: `data-${string}`]: Reactive<
    string | number | boolean | undefined
  >
  /** A part's reactive binding from `connect`; the host normalizes it to props. */
  readonly bind?: () => Binding
  /**
   * Raw HTML, set as the element's content (give it no children): the browser
   * sets `innerHTML`, the server prints it unescaped, and hydration adopts the
   * nodes as drawn. Only for HTML you trust or sanitized: it can run scripts.
   */
  readonly innerHTML?: Reactive<string>
}

/** The props of every element that a form submits. */
interface FieldProps {
  readonly name?: string
  readonly disabled?: Reactive<boolean>
  readonly required?: Reactive<boolean>
  readonly form?: string
  readonly autocomplete?: string
}

interface ElementProps {
  readonly a: {
    readonly href?: Reactive<string>
    readonly target?: string
    readonly rel?: string
  }
  readonly button: FieldProps & {
    readonly type?: "button" | "submit" | "reset"
    /** Submitted as `name=value` when this button submits the form. */
    readonly value?: Reactive<string | number>
    readonly formaction?: Reactive<string>
    readonly formmethod?: "get" | "post" | "dialog"
    readonly formenctype?:
      "application/x-www-form-urlencoded" | "multipart/form-data" | "text/plain"
    readonly formnovalidate?: boolean
  }
  readonly input: FieldProps & {
    readonly type?: string
    readonly value?: Reactive<string | number>
    readonly checked?: Reactive<boolean>
    readonly placeholder?: Reactive<string>
    readonly readonly?: Reactive<boolean>
    readonly autofocus?: boolean
    readonly min?: Reactive<string | number>
    readonly max?: Reactive<string | number>
    readonly step?: Reactive<string | number>
    readonly minlength?: number
    readonly maxlength?: number
    readonly pattern?: string
    readonly formaction?: Reactive<string>
    /** A file input: the files it takes (`image/*`, `.pdf`) and whether more than one. */
    readonly accept?: string
    readonly multiple?: boolean
  }
  readonly textarea: FieldProps & {
    readonly value?: Reactive<string>
    readonly placeholder?: Reactive<string>
    readonly rows?: number
    readonly readonly?: Reactive<boolean>
    readonly minlength?: number
    readonly maxlength?: number
  }
  readonly select: FieldProps & {
    readonly value?: Reactive<string>
    readonly multiple?: boolean
  }
  readonly option: {
    readonly value?: string
    readonly selected?: Reactive<boolean>
    readonly disabled?: Reactive<boolean>
  }
  readonly fieldset: {
    readonly name?: string
    readonly disabled?: Reactive<boolean>
  }
  readonly output: { readonly for?: string; readonly name?: string }
  readonly label: { readonly for?: string }
  readonly form: {
    readonly method?: "get" | "post" | "dialog"
    readonly action?: Reactive<string>
    readonly enctype?:
      "application/x-www-form-urlencoded" | "multipart/form-data" | "text/plain"
    readonly name?: string
    readonly target?: string
    readonly autocomplete?: "on" | "off"
    readonly novalidate?: boolean
  }
  readonly img: { readonly src: Reactive<string>; readonly alt: string }
  readonly td: { readonly colspan?: number }
  readonly th: { readonly colspan?: number; readonly scope?: string }
  readonly progress: {
    readonly value?: Reactive<number>
    readonly max?: number
  }
  readonly time: { readonly datetime?: Reactive<string> }
}

export type HProps<K extends keyof Tags> = CommonProps &
  EventProps<K> &
  (K extends keyof ElementProps ? ElementProps[K] : {}) & {
    readonly ref?: (element: Tags[K]) => void
  }

/** What each element accepts as children. Anything not listed takes any `Child`. */
interface ContentModel {
  readonly ul: Only<"li">
  readonly ol: Only<"li">
  readonly menu: Only<"li">
  readonly select: Only<"option" | "optgroup">
  readonly optgroup: Only<"option">
  readonly datalist: Only<"option">
  readonly table: Only<
    "caption" | "colgroup" | "thead" | "tbody" | "tfoot" | "tr"
  >
  readonly thead: Only<"tr">
  readonly tbody: Only<"tr">
  readonly tfoot: Only<"tr">
  readonly tr: Only<"td" | "th">
  readonly dl: Only<"dt" | "dd" | "div">
  readonly option: Reactive<string | number>
  readonly input: never
  readonly img: never
  readonly br: never
  readonly hr: never
  readonly meta: never
  readonly link: never
}

export type ChildrenOf<K extends keyof Tags> = K extends keyof ContentModel
  ? ContentModel[K]
  : Child<unknown>

/** One element. Its view needs the services, and may fail with the errors, of its children. */
export interface ElementBuilder<K extends keyof Tags> {
  <const C extends ReadonlyArray<ChildrenOf<K>>>(
    props: HProps<K>,
    ...children: C
  ): View<K, ErrorsOf<C[number]>, ServicesOf<C[number]>>
  <const C extends ReadonlyArray<ChildrenOf<K>>>(
    ...children: C
  ): View<K, ErrorsOf<C[number]>, ServicesOf<C[number]>>
}

export type H = { readonly [K in keyof Tags]: ElementBuilder<K> } & {
  /** Any tag, untyped: custom elements and tags the map does not know. */
  readonly el: <const C extends ReadonlyArray<Child<unknown>>>(
    tag: string,
    props?: Props,
    ...children: C
  ) => View<string, ErrorsOf<C[number]>, ServicesOf<C[number]>>
}

const isProps = (u: unknown): u is Props =>
  typeof u === "object" &&
  u !== null &&
  !Array.isArray(u) &&
  !isView(u) &&
  Object.getPrototypeOf(u) === Object.prototype

const build = (tag: string, args: ReadonlyArray<unknown>): View => {
  const first = args[0]
  return isProps(first)
    ? element(tag, first, args.slice(1) as Child<unknown>)
    : element(tag, {}, args as Child<unknown>)
}

export const h: H = new Proxy({} as H, {
  get: (_, tag: string) =>
    tag === "el"
      ? (
          name: string,
          props: Props = {},
          ...children: ReadonlyArray<Child<unknown>>
        ) => element(name, props, children)
      : (...args: ReadonlyArray<unknown>) => build(tag, args),
})
