import { it } from "@effect/vitest"
import { report, SIGIL_HYDRATION_MISMATCH } from "sigil/diagnostics"
import { Context, Effect, Exit, Logger, Scope } from "effect"
import { expect } from "vitest"
import { h, hydrate, render } from "sigil/dom"
import { type Child, component, For, type ServicesOf, Show } from "sigil/render"
// test driver: these tests exercise the renderer, fed by a plain signal
import { signal } from "../src/signal/core.ts"
import { renderToString } from "sigil/tree"

/** The server's HTML for `app()`, parsed into a container as a browser would. */
const serve = Effect.fnUntraced(function* <C extends Child>(
  app: () => C,
): Effect.fn.Return<
  { readonly container: HTMLElement; readonly html: string },
  never,
  Exclude<ServicesOf<C>, Scope.Scope>
> {
  const html = yield* renderToString(app())
  const container = document.createElement("div")
  container.innerHTML = html
  return { container, html }
})

const nodesOf = (container: Node): Array<Node> => {
  const out: Array<Node> = []
  const walker = document.createTreeWalker(container, 0x1 | 0x4)
  while (walker.nextNode()) out.push(walker.currentNode)
  return out
}

/** The same nodes, by identity (`toEqual` compares DOM nodes by structure). */
const expectSame = (
  actual: ArrayLike<Node>,
  expected: ReadonlyArray<Node | undefined>,
) => {
  expect(actual.length).toBe(expected.length)
  expected.forEach((node, i) => expect(actual[i]).toBe(node))
}

it.effect(
  "adopts the server's elements and text, attaches handlers and updates in place",
  () =>
    Effect.gen(function* () {
      const count = signal(0)
      const app = () =>
        h.div(
          { class: "app", id: "root" },
          h.button({ onClick: () => count.update((n) => n + 1) }, "add"),
          h.p("count: ", count),
        )
      const { container, html } = yield* serve(app)
      expect(html).toBe(
        '<div class="app" id="root"><button>add</button><p>count: 0</p></div>',
      )
      const before = nodesOf(container)
      yield* hydrate(app(), container)
      expect(before.every((node) => container.contains(node))).toBe(true)
      expect(container.innerHTML).toBe(`<!--sigil-->${html}<!--/sigil-->`)
      const p = container.querySelector("p")!
      const value = p.childNodes[1]!
      container.querySelector("button")!.click()
      expect(p.textContent).toBe("count: 1")
      expect(p.childNodes[1]).toBe(value)
      expect(p.firstChild).toBe(before.at(-1))
    }).pipe(Effect.scoped),
)

it.effect("splits adjacent text the HTML parser merged", () =>
  Effect.gen(function* () {
    const b = signal("b")
    const empty = signal("")
    const app = () =>
      h.div(
        h.p("a", () => b(), "c"),
        h.p("x", () => empty()),
      )
    const { container, html } = yield* serve(app)
    expect(html).toBe("<div><p>abc</p><p>x</p></div>")
    const [first, second] = Array.from(container.querySelectorAll("p"))
    const merged = first!.firstChild
    yield* hydrate(app(), container)
    expect(first!.firstChild).toBe(merged)
    expect(first!.childNodes.length).toBe(3)
    const middle = first!.childNodes[1]
    b.set("B")
    expect(first!.textContent).toBe("aBc")
    expect(first!.childNodes[1]).toBe(middle)
    empty.set("y")
    expect(second!.textContent).toBe("xy")
    expect(container.querySelectorAll("p")[1]).toBe(second)
  }).pipe(Effect.scoped),
)

