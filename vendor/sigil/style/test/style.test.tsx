/** @jsxImportSource react */
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { Text, View } from "react-native-web"
import { afterEach, describe, expect } from "vitest"
import { useSignal } from "@sigil/react"
import { type Canvas2D, canvasStyle, drawCanvas } from "@sigil/style/canvas"
import { nativeStyle } from "@sigil/style/native"
import { terminalStyle } from "@sigil/style/terminal"
import { paint, t } from "@sigil/terminal"
import { sigil } from "@sigil/vite"
import { useMachine, valueMachine } from "sigil/machine"
import { renderTreeUnsafe } from "sigil/tree"
import { build, type Rolldown } from "vite"
import { css, preset } from "./app/design.ts"
import { card, label } from "./app/styles.ts"

/**
 * One design system, every host: the card and label of `app/styles.ts`, typed
 * against one preset, drawn by the web build and sigil's DOM host, the
 * terminal host, React Native (react-native-web, through `@sigil/react`) and
 * a 2D canvas (its draw calls here, its pixels in Chrome: `pnpm browser:style`).
 */

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
afterEach(() => {
  document.body.innerHTML = ""
  document.head.innerHTML = ""
  document.documentElement.removeAttribute("data-theme")
})

const terminal = terminalStyle(preset, {
  colors: {
    "$ink-950": "black",
    $white: "white",
    "$cyan-400": "cyan",
    "$green-400": "green",
  },
  conditions: { dark: () => true },
})

/**
 * Class name → its declaration, prefixed by its condition's selector
 * (`[data-theme=dark] & color:#fff`). happy-dom does not match escaped class
 * selectors (`.\\31 f29p40`), so the rules are read, not computed; the
 * browser check (`pnpm browser:style`) computes them in Chrome.
 */
const rulesOf = (sheet: string) =>
  new Map(
    [...sheet.matchAll(/^(.*?)\.((?:\\[0-9a-f]+ |[\w-])+)\{([^}]*)\}$/gm)].map(
      ([, before, name, declaration]) => [
        name!.replace(/\\([0-9a-f]+) /g, (_, hex: string) =>
          String.fromCodePoint(Number.parseInt(hex, 16)),
        ),
        `${before === "" ? "" : `${before}& `}${declaration}`,
      ],
    ),
  )

