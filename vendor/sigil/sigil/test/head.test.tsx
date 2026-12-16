import { it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h, start } from "sigil/dom"
import { Link, Outlet, Route, Router, RouterView } from "sigil/router"
import { renderDocument, renderPage } from "sigil/server"
import { role, Scene } from "sigil/test"
import { bodyOf, feed } from "./streamed.ts"

/**
 * A page's head from its routes' `meta`: the server writes it in the
 * template, escaped, and the browser keeps `document.head` in sync.
 */

const rootRoute = Route.root({
  meta: () => ({
    title: "Shop",
    description: "Everything we sell",
    jsonLd: [{ "@type": "Organization", name: "Shop" }],
  }),
})
const homeRoute = Route.make(rootRoute, { path: "/" })
const productRoute = Route.make(rootRoute, {
  path: "products/:id",
  params: { id: Schema.FiniteFromString },
  loader: ({ params }) =>
    Effect.succeed(params.id === 1 ? `Tea "green" <b> & $&` : "Mug"),
  schema: Schema.String,
  meta: ({ params, data }) => ({
    ...(data === undefined ? {} : { title: data, description: `${data}!` }),
    canonical: `https://shop.test/products/${params.id}?a=1&b="2"`,
    alternates: [
      { hreflang: "fr", href: `https://shop.test/fr/products/${params.id}` },
      {
        hreflang: "x-default",
        href: `https://shop.test/products/${params.id}`,
      },
    ],
    jsonLd: [{ "@type": "Product", name: `</script><script>${data}` }],
  }),
})

const pages = [
  Route.page(rootRoute, () =>
    h.main(
      h.nav(
        Link({ to: homeRoute, children: "Home" }),
        Link({ to: productRoute, params: { id: 2 }, children: "Mug" }),
      ),
      Outlet(),
    ),
  ),
  Route.page(homeRoute, () => h.p("home")),
  Route.page(productRoute, (product) => h.h1(() => product.data())),
] as const
const options = { root: rootRoute, pages }

const template = `<!doctype html><html><head><title>sigil</title><meta name="description" content="template"><link rel="canonical" href="/"><script type="application/ld+json">{"template":true}</script><link rel="icon" href="/icon.svg"></head><body><div id="app"><!--app--></div><script type="module" src="/main.js"></script></body></html>`

const headTags = () =>
  Array.from(document.head.children)
    // The router state's script moves to the head once read: not a head tag.
    .filter(
      (element) =>
        element.localName !== "title" && element.id !== "sigil-state",
    )
    .map((element) => element.outerHTML)

const clearHead = Effect.addFinalizer(() =>
  Effect.sync(() => {
    document.head.innerHTML = ""
    document.title = ""
  }),
)

it.effect(
  "renderDocument: the head's tags in place of the template's, escaped; the deepest route wins, JSON-LD adds up",
  () =>
    Effect.gen(function* () {
      const html = yield* bodyOf(
        yield* renderDocument("/products/1", { ...options, template }),
      )
      const head = html.slice(0, html.indexOf("</head>"))
      expect(head).toBe(
        `<!doctype html><html><head>` +
          `<title>Tea "green" &lt;b&gt; &amp; $&amp;</title>` +
          `<meta name="description" content="Tea &quot;green&quot; &lt;b&gt; &amp; $&amp;!">` +
          `<link rel="canonical" href="https://shop.test/products/1?a=1&amp;b=&quot;2&quot;">` +
          `<script type="application/ld+json">{"@type":"Organization","name":"Shop"}</script>` +
          `<script type="application/ld+json">{"@type":"Product","name":"\\u003c/script>\\u003cscript>Tea \\"green\\" \\u003cb> & $&"}</script>` +
          `<link rel="icon" href="/icon.svg">` +
          // The template has no alternates: they go before `</head>`.
          `<link rel="alternate" hreflang="fr" href="https://shop.test/fr/products/1">` +
          `<link rel="alternate" hreflang="x-default" href="https://shop.test/products/1">`,
      )
      // A page that sets no canonical keeps the template's.
      const home = yield* bodyOf(
        yield* renderDocument("/", { ...options, template }),
      )
      expect(home).toContain(
        `<title>Shop</title><meta name="description" content="Everything we sell"><link rel="canonical" href="/"><script type="application/ld+json">{"@type":"Organization","name":"Shop"}</script>`,
      )
      expect(home).not.toContain("hreflang")
    }).pipe(Effect.provide(Reactivity.layer)),
)

