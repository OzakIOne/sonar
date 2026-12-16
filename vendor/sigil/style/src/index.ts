import {
  createDesignCss,
  type DesignPreset,
  type DesignStyleObject,
} from "yumcss/design"
import type { TypedStyleObject } from "yumcss/types/typings"

/**
 * sigil's styling: yumcss, bound to an app's design system (its preset).
 *
 * One preset is the single source of truth: tokens, roles, conditions and
 * which properties take which tokens. A **portable style** (yumcss's design
 * vocabulary: `$frame`, `$layout`, `$text`, inside any condition) draws on
 * every host: an atomic class on the web (`css.class`), `@sigil/terminal`
 * props (`@sigil/style/terminal`), React Native and react-strict-dom style
 * objects (`@sigil/style/native`). A web style may also use the preset's CSS
 * properties, whose colors are theme roles.
 */

export { define, presetConditions, type YumCSSProperties } from "yumcss/preset"

/** A design system: what `define.preset` returns. */
export type Preset = DesignPreset

/** A style every host draws: the design vocabulary, also inside conditions (`_hover`, `_dark`, `md`). */
export type PortableStyle<P extends Preset> = DesignStyleObject<P>

/** A web style: the preset's CSS properties and the portable modules, in one object. */
export type WebStyle<P extends Preset> = TypedStyleObject<P> &
  DesignStyleObject<P>

/** The web css instance of a preset. */
export interface Css<P extends Preset> {
  /**
   * One class string for the styles, merged left to right. `sigil({ style })`
   * compiles each static call to a string literal and writes its atomic rules
   * to the app's stylesheet; without the plugin (tests) the same class is
   * computed at runtime.
   */
  readonly class: (
    ...styles: ReadonlyArray<WebStyle<P> | false | null | undefined>
  ) => string
  readonly preset: P
}

/**
 * The web css instance of a design system. Export it from a module named
 * `css` or `design` (`src/design.ts`, `@acme/design`): the build finds the
 * calls to compile through those imports.
 */
export const createCss = <P extends Preset>(preset: P): Css<P> => {
  const css = createDesignCss(preset)
  // The yumcss function keeps the metadata the extractor reads, so it is the instance itself.
  return Object.assign(css, { preset }) as unknown as Css<P>
}
