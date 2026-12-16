import type { Head, RouteMeta } from "./route.ts"

/**
 * The page's head from the shown matches' meta, root first: for each of
 * `title`, `description`, `canonical` and `alternates` the deepest route that
 * defines it wins; `jsonLd` is every match's entries, in order.
 */
export const headOf = (metas: ReadonlyArray<RouteMeta>): Head => {
  const head: {
    title?: string
    description?: string
    canonical?: string
    alternates?: NonNullable<Head["alternates"]>
    jsonLd?: ReadonlyArray<unknown>
  } = {}
  for (const meta of metas) {
    if (meta.title !== undefined) head.title = meta.title
    if (meta.description !== undefined) head.description = meta.description
    if (meta.canonical !== undefined) head.canonical = meta.canonical
    if (meta.alternates !== undefined) head.alternates = meta.alternates
    if (meta.jsonLd !== undefined)
      head.jsonLd = [...(head.jsonLd ?? []), ...meta.jsonLd]
  }
  return head
}

/** The kinds of head tags besides `<title>`, in the order they are written. */
export type HeadKind = "description" | "canonical" | "alternates" | "jsonLd"

export const headKinds: ReadonlyArray<HeadKind> = [
  "description",
  "canonical",
  "alternates",
  "jsonLd",
]

/** A head tag: its name, attributes and, for a script, its text. */
export interface HeadTag {
  readonly name: "meta" | "link" | "script"
  readonly attributes: ReadonlyArray<readonly [string, string]>
  readonly text?: string
}

/** JSON-LD as script text: `<` escaped, so no value ends the script early. */
const jsonText = (value: unknown): string | undefined =>
  JSON.stringify(value)?.replace(/</g, "\\u003c")

/** The tags of one kind for `head`, or `undefined` when the head leaves it out. */
export const tagsOf = (
  head: Head,
  kind: HeadKind,
): ReadonlyArray<HeadTag> | undefined => {
  switch (kind) {
    case "description":
      return head.description === undefined
        ? undefined
        : [
            {
              name: "meta",
              attributes: [
                ["name", "description"],
                ["content", head.description],
              ],
            },
          ]
    case "canonical":
      return head.canonical === undefined
        ? undefined
        : [
            {
              name: "link",
              attributes: [
                ["rel", "canonical"],
                ["href", head.canonical],
              ],
            },
          ]
    case "alternates":
      return head.alternates?.map(({ hreflang, href }) => ({
        name: "link",
        attributes: [
          ["rel", "alternate"],
          ["hreflang", hreflang],
          ["href", href],
        ],
      }))
    case "jsonLd":
      return head.jsonLd?.flatMap((entry) => {
        const text = jsonText(entry)
        return text === undefined
          ? []
          : [
              {
                name: "script" as const,
                attributes: [["type", "application/ld+json"] as const],
                text,
              },
            ]
      })
  }
}

/** Whether an element (by tag name and attribute reader) is a tag of `kind`. */
export const isKind = (
  kind: HeadKind,
  name: string,
  attribute: (name: string) => string | undefined,
): boolean => {
  const lower = (name: string) => attribute(name)?.toLowerCase()
  switch (kind) {
    case "description":
      return name === "meta" && lower("name") === "description"
    case "canonical":
      return name === "link" && lower("rel") === "canonical"
    case "alternates":
      return (
        name === "link" &&
        lower("rel") === "alternate" &&
        attribute("hreflang") !== undefined
      )
    case "jsonLd":
      return name === "script" && lower("type") === "application/ld+json"
  }
}

/**
 * Keeps `document.head` showing `head`, as a navigation changes it: the
 * title when the head has one, and for each other kind the head defines, its
 * tags in place of the document's. A kind the head leaves out keeps the
 * document's tags (the template's), unless they were written here for an
 * earlier page: those are removed. Tags already as wanted are left alone, so
 * the server's are adopted.
 */
export const syncHead = (
  document: Document,
  head: Head,
  written: Set<HeadKind>,
): void => {
  if (head.title !== undefined) document.title = head.title
  for (const kind of headKinds) {
    const existing = Array.from(document.head.children).filter((element) =>
      isKind(kind, element.localName, (name) =>
        element.hasAttribute(name)
          ? (element.getAttribute(name) ?? undefined)
          : undefined,
      ),
    )
    const tags = tagsOf(head, kind)
    if (tags === undefined) {
      if (written.delete(kind)) for (const element of existing) element.remove()
      continue
    }
    written.add(kind)
    const wanted = tags.map((tag) => {
      const element = document.createElement(tag.name)
      for (const [name, value] of tag.attributes)
        element.setAttribute(name, value)
      if (tag.text !== undefined) element.textContent = tag.text
      return element
    })
    if (
      wanted.length === existing.length &&
      wanted.every((element, i) => element.isEqualNode(existing[i]!))
    )
      continue
    const anchor = existing[0] ?? null
    for (const element of wanted) document.head.insertBefore(element, anchor)
    for (const element of existing) element.remove()
  }
}
