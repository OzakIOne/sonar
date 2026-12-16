/**
 * Locators find elements the way a user does: by ARIA role and accessible
 * name, by label, by text. They see only what is shown (not `hidden`,
 * `aria-hidden`, `display: none` or `visibility: hidden`), unless
 * `{ hidden: true }` says otherwise.
 */

/** A string matches the normalized text exactly; a RegExp is tested against it. */
export type TextMatch = string | RegExp

export interface Locator {
  /** How a failure names it: `role("button", { name: "Sign in" })`. */
  readonly description: string
  /**
   * Every element it matches under `root`, in document order. With
   * `{ hidden: true }`, hidden elements match too, whatever the locator says.
   */
  readonly all: (
    root: ParentNode,
    options?: { readonly hidden?: boolean },
  ) => ReadonlyArray<Element>
  /** The same locator, matching only inside the one element `scope` matches. */
  readonly in: (scope: Locator) => Locator
}

const make = (
  description: string,
  all: (
    root: ParentNode,
    hidden: boolean | undefined,
  ) => ReadonlyArray<Element>,
): Locator => ({
  description,
  all: (root, options) => all(root, options?.hidden),
  in: (scope) =>
    make(`${description} in ${scope.description}`, (root, hidden) => {
      const scopes = scope.all(root)
      return scopes.length === 1 ? all(scopes[0]!, hidden) : []
    }),
})

/** Whitespace runs as one space, trimmed: how texts compare. */
export const normalize = (text: string): string =>
  text.replace(/\s+/g, " ").trim()

/** Whether `text` matches: a string exactly (whitespace normalized), a RegExp tested on the normalized text. */
export const matches = (match: TextMatch, text: string): boolean =>
  typeof match === "string"
    ? normalize(text) === normalize(match)
    : match.test(normalize(text))

const show = (match: TextMatch) =>
  typeof match === "string" ? JSON.stringify(match) : String(match)

/** Whether `element` itself hides what it holds: `hidden`, `aria-hidden`, `display: none`, `visibility: hidden`. */
const hides = (element: Element): boolean => {
  if (
    element.hasAttribute("hidden") ||
    element.getAttribute("aria-hidden") === "true"
  )
    return true
  const style = element.ownerDocument.defaultView?.getComputedStyle(element)
  return style?.display === "none" || style?.visibility === "hidden"
}

/** Whether `element` is shown: attached, and neither it nor an ancestor is hidden. */
export const isVisible = (element: Element): boolean => {
  if (!element.isConnected) return false
  for (let el: Element | null = element; el !== null; el = el.parentElement)
    if (hides(el)) return false
  return true
}

/**
 * What separates an element's text from its neighbours', as `innerText`
 * does: a line around a block-like box (a `<div>`, a `<p>`, a flex box), a
 * tab around a table cell, nothing around an inline one.
 */
const separator = (element: Element): string => {
  if (element.localName === "td" || element.localName === "th") return "\t"
  const display =
    element.ownerDocument.defaultView?.getComputedStyle(element).display ?? ""
  return display === "" ||
    display.startsWith("inline") ||
    display === "contents"
    ? ""
    : "\n"
}

const unread = new Set(["script", "style", "template", "noscript"])

/**
 * The text under `node`. `shown`: as `innerText` reads it (block-like
 * children on their own lines, `<br>` a line break, hidden descendants
 * skipped unless `hidden`). `name`: as the accessible name reads content (a
 * descendant's `aria-label` and an image's `alt` stand for it).
 */
const textIn = (
  node: Node,
  mode: "shown" | "name",
  hidden: boolean,
  top: boolean,
): string => {
  if (node.nodeType === 3) return node.textContent ?? ""
  if (node.nodeType !== 1) return ""
  const element = node as Element
  if (unread.has(element.localName)) return ""
  if (!top && !hidden && hides(element)) return ""
  if (element.localName === "br") return "\n"
  if (mode === "name") {
    const label = element.getAttribute("aria-label")
    if (label !== null && label.trim() !== "") return ` ${label} `
    if (element.localName === "img")
      return ` ${element.getAttribute("alt") ?? ""} `
  }
  const inner = Array.from(element.childNodes, (child) =>
    textIn(child, mode, hidden, false),
  ).join("")
  if (top) return inner
  const around = separator(element)
  return around === "" ? inner : `${around}${inner}${around}`
}

/**
 * The text a user sees in `element`, normalized, as `innerText` reads it:
 * `<span>99</span><div>Sigil ships</div>` is `"99 Sigil ships"`. Empty when
 * the element is hidden, unless `hidden`.
 */
export const textOf = (element: Element, hidden = false): string =>
  hidden || isVisible(element)
    ? normalize(textIn(element, "shown", hidden, true))
    : ""

const byIds = (element: Element, ids: string) =>
  ids
    .split(/\s+/)
    .map((id) => element.ownerDocument.getElementById(id))
    .filter((el): el is HTMLElement => el !== null)
    .map((el) => textIn(el, "name", true, true))
    .join(" ")

/** Elements a `<label>` labels (HTML's labelable elements). */
const labelable = new Set([
  "button",
  "input",
  "meter",
  "output",
  "progress",
  "select",
  "textarea",
])

