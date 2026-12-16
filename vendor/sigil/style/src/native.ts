import {
  createDesignObjectCss,
  createObjectBackend,
  createRnBackend,
} from "yumcss/backends"
import type { PortableStyle, Preset } from "./index.ts"

/**
 * The React Native style backend: portable styles as the `style` object React
 * Native (and react-native-web) takes, resolved against the same preset as
 * the web. Lengths become unitless numbers. A property React Native has no
 * equivalent for (`boxShadow`, `cursor`, grid templates, gradients) throws
 * instead of being dropped.
 *
 * yumcss's React Native backend lowers CSS properties; the design vocabulary
 * also emits `border: 1px solid #…` and `paddingInline` / `paddingBlock`,
 * which it refuses, so they are split here into the React Native properties
 * first (`borderWidth` + `borderStyle` + `borderColor`, `paddingHorizontal`,
 * `paddingVertical`).
 */

/** A React Native style object: React Native property names, unitless numbers. */
export type NativeStyle = Readonly<Record<string, string | number>>

export interface NativeStyleOptions {
  /** Conditions the app decides at runtime, by name without `_`: `{ dark: () => scheme === "dark" }`. Others throw. */
  readonly conditions?: Readonly<Record<string, () => boolean>>
}

const fail = (message: string): never => {
  throw new Error(`@sigil/style/native: ${message}`)
}

const logical: Readonly<Record<string, string>> = {
  paddingInline: "paddingHorizontal",
  paddingBlock: "paddingVertical",
  marginInline: "marginHorizontal",
  marginBlock: "marginVertical",
}

/** `nativeStyle(preset)(card)` is `<View style={…} />`'s style, merged left to right. */
export const nativeStyle = <P extends Preset>(
  preset: P,
  options: NativeStyleOptions = {},
): ((...styles: ReadonlyArray<PortableStyle<P>>) => NativeStyle) => {
  const rn = createRnBackend()
  const lower = (prop: string, value: string) =>
    rn.declare(prop, value) as Record<string, unknown>
  const convert = (prop: string, value: string): Record<string, unknown> => {
    const side = logical[prop]
    if (side !== undefined) {
      const lowered = lower(prop.replace(/(Inline|Block)$/, ""), value)
      return { [side]: lowered[prop.replace(/(Inline|Block)$/, "")] }
    }
    // yumcss lets `background` through; React Native has `backgroundColor` only.
    if (prop === "background")
      fail(`background "${value}" has no React Native equivalent`)
    if (prop === "border") {
      const [width, style, color, ...rest] = value.split(" ")
      if (color === undefined || rest.length > 0)
        fail(`border "${value}" is not width, style and color`)
      return {
        ...lower("borderWidth", width!),
        ...lower("borderStyle", style!),
        ...lower("borderColor", color!),
      }
    }
    return lower(prop, value)
  }
  const css = createDesignObjectCss(
    preset,
    createObjectBackend({
      name: "sigil-native",
      convert,
      ...(options.conditions === undefined
        ? {}
        : { conditions: options.conditions }),
    }),
  )
  return (...styles) => css(...styles) as NativeStyle
}
