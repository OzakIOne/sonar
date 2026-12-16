/**
 * Read-only reactive inputs for views. App state is written by machines
 * (`sigil/machine`); views read it with `select` and `project`, and derive
 * from it here with `computed`, `watch` (side effects out) and `selector`.
 */
export {
  type Accessor,
  computed,
  onCleanup,
  selector,
  untrack,
  watch,
} from "./core.ts"
export { fromStream } from "./effect.ts"