/** The text of the labels of a form control: `aria-labelledby`, `aria-label`, `<label for>` or a wrapping `<label>`. */
export const labelOf = (element: Element): string | undefined => {
  const labelledBy = element.getAttribute("aria-labelledby")
  if (labelledBy !== null) return byIds(element, labelledBy)
  const label = element.getAttribute("aria-label")
  if (label !== null && label.trim() !== "") return label
  if (!labelable.has(element.localName)) return undefined
  const labels = (element as HTMLInputElement).labels
  if (labels !== undefined && labels !== null && labels.length > 0)
    return Array.from(labels, (label) =>
      textIn(label, "name", false, true),
    ).join(" ")
  return undefined
}

/** Sectioning content (and the roles it maps to): an aside inside one is a landmark only when named (HTML-AAM). */
const sectioning =
  "article, aside, nav, section, [role=article], [role=complementary], [role=navigation], [role=region]"
/** A header or footer inside one of these, or inside `<main>`, is not a landmark (HTML-AAM). */
const sectioningOrMain = `${sectioning}, main, [role=main]`

const inside = (element: Element, selector: string) =>
  (element.parentElement?.closest(selector) ?? null) !== null

const named = (element: Element) =>
  ["aria-label", "aria-labelledby", "title"].some(
    (attribute) => (element.getAttribute(attribute) ?? "").trim() !== "",
  )

const textInputTypes = new Set(["", "text", "email", "tel", "url", "password"])

const inputRole = (element: Element): string | undefined => {
  const type = (element.getAttribute("type") ?? "").toLowerCase()
  switch (type) {
    case "button":
    case "submit":
    case "reset":
    case "image":
      return "button"
    case "checkbox":
      return "checkbox"
    case "radio":
      return "radio"
    case "range":
      return "slider"
    case "number":
      return "spinbutton"
    case "search":
      return element.hasAttribute("list") ? "combobox" : "searchbox"
    default:
      return textInputTypes.has(type)
        ? element.hasAttribute("list")
          ? "combobox"
          : "textbox"
        : undefined
  }
}

/** Implicit roles that depend on nothing but the tag (HTML-AAM). */
const tagRoles: Record<string, string> = {
  article: "article",
  blockquote: "blockquote",
  button: "button",
  caption: "caption",
  code: "code",
  datalist: "listbox",
  dd: "definition",
  del: "deletion",
  details: "group",
  dfn: "term",
  dialog: "dialog",
  dt: "term",
  em: "emphasis",
  fieldset: "group",
  figure: "figure",
  form: "form",
  h1: "heading",
  h2: "heading",
  h3: "heading",
  h4: "heading",
  h5: "heading",
  h6: "heading",
  hr: "separator",
  ins: "insertion",
  li: "listitem",
  main: "main",
  math: "math",
  menu: "list",
  meter: "meter",
  nav: "navigation",
  ol: "list",
  optgroup: "group",
  option: "option",
  output: "status",
  p: "paragraph",
  progress: "progressbar",
  search: "search",
  strong: "strong",
  sub: "subscript",
  sup: "superscript",
  table: "table",
  tbody: "rowgroup",
  textarea: "textbox",
  tfoot: "rowgroup",
  thead: "rowgroup",
  time: "time",
  tr: "row",
  ul: "list",
}

/** The element's ARIA role: its `role` attribute, else the HTML element's implicit one (HTML-AAM). */
export const roleOf = (element: Element): string | undefined => {
  const explicit = element.getAttribute("role")?.trim().split(/\s+/)[0]
  if (explicit) return explicit
  const tag = element.localName
  const fixed = tagRoles[tag]
  if (fixed !== undefined) return fixed
  switch (tag) {
    case "a":
    case "area":
      return element.hasAttribute("href") ? "link" : undefined
    // Landmarks only when not inside sectioning content.
    case "header":
      return inside(element, sectioningOrMain) ? undefined : "banner"
    case "footer":
      return inside(element, sectioningOrMain) ? undefined : "contentinfo"
    case "aside":
      return inside(element, sectioning) && !named(element)
        ? undefined
        : "complementary"
    case "section":
      return named(element) ? "region" : undefined
    case "select":
      return element.hasAttribute("multiple") ||
        Number(element.getAttribute("size") ?? 1) > 1
        ? "listbox"
        : "combobox"
    case "img":
      return element.getAttribute("alt") === "" ? "presentation" : "img"
    case "td":
      return element.closest("table")?.getAttribute("role") === "grid"
        ? "gridcell"
        : "cell"
    case "th":
      return element.getAttribute("scope") === "row"
        ? "rowheader"
        : "columnheader"
    case "input":
      return inputRole(element)
    default:
      return undefined
  }
}

/** A heading's level: `aria-level`, else the digit of `<h1>`…`<h6>`. */
export const levelOf = (element: Element): number | undefined => {
  const level = Number(element.getAttribute("aria-level") ?? Number.NaN)
  if (Number.isInteger(level) && level > 0) return level
  const tag = /^h([1-6])$/.exec(element.localName)
  return tag === null ? undefined : Number(tag[1])
}

