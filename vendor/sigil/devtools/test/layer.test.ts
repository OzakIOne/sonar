import { it } from "@effect/vitest"
import { Effect, Exit, Layer, Scope } from "effect"
import { expect } from "vitest"
import { DevtoolsPanel } from "@sigil/devtools"
import { layer } from "@sigil/devtools/panel"
import { EventLog } from "sigil/log"
import { classes } from "../src/theme.ts"

const hostOf = () => document.querySelector("sigil-devtools")

it.effect(
  "the Layer renders the panel in a shadow root with its own styles, and removes it when closed",
  () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      yield* Layer.buildWithScope(
        layer.pipe(Layer.provide(EventLog.layer())),
        scope,
      )
      const root = hostOf()?.shadowRoot
      expect(root).toBeTruthy()
      const style = root!.querySelector("style")!.textContent!
      // The tokens are the shadow host's, not the document's.
      expect(style).toContain(":host {--")
      expect(style).not.toContain(":root")
      const toggle = root!.querySelector("button")!
      expect(toggle.className).toBe(classes.toggle)
      expect(toggle.textContent).toBe("sigil devtools")
      // Every class of the panel has its rules in that stylesheet.
      for (const name of Object.values(classes).flatMap((one) =>
        one.split(" "),
      ))
        expect(style).toContain(`.${CSS.escape(name)}`)
      // Nothing in the document itself.
      expect(document.body.querySelector("button")).toBeNull()
      yield* Scope.close(scope, Exit.void)
      expect(hostOf()).toBeNull()
    }),
)

it.effect("DevtoolsPanel.layer loads the panel in dev", () =>
  Effect.gen(function* () {
    expect(import.meta.env.DEV).toBe(true)
    const scope = yield* Scope.make()
    yield* Layer.buildWithScope(
      DevtoolsPanel.layer.pipe(Layer.provide(EventLog.layer())),
      scope,
    )
    expect(hostOf()?.shadowRoot?.querySelector("button")?.textContent).toBe(
      "sigil devtools",
    )
    yield* Scope.close(scope, Exit.void)
    expect(hostOf()).toBeNull()
  }),
)