it.effect("adopts a For list, then reorders and appends its rows", () =>
  Effect.gen(function* () {
    const items = signal(["a", "b", "c"])
    const pairs = signal([
      { k: "x", v: "1" },
      { k: "y", v: "2" },
    ])
    const app = () =>
      h.div(
        h.ul(For({ each: items, children: (item) => h.li(item) })),
        h.p(
          For({
            each: pairs,
            key: (pair) => pair.k,
            children: (pair) => [h.b(pair.k), h.i(pair.v)],
          }),
        ),
      )
    const { container, html } = yield* serve(app)
    expect(html).toBe(
      "<div><ul><!--for--><li>a</li><li>b</li><li>c</li><!--/for--></ul>" +
        "<p><!--for--><!--(--><b>x</b><i>1</i><!--)--><!--(--><b>y</b><i>2</i><!--)--><!--/for--></p></div>",
    )
    const [a, b, c] = Array.from(container.querySelectorAll("li"))
    const [x, y] = Array.from(container.querySelectorAll("b"))
    yield* hydrate(app(), container)
    expectSame(container.querySelectorAll("li"), [a, b, c])
    items.set(["c", "a", "b", "d"])
    expectSame(Array.from(container.querySelectorAll("li")).slice(0, 3), [
      c,
      a,
      b,
    ])
    expect(container.querySelector("ul")!.textContent).toBe("cabd")
    pairs.set([...pairs.peek()].reverse())
    expectSame(container.querySelectorAll("b"), [y, x])
    expect(container.querySelector("p")!.textContent).toBe("y2x1")
  }).pipe(Effect.scoped),
)

it.effect("adopts a Show branch, then switches it", () =>
  Effect.gen(function* () {
    const open = signal(false)
    const app = () =>
      h.div(
        Show({ when: open, children: h.b("yes"), fallback: h.i("no") }),
        h.span("after"),
      )
    const { container, html } = yield* serve(app)
    expect(html).toBe("<div><!--[--><i>no</i><!--]--><span>after</span></div>")
    const no = container.querySelector("i")
    const after = container.querySelector("span")
    yield* hydrate(app(), container)
    expect(container.querySelector("i")).toBe(no)
    open.set(true)
    expect(container.querySelector("div")!.textContent).toBe("yesafter")
    expect(container.querySelector("span")).toBe(after)
    open.set(false)
    expect(container.querySelector("div")!.textContent).toBe("noafter")
  }).pipe(Effect.scoped),
)

class Theme extends Context.Service<Theme, { readonly name: string }>()(
  "test/hydrate/Theme",
) {}

it.effect(
  "adopts nested components with Effect bodies and services, and disposes with its Scope",
  () =>
    Effect.gen(function* () {
      let closed = 0
      const Counter = component((props: { readonly label: string }) =>
        Effect.gen(function* () {
          const theme = yield* Theme
          yield* Effect.addFinalizer(() => Effect.sync(() => closed++))
          const clicks = signal(0)
          return h.button(
            { class: theme.name, onClick: () => clicks.update((n) => n + 1) },
            props.label,
            ": ",
            clicks,
          )
        }),
      )
      const Panel = component(() =>
        Effect.gen(function* () {
          const theme = yield* Theme
          return h.section(
            h.h2(theme.name),
            Counter({ label: "one" }),
            Counter({ label: "two" }),
          )
        }),
      )
      const { container, html } = yield* serve(Panel).pipe(
        Effect.provideService(Theme, { name: "dark" }),
      )
      expect(html).toBe(
        '<section><h2>dark</h2><button class="dark">one: 0</button><button class="dark">two: 0</button></section>',
      )
      const before = nodesOf(container)
      const [one, two] = Array.from(container.querySelectorAll("button"))
      expect(closed).toBe(2)
      closed = 0
      const scope = yield* Scope.make()
      yield* hydrate(Panel(), container).pipe(
        Scope.provide(scope),
        Effect.provideService(Theme, { name: "dark" }),
      )
      expect(before.every((node) => container.contains(node))).toBe(true)
      two!.click()
      two!.click()
      expect(two!.textContent).toBe("two: 2")
      expect(one!.textContent).toBe("one: 0")
      expect(container.querySelectorAll("button")[1]).toBe(two)
      yield* Scope.close(scope, Exit.void)
      expect(closed).toBe(2)
      expect(container.childNodes.length).toBe(0)
    }),
)

