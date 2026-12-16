import { Context, Effect, Layer } from "effect"

/**
 * Where the URL lives. `History.layerBrowser` writes `window.history` for the
 * lifetime of its Scope, `History.layerMemory` is for tests and the server.
 * Each entry has a key so scroll positions can be saved per entry.
 */

export interface Location {
  readonly pathname: string
  readonly search: string
  readonly hash: string
  readonly href: string
  readonly key: string
}

export type HistoryAction = "push" | "replace" | "pop"

type Listener = (location: Location, action: HistoryAction) => void

let keys = 0
const nextKey = () => `entry-${++keys}`

const parseHref = (href: string, key: string): Location => {
  const url = new URL(href, "http://sigil.local")
  return {
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    href: `${url.pathname}${url.search}${url.hash}`,
    key,
  }
}

export class History extends Context.Service<
  History,
  {
    readonly location: () => Location
    readonly push: (href: string) => void
    readonly replace: (href: string) => void
    readonly back: () => void
    readonly listen: (listener: Listener) => () => void
  }
>()("sigil/router/History") {
  static readonly layerMemory = (initial = "/"): Layer.Layer<History> =>
    Layer.sync(History, () => {
      const entries: Array<Location> = [parseHref(initial, nextKey())]
      let index = 0
      const listeners = new Set<Listener>()
      const notify = (action: HistoryAction) => {
        for (const listener of listeners) listener(entries[index]!, action)
      }
      return History.of({
        location: () => entries[index]!,
        push: (href) => {
          entries.splice(index + 1, entries.length, parseHref(href, nextKey()))
          index++
          notify("push")
        },
        replace: (href) => {
          entries[index] = parseHref(href, entries[index]!.key)
          notify("replace")
        },
        back: () => {
          if (index === 0) return
          index--
          notify("pop")
        },
        listen: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      })
    })

  /** `window.history`; its `popstate` listener is removed when the Layer's Scope closes. */
  static readonly layerBrowser: Layer.Layer<History> = Layer.effect(
    History,
    Effect.gen(function* () {
      const read = (): Location => {
        const state = window.history.state as { key?: string } | null
        return parseHref(
          `${window.location.pathname}${window.location.search}${window.location.hash}`,
          state?.key ?? "initial",
        )
      }
      const listeners = new Set<Listener>()
      const notify = (action: HistoryAction) => {
        const location = read()
        for (const listener of listeners) listener(location, action)
      }
      const onPop = () => notify("pop")
      yield* Effect.acquireRelease(
        Effect.sync(() => window.addEventListener("popstate", onPop)),
        () => Effect.sync(() => window.removeEventListener("popstate", onPop)),
      )
      if (window.history.state === null)
        window.history.replaceState({ key: "initial" }, "")
      return History.of({
        location: read,
        push: (href) => {
          window.history.pushState({ key: nextKey() }, "", href)
          notify("push")
        },
        replace: (href) => {
          const state = window.history.state as { key?: string } | null
          window.history.replaceState(
            { key: state?.key ?? nextKey() },
            "",
            href,
          )
          notify("replace")
        },
        back: () => window.history.back(),
        listen: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      })
    }),
  )
}
