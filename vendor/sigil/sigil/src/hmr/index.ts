/**
 * Hot updates for `vite dev`: what `@sigil/vite` writes into an app's
 * modules (`hot` around each component, `update` when Vite runs the module
 * again). Not for apps to import.
 */
export { hot, registry, update, type Registry } from "./hmr.ts"