/** Hydrates and returns the warnings it logged. */
const hydrateLogged = Effect.fnUntraced(function* <C extends Child>(
  child: C,
  container: Node,
): Effect.fn.Return<Array<string>, never, Scope.Scope | ServicesOf<C>> {
  const logs: Array<string> = []
  yield* hydrate(child, container).pipe(
    Effect.provide(
      Logger.layer([
        Logger.make(({ message }) => {
          logs.push([message].flat().join(" "))
        }),
      ]),
    ),
  )
  return logs
})

/** The HTML `render` builds for the same view: what a repair must reach. */
const rendered = Effect.fnUntraced(function* <C extends Child>(
  child: C,
): Effect.fn.Return<string, never, Scope.Scope | ServicesOf<C>> {
  const container = document.createElement("div")
  yield* render(child, container)
  return container.innerHTML
})

it.effect(
  "a mismatch redraws the differing nodes, keeps the others and warns once",
  () =>
    Effect.gen(function* () {
      const text = signal("a")
      const app = () => h.div(h.span(text), h.p("client"))
      const { container } = yield* serve(() =>
        h.div(h.p("server"), h.p("extra")),
      )
      const div = container.querySelector("div")
      const extra = container.querySelectorAll("p")[1]
      const logs = yield* hydrateLogged(app(), container)
      expect(logs).toEqual([
        report(
          SIGIL_HYDRATION_MISMATCH,
          "expected <span>, found <p>; 3 nodes redrawn, 2 removed",
        ),
      ])
      expect(container.innerHTML).toBe(
        "<!--sigil--><div><span>a</span><p>client</p></div><!--/sigil-->",
      )
      expect(container.innerHTML).toBe(yield* rendered(app()))
      expect(container.querySelector("div")).toBe(div)
      expect(container.querySelector("p")).toBe(extra)
      text.set("b")
      expect(container.querySelector("span")!.textContent).toBe("b")
    }).pipe(Effect.scoped),
)

it.effect("extra server nodes are removed, the rest is kept", () =>
  Effect.gen(function* () {
    const app = () => h.div(h.ul(h.li("a")), h.p("after"))
    const { container } = yield* serve(() =>
      h.div(h.ul(h.li("a"), h.li("b"), h.li("c")), h.p("after")),
    )
    const ul = container.querySelector("ul")
    const [a] = Array.from(container.querySelectorAll("li"))
    const after = container.querySelector("p")
    const logs = yield* hydrateLogged(app(), container)
    expect(logs).toEqual([
      report(SIGIL_HYDRATION_MISMATCH, "expected <p>, found <li>; 2 removed"),
    ])
    expect(container.innerHTML).toBe(yield* rendered(app()))
    expect(container.querySelector("ul")).toBe(ul)
    expectSame(container.querySelectorAll("li"), [a])
    expect(container.querySelector("p")).toBe(after)
  }).pipe(Effect.scoped),
)

it.effect("extra server nodes at the end of the view are removed", () =>
  Effect.gen(function* () {
    const { container } = yield* serve(() => h.ul(h.li("a"), h.li("b")))
    const ul = container.querySelector("ul")
    const a = container.querySelector("li")
    const logs = yield* hydrateLogged(h.ul(h.li("a")), container)
    expect(logs).toEqual([
      report(
        SIGIL_HYDRATION_MISMATCH,
        "expected <!--/sigil-->, found <li>; 1 removed",
      ),
    ])
    expect(container.innerHTML).toBe(
      "<!--sigil--><ul><li>a</li></ul><!--/sigil-->",
    )
    expect(container.querySelector("ul")).toBe(ul)
    expect(container.querySelector("li")).toBe(a)
  }).pipe(Effect.scoped),
)