it.effect("renderPage: the head as data", () =>
  Effect.gen(function* () {
    const page = yield* renderPage("/products/2", options)
    expect(page.head).toEqual({
      title: "Mug",
      description: "Mug!",
      canonical: `https://shop.test/products/2?a=1&b="2"`,
      alternates: [
        { hreflang: "fr", href: "https://shop.test/fr/products/2" },
        { hreflang: "x-default", href: "https://shop.test/products/2" },
      ],
      jsonLd: [
        { "@type": "Organization", name: "Shop" },
        { "@type": "Product", name: "</script><script>Mug" },
      ],
    })
  }).pipe(Effect.provide(Reactivity.layer)),
)

it.effect(
  "start adopts the server's head tags; a navigation keeps document.head in sync",
  () =>
    Effect.gen(function* () {
      yield* clearHead
      const html = yield* bodyOf(
        yield* renderDocument("/products/1", { ...options, template }).pipe(
          Effect.provide(Reactivity.layer),
        ),
      )
      document.head.innerHTML = html.slice(
        html.indexOf("<head>") + 6,
        html.indexOf("</head>"),
      )
      feed(
        document.body,
        html
          .slice(html.indexOf("<body>") + 6, html.indexOf("</body>"))
          .replace('<script type="module" src="/main.js" async></script>', ""),
      )
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          document.body.innerHTML = ""
          delete (globalThis as { $sigil?: unknown }).$sigil
        }),
      )
      const served = Array.from(document.head.children)
      const container = document.getElementById("app")!
      const scene = yield* Scene.make(Layer.effectDiscard(start(container)), {
        url: "/products/1",
        layers: [Router.layer(options)],
      })
      // The server's tags, adopted: the same nodes.
      expect(Array.from(document.head.children)).toEqual(served)
      served.forEach((node, i) => expect(document.head.children[i]).toBe(node))

      yield* scene.click(role("link", { name: "Mug" }))
      yield* scene.expect(role("heading", { name: "Mug" })).toBeVisible
      expect(document.title).toBe("Mug")
      expect(headTags()).toEqual([
        `<meta name="description" content="Mug!">`,
        `<link rel="canonical" href="https://shop.test/products/2?a=1&amp;b=&quot;2&quot;">`,
        `<script type="application/ld+json">{"@type":"Organization","name":"Shop"}</script>`,
        `<script type="application/ld+json">{"@type":"Product","name":"\\u003c/script>\\u003cscript>Mug"}</script>`,
        `<link rel="icon" href="/icon.svg">`,
        `<link rel="alternate" hreflang="fr" href="https://shop.test/fr/products/2">`,
        `<link rel="alternate" hreflang="x-default" href="https://shop.test/products/2">`,
      ])

      // Home sets no canonical nor alternates: the product's are removed.
      yield* scene.click(role("link", { name: "Home" }))
      yield* scene.expect(role("paragraph")).toHaveText("home")
      expect(document.title).toBe("Shop")
      expect(headTags()).toEqual([
        `<meta name="description" content="Everything we sell">`,
        `<script type="application/ld+json">{"@type":"Organization","name":"Shop"}</script>`,
        `<link rel="icon" href="/icon.svg">`,
      ])
    }).pipe(Effect.scoped),
)

it.effect(
  "without a server render, the head is written on the first page and follows navigations",
  () =>
    Effect.gen(function* () {
      yield* clearHead
      document.head.innerHTML = `<meta name="description" content="template"><link rel="canonical" href="/">`
      const scene = yield* Scene.make(RouterView(), {
        url: "/",
        layers: [Router.layer(options)],
      })
      expect(document.title).toBe("Shop")
      // Home has no canonical: the template's stays.
      expect(headTags()).toEqual([
        `<meta name="description" content="Everything we sell">`,
        `<link rel="canonical" href="/">`,
        `<script type="application/ld+json">{"@type":"Organization","name":"Shop"}</script>`,
      ])
      yield* scene.click(role("link", { name: "Mug" }))
      expect(document.title).toBe("Mug")
      expect(
        document.head
          .querySelector('link[rel="canonical"]')!
          .getAttribute("href"),
      ).toBe(`https://shop.test/products/2?a=1&b="2"`)
      expect(
        document.head.querySelectorAll('script[type="application/ld+json"]'),
      ).toHaveLength(2)
    }).pipe(Effect.scoped),
)