/** Roles whose accessible name comes from their content (ARIA's "name from content"). */
const nameFromContent = new Set([
  "button",
  "cell",
  "checkbox",
  "columnheader",
  "gridcell",
  "heading",
  "link",
  "listitem",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "row",
  "rowheader",
  "switch",
  "tab",
  "tooltip",
  "treeitem",
])

/** Elements HTML names by a child: a `<fieldset>` by its `<legend>`, a `<figure>` by its `<figcaption>`, a `<table>` by its `<caption>`. */
const captions: Record<string, string> = {
  fieldset: "legend",
  figure: "figcaption",
  table: "caption",
}

/**
 * The element's accessible name, after accname: `aria-labelledby`,
 * `aria-label`, its `<label>`s, then the content for roles named by it
 * (block-like children apart), then `title`. A `status` (an `<output>`) is
 * named by its label, not its text.
 */
export const nameOf = (element: Element): string => {
  const label = labelOf(element)
  if (label !== undefined) return normalize(label)
  const tag = element.localName
  if (tag === "input") {
    const type = (element.getAttribute("type") ?? "").toLowerCase()
    if (type === "button" || type === "submit" || type === "reset")
      return normalize(
        (element as HTMLInputElement).value ||
          (type === "submit" ? "Submit" : type === "reset" ? "Reset" : ""),
      )
    if (type === "image") return normalize(element.getAttribute("alt") ?? "")
  }
  if (tag === "img") {
    const alt = normalize(element.getAttribute("alt") ?? "")
    if (alt !== "") return alt
  }
  const caption = captions[tag]
  if (caption !== undefined) {
    const child = Array.from(element.children).find(
      (child) => child.localName === caption,
    )
    if (child !== undefined)
      return normalize(textIn(child, "name", false, true))
  }
  const role = roleOf(element)
  if (role !== undefined && nameFromContent.has(role)) {
    const content = normalize(textIn(element, "name", false, true))
    if (content !== "") return content
  }
  return normalize(element.getAttribute("title") ?? "")
}

export interface RoleOptions {
  /** The accessible name: a string matches it exactly (whitespace normalized), a RegExp is tested. */
  readonly name?: TextMatch
  /** A heading's level (`<h2>` or `aria-level="2"`). */
  readonly level?: number
  /** Also match hidden elements. */
  readonly hidden?: boolean
}

const shown = (hidden: boolean | undefined) => (element: Element) =>
  hidden === true || isVisible(element)

const elements = (root: ParentNode) => Array.from(root.querySelectorAll("*"))

/** Elements of ARIA `role` (explicit or implicit), with `name` as accessible name: `role("button", { name: "Sign in" })`. */
export const role = (role: string, options: RoleOptions = {}): Locator => {
  const shownOptions = [
    options.name === undefined ? [] : [`name: ${show(options.name)}`],
    options.level === undefined ? [] : [`level: ${options.level}`],
  ].flat()
  return make(
    `role(${JSON.stringify(role)}${shownOptions.length === 0 ? "" : `, { ${shownOptions.join(", ")} }`})`,
    (root, hidden) =>
      elements(root).filter(
        (element) =>
          roleOf(element) === role &&
          shown(hidden ?? options.hidden)(element) &&
          (options.level === undefined || levelOf(element) === options.level) &&
          (options.name === undefined ||
            matches(options.name, nameOf(element))),
      ),
  )
}

/** Form controls whose label matches: `label("Name")`. */
export const label = (
  text: TextMatch,
  options: { readonly hidden?: boolean } = {},
): Locator =>
  make(`label(${show(text)})`, (root, hidden) =>
    elements(root).filter((element) => {
      if (!shown(hidden ?? options.hidden)(element)) return false
      const label = labelOf(element)
      return label !== undefined && matches(text, label)
    }),
  )

/**
 * The innermost elements whose shown text (as `textOf` reads it) matches:
 * `text("Pick a note.")` finds the `<p>`, not its section.
 */
export const text = (
  match: TextMatch,
  options: { readonly hidden?: boolean } = {},
): Locator =>
  make(`text(${show(match)})`, (root, hiddenOverride) => {
    const hidden = hiddenOverride ?? options.hidden === true
    const found = elements(root).filter(
      (element) =>
        !unread.has(element.localName) &&
        shown(hidden)(element) &&
        matches(match, textOf(element, hidden)),
    )
    return found.filter(
      (element) =>
        !found.some((other) => other !== element && element.contains(other)),
    )
  })

/** How a candidate is shown in a failure: its tag, role, name and text. */
export const describe = (element: Element): string => {
  const role = roleOf(element)
  const name = nameOf(element)
  const level = role === "heading" ? levelOf(element) : undefined
  const text = textOf(element, true)
  return `<${element.localName}>${role === undefined ? "" : ` role=${role}`}${level === undefined ? "" : ` level=${level}`}${name === "" ? "" : ` name=${JSON.stringify(name)}`}${text === "" || text === name ? "" : ` text=${JSON.stringify(text.slice(0, 80))}`}${isVisible(element) ? "" : " (hidden)"}`
}