it.effect(
  "a mismatch inside one element keeps its parent and its siblings",
  () =>
    Effect.gen(function* () {
      const app = (tag: "p" | "span") =>
        h.section(
          h.h1("title"),
          h.div(tag === "p" ? h.p("x") : h.span("x"), h.b("kept")),
          h.footer("end"),
        )
      const { container } = yield* serve(() => app("p"))
      const before = nodesOf(container)
      const p = container.querySelector("p")!
      const logs = yield* hydrateLogged(app("span"), container)
      expect(logs).toEqual([
        report(
          SIGIL_HYDRATION_MISMATCH,
          "expected <span>, found <p>; 2 nodes redrawn, 1 removed",
        ),
      ])
      expect(container.innerHTML).toBe(yield* rendered(app("span")))
      const after = nodesOf(container)
      const kept = before.filter((node) => node !== p && node.parentNode !== p)
      expect(kept.every((node) => after.includes(node))).toBe(true)
      expect(container.querySelector("span")!.parentNode).toBe(
        container.querySelector("div"),
      )
      expect(container.contains(p)).toBe(false)
    }).pipe(Effect.scoped),
)

it.effect("a wrong text is replaced between the kept elements", () =>
  Effect.gen(function* () {
    const app = (said: string) => h.p(h.b("a"), said, h.i("c"))
    const { container } = yield* serve(() => app("server"))
    const p = container.querySelector("p")
    const b = container.querySelector("b")!
    const i = container.querySelector("i")!
    const old = p!.childNodes[1]
    const logs = yield* hydrateLogged(app("client"), container)
    expect(logs).toEqual([
      report(
        SIGIL_HYDRATION_MISMATCH,
        'expected text "client", found text "server"; 1 node redrawn, 1 removed',
      ),
    ])
    expect(container.innerHTML).toBe(yield* rendered(app("client")))
    expectSame(p!.childNodes, [b, p!.childNodes[1], i])
    expect(p!.childNodes[1]).not.toBe(old)
    expect(container.querySelector("p")).toBe(p)
  }).pipe(Effect.scoped),
)

it.effect("a node missing from the HTML is created", () =>
  Effect.gen(function* () {
    const app = (more: boolean) =>
      h.div(h.ul(h.li("a"), more ? h.li("b") : null), h.p("after"))
    const { container } = yield* serve(() => app(false))
    const ul = container.querySelector("ul")
    const a = container.querySelector("li")
    const after = container.querySelector("p")
    const logs = yield* hydrateLogged(app(true), container)
    expect(logs).toEqual([
      report(
        SIGIL_HYDRATION_MISMATCH,
        "expected <li>, found <p>; 2 nodes redrawn",
      ),
    ])
    expect(container.innerHTML).toBe(yield* rendered(app(true)))
    expect(container.querySelector("ul")).toBe(ul)
    expect(container.querySelector("li")).toBe(a)
    expect(container.querySelector("p")).toBe(after)
  }).pipe(Effect.scoped),
)

it.effect("a mismatch inside a For row keeps the other rows", () =>
  Effect.gen(function* () {
    const items = signal(["a", "b", "c"])
    const pairs = signal([
      { k: "x", v: "1" },
      { k: "y", v: "2" },
    ])
    const app = (client: boolean) =>
      h.div(
        h.ul(
          For({
            each: items,
            children: (item) =>
              h.li(client && item === "b" ? h.i(item) : h.b(item)),
          }),
        ),
        h.p(
          For({
            each: pairs,
            key: (pair) => pair.k,
            children: (pair) => [
              h.b(pair.k),
              h.i(client && pair.k === "x" ? "one" : pair.v),
            ],
          }),
        ),
      )
    const { container } = yield* serve(() => app(false))
    const [a, b, c] = Array.from(container.querySelectorAll("li"))
    const [ba, , bc] = Array.from(container.querySelectorAll("li b"))
    const [x, y] = Array.from(container.querySelectorAll("p b"))
    const [one, two] = Array.from(container.querySelectorAll("p i"))
    const logs = yield* hydrateLogged(app(true), container)
    expect(logs).toEqual([
      report(
        SIGIL_HYDRATION_MISMATCH,
        "expected <i>, found <b>; 3 nodes redrawn, 2 removed",
      ),
    ])
    expect(container.innerHTML).toBe(yield* rendered(app(true)))
    expectSame(container.querySelectorAll("li"), [a, b, c])
    expectSame(container.querySelectorAll("li b"), [ba, bc])
    expect(b!.firstChild!.nodeName).toBe("I")
    expectSame(container.querySelectorAll("p b"), [x, y])
    expect(container.querySelectorAll("p i")[0]).toBe(one)
    expect(one!.textContent).toBe("one")
    expect(container.querySelectorAll("p i")[1]).toBe(two)
    items.set(["c", "b", "a", "d"])
    expectSame(Array.from(container.querySelectorAll("li")).slice(0, 3), [
      c,
      b,
      a,
    ])
    expect(container.querySelector("ul")!.textContent).toBe("cbad")
    pairs.set([...pairs.peek()].reverse())
    expectSame(container.querySelectorAll("p b"), [y, x])
    expect(container.querySelector("p")!.textContent).toBe("y2xone")
  }).pipe(Effect.scoped),
)

