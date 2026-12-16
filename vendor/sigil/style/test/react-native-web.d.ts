// react-native-web ships no types; these are the two components the tests render.
declare module "react-native-web" {
  import type { ComponentType, ReactNode } from "react"
  export const View: ComponentType<{
    readonly style?: object
    readonly testID?: string
    readonly children?: ReactNode
  }>
  export const Text: ComponentType<{
    readonly style?: object
    readonly testID?: string
    readonly children?: ReactNode
  }>
}
