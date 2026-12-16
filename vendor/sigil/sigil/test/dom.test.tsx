import { Effect, Exit, Scope } from "effect"
import { describe, expect, it } from "vitest"
import { h, render, renderUnsafe } from "sigil/dom"
import { component, For, Show, type ServiceFreeChild } from "sigil/render"
// test driver: these tests exercise the renderer, fed by a plain signal
import { signal } from "../src/signal/core.ts"

/** JSX may hold Effect component bodies, so it renders with `render`. */
const renderJsx = (child: ServiceFreeChild, container: Node) => {
  const scope = Scope.makeUnsafe()
  Effect.runSync(render(child, container).pipe(Scope.provide(scope)))
  return () => Effect.runSync(Scope.close(scope, Exit.void))
}

describe("dom", () => {
  it("updates a text binding in place without rebuilding the element", () => {
    const count = signal(0)
    const container = document.createElement("div")
    renderJsx(
      <p class={() => (count() > 0 ? "on" : "off")}>Count: {count}</p>,
      container,
    )
    const p = container.querySelector("p")!
    expect(p.textContent).toBe("Count: 0")
    count.set(5)
    expect(container.querySelector("p")).toBe(p)
    expect(p.textContent).toBe("Count: 5")
    expect(p.className).toBe("on")
  })

  it("keeps keyed rows and their DOM when the list is reordered", () => {
    const items = signal([
      { id: 1, name: "a" },
      { id: 2, name: "b" },
      { id: 3, name: "c" },
    ])
    let built = 0
    const container = document.createElement("ul")
    renderJsx(
      <For each={items} key={(item) => item.id}>
        {(item) => {
          built++
          return <li>{item.name}</li>
        }}
      </For>,
      container,
    )
    const [first, second, third] = Array.from(container.querySelectorAll("li"))
    items.set([items.peek()[2]!, items.peek()[0]!, items.peek()[1]!])
    expect(Array.from(container.querySelectorAll("li"))).toEqual([
      third,
      first,
      second,
    ])
    expect(built).toBe(3)
    items.set(items.peek().filter((item) => item.id !== 1))
    expect(container.textContent).toBe("cb")
    expect(built).toBe(3)
  })

  it("gives each row its index as an accessor that follows a reorder", () => {
    const items = signal(["a", "b", "c"])
    let built = 0
    const container = document.createElement("ol")
    renderJsx(
      <For each={items}>
        {(item, index) => {
          built++
          return (
            <li>
              {() => index() + 1}. {item}
            </li>
          )
        }}
      </For>,
      container,
    )
    const texts = () =>
      Array.from(container.querySelectorAll("li"), (li) => li.textContent)
    expect(texts()).toEqual(["1. a", "2. b", "3. c"])
    const [a, b, c] = Array.from(container.querySelectorAll("li"))
    items.set(["c", "a", "b"])
    expect(texts()).toEqual(["1. c", "2. a", "3. b"])
    expect(Array.from(container.querySelectorAll("li"))).toEqual([c, a, b])
    items.set(["a", "b"])
    expect(texts()).toEqual(["1. a", "2. b"])
    expect(built).toBe(3)
  })

  it("removes nodes a nested region inserted after its parent was built", () => {
    const outer = signal("a")
    const inner = signal(1)
    const container = document.createElement("div")
    renderJsx(
      <div>
        {() =>
          outer() === "a" ? (
            () => (inner() === 1 ? <i>one</i> : <b>two</b>)
          ) : (
            <span>gone</span>
          )
        }
      </div>,
      container,
    )
    inner.set(2)
    expect(container.textContent).toBe("two")
    outer.set("b")
    expect(container.textContent).toBe("gone")
  })

  it("swaps branches with Show and disposes the hidden one", () => {
    const open = signal(false)
    const container = document.createElement("div")
    renderJsx(
      <Show when={open} fallback={<span>closed</span>}>
        <b>open</b>
      </Show>,
      container,
    )
    expect(container.textContent).toBe("closed")
    open.set(true)
    expect(container.textContent).toBe("open")
  })

  it("builds every tag inside an svg in the SVG namespace, and a foreignObject's children in HTML", () => {
    const svg = "http://www.w3.org/2000/svg"
    const shape = signal("ellipse")
    const stops = signal(["a", "b"])
    const container = document.createElement("div")
    const Clip = component(() => h.el("clipPath", { id: "clip" }, h.el("rect")))
    renderUnsafe(
      h.el(
        "svg",
        {},
        h.el(
          "defs",
          {},
          Clip(),
          h.el(
            "linearGradient",
            {},
            For({ each: stops, children: () => h.el("stop") }),
          ),
        ),
        h.el("use"),
        () => h.el(shape()),
        h.el("foreignObject", {}, h.div(h.span("html"))),
      ),
      container,
    )
    shape.set("circle")
    stops.set(["a", "b", "c"])
    const namespace = (selector: string) =>
      [...container.querySelectorAll(selector)].map((el) => el.namespaceURI)
    for (const tag of [
      "svg",
      "defs",
      "clipPath",
      "rect",
      "linearGradient",
      "use",
      "circle",
      "foreignObject",
    ])
      expect([tag, ...namespace(tag)]).toEqual([tag, svg])
    expect(namespace("stop")).toEqual([svg, svg, svg])
    expect(namespace("div")).toEqual(["http://www.w3.org/1999/xhtml"])
    expect(namespace("span")).toEqual(["http://www.w3.org/1999/xhtml"])
  })
})
