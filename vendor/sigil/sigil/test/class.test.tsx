import { it } from "@effect/vitest"
import { Effect, Logger } from "effect"
import { expect } from "vitest"
import { h, hydrate, render } from "sigil/dom"
import { renderToString, renderTree, toHtml } from "sigil/tree"
// test driver: these tests exercise the renderer, fed by plain signals
import { signal } from "../src/signal/core.ts"

/** `class` takes a list: falsy entries dropped, each accessor bound on its own. */

const styles = { num: "num", up: "up", down: "down" }

it.effect("a class list joins its names and drops falsy entries (h)", () =>
  Effect.gen(function* () {
    const container = document.createElement("div")
    yield* render(
      h.td({ class: [styles.num, false, null, undefined, "", "wide"] }),
      container,
    )
    expect(container.querySelector("td")!.className).toBe("num wide")
  }).pipe(Effect.scoped),
)

it.effect("a reactive entry updates the class; only its accessor reruns", () =>
  Effect.gen(function* () {
    const change = signal(0)
    const runs = { up: 0, down: 0 }
    const container = document.createElement("div")
    yield* render(
      h.td({
        class: [
          styles.num,
          () => (runs.up++, change() > 0 && styles.up),
          () => (runs.down++, change() < 0 && styles.down),
        ],
      }),
      container,
    )
    const td = container.querySelector("td")!
    expect(td.className).toBe("num")
    change.set(2)
    expect(td.className).toBe("num up")
    change.set(-1)
    expect(td.className).toBe("num down")
    expect(runs).toEqual({ up: 3, down: 3 })

    // An entry that reads its own source reruns alone.
    const open = signal(false)
    const own = { open: 0, base: 0 }
    const el = document.createElement("div")
    yield* render(
      h.div({
        class: [
          () => (own.base++, change() > 10 && "big"),
          () => (own.open++, open() && "open"),
        ],
      }),
      el,
    )
    open.set(true)
    expect(el.querySelector("div")!.className).toBe("open")
    expect(own).toEqual({ base: 1, open: 2 })
  }).pipe(Effect.scoped),
)

it.effect("a class list works in JSX", () =>
  Effect.gen(function* () {
    const up = signal(false)
    const container = document.createElement("div")
    yield* render(
      <p class={[styles.num, () => up() && styles.up]}>1</p>,
      container,
    )
    const p = container.querySelector("p")!
    expect(p.className).toBe("num")
    up.set(true)
    expect(p.className).toBe("num up")
  }).pipe(Effect.scoped),
)

it.effect("the tree host renders a class list, and follows its entries", () =>
  Effect.gen(function* () {
    const up = signal(true)
    expect(
      yield* renderToString(
        h.span({ class: [styles.num, () => up() && styles.up] }, "1"),
      ),
    ).toBe('<span class="num up">1</span>')
    const root = yield* renderTree(
      h.span({ class: [styles.num, () => up() && styles.up] }, "1"),
    )
    up.set(false)
    expect(toHtml(root)).toBe(
      '<!--sigil--><span class="num">1</span><!--/sigil-->',
    )
  }).pipe(Effect.scoped),
)

it.effect(
  "hydration adopts the server's class from a list without a mismatch",
  () =>
    Effect.gen(function* () {
      const up = signal(true)
      const app = () =>
        h.span({ class: [styles.num, () => up() && styles.up] }, "1")
      const container = document.createElement("div")
      container.innerHTML = yield* renderToString(app())
      const span = container.querySelector("span")!
      const logs: Array<unknown> = []
      yield* hydrate(app(), container).pipe(
        Effect.provide(
          Logger.layer([
            Logger.make(({ message }) => {
              logs.push(message)
            }),
          ]),
        ),
      )
      expect(logs).toEqual([])
      expect(container.querySelector("span")).toBe(span)
      expect(span.className).toBe("num up")
      up.set(false)
      expect(span.className).toBe("num")
    }).pipe(Effect.scoped),
)