describe("web", () => {
  it.live(
    "sigil({ style }) compiles the styles to atomic classes and one stylesheet, drawn by the DOM host",
    () =>
      Effect.gen(function* () {
        const result = (yield* Effect.promise(() =>
          build({
            configFile: false,
            logLevel: "silent",
            root: `${import.meta.dirname}/app`,
            plugins: [sigil({ style: css })],
            build: {
              write: false,
              rolldownOptions: { input: `${import.meta.dirname}/app/main.ts` },
            },
          }),
        )) as Rolldown.RolldownOutput
        const js = result.output.flatMap((o) => (o.type === "chunk" ? [o] : []))
        const sheet = result.output.flatMap((o) =>
          o.type === "asset" && o.fileName.endsWith(".css")
            ? [String(o.source)]
            : [],
        )
        expect(js).toHaveLength(1)
        expect(sheet).toHaveLength(1)
        const code = js[0]!.code

        // Each call became the class the runtime computes for styles.ts's objects; no yumcss is left.
        expect(code).toContain(`\`${css.class(card)}\``)
        expect(code).toContain(`\`${css.class(label)}\``)
        expect(code).not.toContain("yumcss")

        // The DOM host draws the built app: each element carries its compiled class.
        yield* Effect.promise(
          () =>
            import(
              /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`
            ),
        )
        expect(document.getElementById("card")!.className).toBe(css.class(card))
        expect(document.getElementById("label")!.className).toBe(
          css.class(label),
        )
        // And the stylesheet has one rule per declaration, under its condition.
        const rules = rulesOf(sheet[0]!)
        const declared = (classes: string) =>
          classes.split(" ").map((name) => rules.get(name))
        expect(declared(css.class(card)).toSorted()).toEqual(
          [
            "border:1px solid #22d3ee",
            "border-radius:6px",
            "display:flex",
            "flex-direction:row",
            "gap:8px",
            "padding:8px",
          ].toSorted(),
        )
        expect(declared(css.class(label)).toSorted()).toEqual(
          [
            "[data-theme=dark] & color:#ffffff",
            "color:#0f1115",
            "font-weight:600",
          ].toSorted(),
        )
      }),
    30_000,
  )
})

describe("terminal", () => {
  it("the same styles as terminal props: cells and named colors", () => {
    const { root } = renderTreeUnsafe(
      t.box(
        { ...terminal.box(card), title: "card" },
        t.text(terminal.text(label), "ok"),
      ),
    )
    expect(terminal.box(card)).toEqual({
      border: "round",
      borderColor: "cyan",
      paddingY: 1,
      paddingX: 1,
      direction: "row",
      gap: 1,
    })
    expect(paint(root, 12, { ansi: false })).toEqual([
      "╭─ card ───╮",
      "│          │",
      "│ ok       │",
      "│          │",
      "╰──────────╯",
    ])
    // `_dark` holds here, so the label is white and bold: SGR 1 (bold) and 37 (white).
    expect(paint(root, 12)[2]).toContain("\x1b[1;37mok\x1b[0m")
  })

  it("a border without corners is straight; padding rounds per axis", () => {
    expect(
      terminal.box({ $frame: { border: "$cyan-400", pad: "lg" } }),
    ).toEqual({
      border: "single",
      borderColor: "cyan",
      paddingY: 1,
      paddingX: 2,
    })
  })

  it("a declaration the terminal cannot draw throws", () => {
    expect(() => terminal.box({ $frame: { opacity: 50 } })).toThrow(
      "@sigil/style/terminal: opacity has no terminal prop",
    )
    expect(() => terminal.box(label)).toThrow(
      "@sigil/style/terminal: a terminal box has no color",
    )
    expect(() =>
      terminalStyle(preset, {
        colors: { "$ink-950": "black", $white: "white" },
      }).text(label),
    ).toThrow(
      'yumcss/sigil-terminal: condition "_dark" is not supported by this target',
    )
  })
})

describe("React Native", () => {
  const themeMachine = valueMachine({
    name: "theme",
    schema: Schema.Boolean,
    initial: false,
    events: { Toggle: {} },
    on: { Toggle: (dark) => !dark },
  })

  it("the same styles as React Native style objects", () => {
    expect(nativeStyle(preset)(card)).toEqual({
      borderRadius: 6,
      borderWidth: 1,
      borderStyle: "solid",
      borderColor: "#22d3ee",
      padding: 8,
      display: "flex",
      flexDirection: "row",
      gap: 8,
    })
    expect(nativeStyle(preset)({ $frame: { padX: "sm", padY: "lg" } })).toEqual(
      { paddingHorizontal: 8, paddingVertical: 16 },
    )
  })

  it.live(
    "react-native-web draws them, the theme a sigil machine's state read through @sigil/react",
    () =>
      Effect.gen(function* () {
        const theme = yield* useMachine(themeMachine)
        const Card = () => {
          const dark = useSignal(theme.value)
          const native = nativeStyle(preset, {
            conditions: { dark: () => dark },
          })
          return (
            <View testID="card" style={native(card)}>
              <Text testID="label" style={native(label)}>
                ok
              </Text>
            </View>
          )
        }
        const container = document.createElement("div")
        document.body.append(container)
        const root = createRoot(container)
        act(() => root.render(<Card />))
        const box = container.querySelector<HTMLElement>("[data-testid=card]")!
        const text = container.querySelector<HTMLElement>(
          "[data-testid=label]",
        )!
        const drawn = getComputedStyle(box)
        expect({
          flexDirection: drawn.flexDirection,
          gap: drawn.gap,
          paddingTop: drawn.paddingTop,
          paddingLeft: drawn.paddingLeft,
          borderTopLeftRadius: drawn.borderTopLeftRadius,
          borderTopColor: drawn.borderTopColor,
        }).toEqual({
          flexDirection: "row",
          gap: "8px",
          paddingTop: "8px",
          paddingLeft: "8px",
          borderTopLeftRadius: "6px",
          borderTopColor: "rgba(34, 211, 238, 1.00)",
        })
        expect(getComputedStyle(text).fontWeight).toBe("600")
        expect(getComputedStyle(text).color).toBe("rgba(15, 17, 21, 1.00)")
        act(() => theme.send.Toggle())
        expect(getComputedStyle(text).color).toBe("rgba(255, 255, 255, 1.00)")
        act(() => root.unmount())
      }).pipe(Effect.scoped),
  )

  it("a property React Native has no equivalent for throws", () => {
    expect(() =>
      nativeStyle(preset)({ $frame: { fill: ["$white", "$ink-950"] } }),
    ).toThrow("has no React Native equivalent")
    expect(() => nativeStyle(preset)({ $frame: { blurBg: "4px" } })).toThrow(
      'property "backdropFilter" has no React Native representation',
    )
    expect(() => nativeStyle(preset)(label)).toThrow(
      'condition "_dark" is not supported by this target',
    )
  })
})

/**
 * A 2D context that records what is drawn. happy-dom has no canvas without
 * node-canvas, so the pixels are read in Chrome (`pnpm browser:style`); here
 * every glyph is 8px wide, and coordinates are rounded to a thousandth.
 */
const recorder = () => {
  const calls: Array<string> = []
  const n = (value: number) => Math.round(value * 1000) / 1000
  const context: Canvas2D = {
    font: "",
    fillStyle: "",
    textBaseline: "alphabetic",
    beginPath: () => calls.push("beginPath"),
    roundRect: (x, y, w, h, radii) =>
      calls.push(
        `roundRect ${n(x)} ${n(y)} ${n(w)} ${n(h)} ${JSON.stringify(radii)}`,
      ),
    fill: (rule?: unknown) =>
      calls.push(
        `fill ${String(context.fillStyle)} ${String(rule ?? "nonzero")}`,
      ),
    fillText: (text, x, y) =>
      calls.push(
        `fillText ${text} ${n(x)} ${n(y)} ${context.font} ${String(context.fillStyle)} ${context.textBaseline}`,
      ),
    measureText: (text) => ({ width: text.length * 8 }) as TextMetrics,
  }
  return { context, calls }
}

describe("canvas", () => {
  it("the same styles in yumcss's canvas paint format", () => {
    const canvas = canvasStyle(preset, { conditions: { dark: () => false } })
    expect(canvas.paint(card)).toEqual({
      radius: [6, 6, 6, 6],
      borderWidth: 1,
      borderStyle: "solid",
      borderColor: "#22d3ee",
      layout: {
        display: "flex",
        flexDirection: "row",
        rowGap: 8,
        columnGap: 8,
        paddingTop: 8,
        paddingRight: 8,
        paddingBottom: 8,
        paddingLeft: 8,
      },
    })
    expect(canvas.paint(label)).toEqual({ color: "#0f1115", fontWeight: 600 })
  })

  it("drawCanvas draws the card and its label: border ring, radii, text, the dark color under _dark", () => {
    const draw = (dark: boolean) => {
      const canvas = canvasStyle(preset, { conditions: { dark: () => dark } })
      const { context, calls } = recorder()
      const rect = drawCanvas(
        context,
        canvas.box(card, canvas.text(label, "ok")),
        { x: 10, y: 20 },
      )
      return { rect, calls }
    }
    // The label is 16 × 19.2 (a 1.2 line); the card adds 8px padding and a 1px border per side.
    expect(draw(false)).toEqual({
      rect: { x: 10, y: 20, width: 34, height: 37.2 },
      calls: [
        "beginPath",
        "roundRect 10 20 34 37.2 [6,6,6,6]",
        "roundRect 11 21 32 35.2 [5,5,5,5]",
        "fill #22d3ee evenodd",
        "fillText ok 19 38.6 normal 600 16px sans-serif #0f1115 middle",
      ],
    })
    expect(draw(true).calls.at(-1)).toBe(
      "fillText ok 19 38.6 normal 600 16px sans-serif #ffffff middle",
    )
  })

  it("a column stacks with its gap and stretches its children across unless sized", () => {
    const canvas = canvasStyle(preset)
    const { context, calls } = recorder()
    const rect = drawCanvas(
      context,
      canvas.box(
        {
          $frame: { fill: "$ink-950", pad: "lg" },
          $layout: { flow: "stackY", gap: "sm" },
        },
        canvas.text({ $frame: { fill: "$cyan-400" } }, "a"),
        canvas.text({ $frame: { w: "lg", fill: "$green-400" } }, "b"),
        canvas.text({ $text: { color: "$white" } }, "abc"),
      ),
    )
    expect(rect).toEqual({ x: 0, y: 0, width: 56, height: 105.6 })
    expect(calls).toEqual([
      "beginPath",
      "roundRect 0 0 56 105.6 [0,0,0,0]",
      "fill #0f1115 nonzero",
      // The first run is 8px of text, stretched to the column's 24px.
      "beginPath",
      "roundRect 16 16 24 19.2 [0,0,0,0]",
      "fill #22d3ee nonzero",
      "fillText a 16 25.6 normal 400 16px sans-serif #000000 middle",
      // `w` sizes the second: 16px wide, not stretched.
      "beginPath",
      "roundRect 16 43.2 16 19.2 [0,0,0,0]",
      "fill #4ade80 nonzero",
      "fillText b 16 52.8 normal 400 16px sans-serif #000000 middle",
      "fillText abc 16 80 normal 400 16px sans-serif #ffffff middle",
    ])
  })

  it("what the painter cannot draw is a type error, and throws when cast past the types", () => {
    const canvas = canvasStyle(preset, { conditions: { dark: () => true } })
    expect(() =>
      // @ts-expect-error a gradient fill is not drawn
      canvas.box({ $frame: { fill: ["$white", "$ink-950"] } }),
    ).toThrow(
      "yumcss/canvas/sigil-2d: linear-gradient is not supported by sigil-2d (background)",
    )
    // @ts-expect-error opacity is not drawn
    expect(() => canvas.box({ $frame: { opacity: 50 } })).toThrow(
      "yumcss/canvas/sigil-2d: opacity is not supported by sigil-2d (opacity)",
    )
    expect(() =>
      // @ts-expect-error the canvas decides `dark`, not `hover`
      canvas.text({ _hover: { $text: { color: "$white" } } }, "ok"),
    ).toThrow(
      "yumcss/canvas/sigil-2d: states is not supported by sigil-2d (hover)",
    )
    // @ts-expect-error alignment is not drawn
    expect(() => canvas.box({ $layout: { align: "center" } })).toThrow(
      "@sigil/style/canvas: layout.alignItems is not drawn",
    )
    // @ts-expect-error a box draws no text
    expect(() => canvas.box(label)).toThrow(
      "@sigil/style/canvas: a box draws no text: color goes on its text run",
    )
    expect(() => canvas.text(card, "ok")).toThrow(
      "@sigil/style/canvas: a text run lays out no children: it has no flexDirection",
    )
    // The paint format has no backdrop blur: yumcss's canvas backend refuses it.
    // @ts-expect-error a backdrop blur is not drawn
    expect(() => canvas.box({ $frame: { blurBg: "4px" } })).toThrow(
      'yumcss/canvas: property "backdropFilter" has no canvas paint format representation',
    )
    expect(() => canvasStyle(preset).text(label, "ok")).toThrow(
      'yumcss/canvas: condition "_dark" is not supported by this target',
    )
  })
})