it.effect("a mismatch inside a Show branch keeps what is around it", () =>
  Effect.gen(function* () {
    const open = signal(false)
    const app = () =>
      h.div(
        h.h1("title"),
        Show({ when: open, children: h.b("yes"), fallback: h.i("no") }),
        h.span("after"),
      )
    const { container } = yield* serve(app)
    const h1 = container.querySelector("h1")
    const after = container.querySelector("span")
    open.set(true)
    const logs = yield* hydrateLogged(app(), container)
    expect(logs).toEqual([
      report(
        SIGIL_HYDRATION_MISMATCH,
        "expected <b>, found <i>; 2 nodes redrawn, 1 removed",
      ),
    ])
    expect(container.innerHTML).toBe(yield* rendered(app()))
    expect(container.querySelector("h1")).toBe(h1)
    expect(container.querySelector("span")).toBe(after)
    open.set(false)
    expect(container.querySelector("div")!.textContent).toBe("titlenoafter")
    expect(container.querySelector("span")).toBe(after)
    open.set(true)
    expect(container.querySelector("div")!.textContent).toBe("titleyesafter")
  }).pipe(Effect.scoped),
)

it.effect(
  "signals update the adopted and the redrawn nodes after a repair",
  () =>
    Effect.gen(function* () {
      const count = signal(0)
      const app = (tag: "b" | "u") =>
        h.div(tag === "b" ? h.b(count) : h.u(count), h.i(count))
      const { container } = yield* serve(() => app("b"))
      const i = container.querySelector("i")!
      const value = i.firstChild
      yield* hydrateLogged(app("u"), container)
      expect(container.innerHTML).toBe(yield* rendered(app("u")))
      count.set(5)
      expect(container.querySelector("u")!.textContent).toBe("5")
      expect(container.querySelector("i")).toBe(i)
      expect(i.firstChild).toBe(value)
      expect(i.textContent).toBe("5")
    }).pipe(Effect.scoped),
)

it.effect(
  "innerHTML: the server prints it raw, hydration adopts its nodes as drawn and the browser sets it",
  () =>
    Effect.gen(function* () {
      const body = signal("<p>a <i>b</i></p><!--[-->")
      const app = () =>
        h.div(h.article({ class: "comment", innerHTML: body }), h.span("after"))
      const { container, html } = yield* serve(app)
      expect(html).toBe(
        '<div><article class="comment"><p>a <i>b</i></p><!--[--></article><span>after</span></div>',
      )
      const p = container.querySelector("p")!
      const span = container.querySelector("span")!
      const logs = yield* hydrateLogged(app(), container)
      expect(logs).toEqual([])
      // Its content is the server's nodes, not compared and not redrawn.
      expect(container.querySelector("p")).toBe(p)
      expect(container.querySelector("span")).toBe(span)
      body.set("<b>c</b>")
      expect(container.querySelector("article")!.innerHTML).toBe("<b>c</b>")
      expect(container.querySelector("span")).toBe(span)
    }).pipe(Effect.scoped),
)

it.effect("innerHTML: render sets the element's content", () =>
  Effect.gen(function* () {
    expect(yield* rendered(h.div({ innerHTML: "<em>x</em> &amp; y" }))).toBe(
      "<!--sigil--><div><em>x</em> &amp; y</div><!--/sigil-->",
    )
  }).pipe(Effect.scoped),
)
