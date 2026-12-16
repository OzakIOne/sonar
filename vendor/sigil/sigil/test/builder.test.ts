import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { h, renderUnsafe } from "sigil/dom"
import { component, For, type View } from "sigil/render"
// test driver: these tests exercise the renderer, fed by a plain signal
import { signal } from "../src/signal/core.ts"
import { findAll, renderToString, renderTreeUnsafe, textOf } from "sigil/tree"

const Item = component((props: { readonly label: string }) =>
  h.li({ class: "item" }, props.label),
)

describe("h builder", () => {
  it("types the props a form submits: method, action, a button's name, value and formaction", () => {
    const container = document.createElement("div")
    renderUnsafe(
      h.form(
        { method: "post", action: "/todos", enctype: "multipart/form-data" },
        h.input({ name: "title", required: true, minlength: 1 }),
        h.select(
          { name: "tag", required: true },
          h.option({ value: "a" }, "A"),
        ),
        h.textarea({ name: "body", maxlength: 10 }),
        h.button({ name: "intent", value: "save" }, "Save"),
        h.button(
          { name: "intent", value: "delete", formaction: "/todos/delete" },
          "Delete",
        ),
      ),
      container,
    )
    const form = container.querySelector("form")!
    expect(form.getAttribute("method")).toBe("post")
    expect(form.getAttribute("action")).toBe("/todos")
    expect(form.getAttribute("enctype")).toBe("multipart/form-data")
    expect(container.querySelector("input")!.hasAttribute("required")).toBe(
      true,
    )
    const [save, remove] = Array.from(container.querySelectorAll("button"))
    expect([save!.name, save!.value]).toEqual(["intent", "save"])
    expect(remove!.getAttribute("formaction")).toBe("/todos/delete")
  })

  it("builds elements with props, events and reactive text", () => {
    const count = signal(0)
    const container = document.createElement("div")
    renderUnsafe(
      h.button(
        { onClick: () => count.update((n) => n + 1), "aria-label": "inc" },
        "clicked ",
        count,
      ),
      container,
    )
    const button = container.querySelector("button")!
    button.click()
    button.click()
    expect(button.textContent).toBe("clicked 2")
    expect(button.getAttribute("aria-label")).toBe("inc")
  })

  it("types children by the HTML content model", () => {
    const items = signal(["a", "b"])
    const list: View<"ul"> = h.ul(
      Item({ label: "first" }),
      For({ each: items, children: (label) => h.li(label) }),
      () => (items().length > 1 ? h.li("many") : null),
    )
    // @ts-expect-error a list holds only li elements
    h.ul(h.div("not a list item"))
    // @ts-expect-error input has no children
    h.input({ type: "text" }, "text")
    // @ts-expect-error a row holds td or th
    h.tr(h.li("x"))
    // @ts-expect-error an unknown prop is rejected
    h.button({ hrefx: "/" })
    const container = document.createElement("div")
    renderUnsafe(list, container)
    expect(container.textContent).toBe("firstabmany")
  })
})

describe("tree host", () => {
  it("renders the same views to HTML on a server", () => {
    const html = Effect.runSync(
      renderToString(
        h.ul(
          { class: "list" },
          Item({ label: "a <b>" }),
          h.li({ hidden: true }, "x"),
        ),
      ),
    )
    expect(html).toBe(
      '<ul class="list"><li class="item">a &lt;b&gt;</li><li hidden>x</li></ul>',
    )
  })

  it("stays reactive without a DOM", () => {
    const items = signal([1, 2, 3])
    let changes = 0
    const { root, dispose } = renderTreeUnsafe(
      For({ each: items, children: (n) => h.p(`#${n}`) }),
      { onChange: () => changes++ },
    )
    expect(textOf(root)).toBe("#1#2#3")
    const before = changes
    items.set([3, 1])
    expect(textOf(root)).toBe("#3#1")
    expect(findAll(root, (el) => el.tag === "p")).toHaveLength(2)
    expect(changes).toBeGreaterThan(before)
    dispose()
    expect(textOf(root)).toBe("")
  })
})
