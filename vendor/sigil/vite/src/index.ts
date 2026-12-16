import type { Css, Preset } from "@sigil/style"
import type { CssFn } from "yumcss/css"
import { yumcssExtractVite } from "yumcss/vite"
import { mergeConfig, type Plugin, type UserConfig } from "vite"
import { hmrPlugin } from "./hmr.ts"
import { serverPlugin, type ServerOptions } from "./server.ts"

export type { ServerOptions } from "./server.ts"

/** How many entries a build input names: one for none (`index.html`) or a string. */
const entries = (input: unknown): number =>
  Array.isArray(input)
    ? input.length
    : typeof input === "object" && input !== null
      ? Object.keys(input).length
      : 1

const core = (): Plugin => {
  // The app's own build input, read before the environments are configured.
  let input: unknown
  return {
    name: "sigil",
    config: (config) => {
      input =
        config.build?.rolldownOptions?.input ??
        config.build?.rollupOptions?.input
      const jsx: UserConfig =
        config.oxc === false || config.oxc?.jsx !== undefined
          ? {}
          : {
              oxc: {
                jsx: { runtime: "automatic", importSource: "@sigil/jsx" },
              },
            }
      return mergeConfig(jsx, {
        resolve: { dedupe: ["effect"] },
      })
    },
    // The browser build keeps everything the page loads first in the entry chunk. Left alone, Rolldown moves
    // the code the entry shares with its `Route.lazy` pages (Effect, sigil) into a common chunk of its own: the
    // first page then loads two or three files tied by an import list of hundreds of names, gzipped apart,
    // which is more than one eager bundle holding every page (examples/notes/test/route-chunks.test.ts).
    // One entry only: the group gathers every entry's first modules, so with several pages each would run
    // all of them (scripts/build-anywhere.ts builds a two-page app).
    configEnvironment: (name, config) => {
      const output = config.build?.rolldownOptions?.output
      if (
        name !== "client" ||
        Array.isArray(output) ||
        output?.codeSplitting !== undefined ||
        entries(config.build?.rolldownOptions?.input ?? input) > 1
      )
        return undefined
      return {
        build: {
          rolldownOptions: {
            output: {
              codeSplitting: { groups: [{ name: "app", tags: ["$initial"] }] },
            },
          },
        },
      }
    },
  }
}

/**
 * The build step of a css instance: every static `css.class({ … })` imported
 * from a module named `css` or `design` (`./design.ts`, `@acme/design`)
 * becomes a class string literal, and the atomic rules are served as one
 * stylesheet (`yumcss:css`), added to the page without an import.
 */
const stylePlugin = <P extends Preset>(css: Css<P>): Plugin =>
  // `createCss` returns yumcss's own function, which carries the preset the extractor reads.
  yumcssExtractVite(css as unknown as CssFn<never>)

/**
 * The Vite setup every sigil app needs, in one place:
 *
 * - one copy of `effect`, or services and schemas from two copies stop matching;
 * - JSX compiled for `@sigil/jsx`, unless the app chose another runtime;
 * - with `style`, the app's css instance (`createCss(preset)` from
 *   `@sigil/style`): every static `css.class({ … })` becomes a class string
 *   and the atomic rules one stylesheet, added to the page without an import;
 * - with `server`, the app's server entry (`"./src/server.ts"`, whose
 *   `export default` is a Layer of `HttpRouter` routes) answers page requests
 *   in `vite dev` and `vite preview`, and `vite build` builds it next to the
 *   client: `node dist/server/index.js` serves the app; with
 *   `{ entry, handler: "web" }`, `dist/server/index.js` is a Web Fetch
 *   handler, `export default { fetch }`, for Workers (`./server.ts`);
 * - in `vite dev`, hot updates: an edited component (or its machine) is
 *   rebuilt in place, its actors keep their state and the page its route
 *   data (`./hmr.ts`).
 *
 * Route code splitting needs nothing here: `Route.lazy(() => import(...))`
 * makes a chunk, and the router fetches it on hover with the route's data.
 */
export const sigil = <P extends Preset>(
  options: {
    readonly style?: Css<P>
    /** The server entry: its path (a Node server), or `{ entry, handler }`. */
    readonly server?: string | ServerOptions
  } = {},
): Array<Plugin> => [
  core(),
  hmrPlugin(),
  ...(options.style === undefined ? [] : [stylePlugin(options.style)]),
  ...(options.server === undefined
    ? []
    : [
        serverPlugin(
          typeof options.server === "string"
            ? { entry: options.server }
            : options.server,
        ),
      ]),
]
