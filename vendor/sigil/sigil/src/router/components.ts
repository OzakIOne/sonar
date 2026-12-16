import { Cause, Context, Option, type Scope } from "effect"
import { SigilError, SIGIL_NO_ROUTER } from "../diagnostics/codes.ts"
import { type Accessor, computed, untrack, watch } from "../signal/core.ts"
import { project } from "../machine/project.ts"
import { HostEffects } from "../render/platform.ts"
import { ErrorBoundary } from "../render/scoped.ts"
import {
  type Child,
  component,
  currentContext,
  element,
  nodes,
  type Props,
  type ServiceFreeChild,
  type View,
  view,
  withRuntime,
} from "../render/view.ts"
import { type HeadKind, headOf, syncHead } from "./head.ts"
import type { Location } from "./history.ts"
import {
  type AnyRoute,
  type AnyTypedRoute,
  type FallbackChild,
  type MatchHandle,
  type ParamsInOf,
  type SearchOf,
} from "./route.ts"
import { internalsOf, type Match, Router, type RouterShape } from "./router.ts"
import { printHref, rawSearch, retainSearch } from "./url.ts"

/** How many Outlets are above: which match an Outlet renders. */
const OutletDepth = Context.Reference<number>("sigil/router/OutletDepth", {
  defaultValue: () => 0,
})

/**
 * The router for `Link` and `Outlet`. They are service-free so JSX can use
 * them (JSX cannot carry services), so they read it at build time; pages and
 * components read it typed, with `yield* Router`.
 */
const routerFor = (caller: string): RouterShape => {
  const router = Context.getOption(currentContext(caller), Router)
  if (Option.isNone(router)) throw new SigilError(SIGIL_NO_ROUTER, caller)
  return router.value
}

const nearest = <K extends "pendingComponent" | "notFoundComponent">(
  route: AnyRoute,
  key: K,
): AnyRoute["options"][K] | undefined => {
  for (let r: AnyRoute | undefined = route; r !== undefined; r = r.parent) {
    const value = r.options[key]
    if (value !== undefined) return value
  }
  return undefined
}

/** Draws one match: its component, or its pending / error / not-found state. */
/**
 * Draws the match at a depth while its key (route and own params) stays the
 * same: `current` may become another match of the same key (new loaderDeps),
 * whose data the kept page then shows.
 */
const renderMatch = (
  router: RouterShape,
  current: Accessor<Match>,
  depth: number,
): FallbackChild => {
  const shownStatus = computed(() => current().status())
  const shownPage = computed(() => current().component())
  const internal = internalsOf(router)
  return () => {
    const status = shownStatus()
    const match = untrack(current)
    /**
     * A failure: the page's `error` for a typed one; with no page, the match
     * below shows it (it failed too); else the app's fallback.
     */
    const showError = (cause: Cause.Cause<unknown>): Child => {
      const page = internal.pages.get(match.route)
      const error = Cause.findErrorOption(cause)
      if (
        page?.error !== undefined &&
        Option.isSome(error) &&
        !Cause.hasDies(cause)
      )
        return component(
          page.error as (props: {
            readonly error: unknown
            readonly cause: Cause.Cause<unknown>
            readonly reset: () => void
          }) => Child,
        )({ error: error.value, cause, reset: internal.reset })
      const below = untrack(router.matches)[depth + 1]
      if (page === undefined && below?.status.peek() === "error")
        return Outlet()
      return fallback(internal, cause)
    }
    return view(() =>
      withRuntime(
        (runtime) =>
          runtime.provide((context) =>
            Context.add(context, OutletDepth, depth + 1),
          ),
        () =>
          untrack(() => {
            if (status === "pending")
              return nodes(nearest(match.route, "pendingComponent")?.())
            if (status === "notFound") {
              const NotFoundComponent = nearest(
                match.route,
                "notFoundComponent",
              )
              return nodes(
                NotFoundComponent === undefined
                  ? "Not found"
                  : NotFoundComponent(),
              )
            }
            if (status === "error")
              return nodes(showError(match.cause.peek() ?? Cause.empty))
            return nodes(() => {
              const page = shownPage()
              return page === undefined
                ? Outlet()
                : untrack(() =>
                    component(
                      page as (handle: MatchHandle<AnyTypedRoute>) => Child,
                    )(handleOf(router, current)),
                  )
            })
          }),
      ),
    )
  }
}

/** The app's fallback for a failure no page shows: the root's `errorComponent`. */
const fallback = (
  internal: ReturnType<typeof internalsOf>,
  cause: Cause.Cause<unknown>,
): Child => {
  const ErrorComponent = internal.root.options.errorComponent
  return ErrorComponent === undefined
    ? `Error: ${String(Cause.squash(cause))}`
    : ErrorComponent({ cause, reset: internal.reset })
}

/**
 * The match at `depth`. Route fallbacks in it may read the `Router`, which is
 * always there (`routerFor` found it), so it is service-free for its callers.
 */
const MatchAt = (router: RouterShape, depth: number): ServiceFreeChild =>
  matchAt(router, depth) as ServiceFreeChild

const matchAt = (router: RouterShape, depth: number): FallbackChild => {
  const match = computed(() => router.matches()[depth])
  const key = computed(() => match()?.key)
  const shown = () => match()!
  const unmatched = computed(
    () =>
      match() === undefined &&
      router.notFound() &&
      router.matches().length === depth,
  )
  return () => {
    if (key() !== undefined) return renderMatch(router, shown, depth)
    if (!unmatched()) return null
    const parent = untrack(router.matches)[depth - 1]
    const NotFoundComponent =
      parent === undefined
        ? undefined
        : nearest(parent.route, "notFoundComponent")
    return NotFoundComponent === undefined
      ? "Not found"
      : untrack(NotFoundComponent)
  }
}

/** Renders the child match of the route that renders it. */
export const Outlet: () => View<string, never, Scope.Scope> = component(
  function Outlet(): ServiceFreeChild {
    return MatchAt(
      routerFor("Outlet"),
      Context.get(currentContext("Outlet"), OutletDepth),
    )
  },
)

/**
 * The root of a routed app: renders the matches of the `Router` service,
 * runs pages with the services `Router.layer` was given (and the renderer's
 * `HostEffects`), and keeps the
 * document's head (title, description, canonical, alternates, JSON-LD) in
 * sync with the shown matches' `meta`. It needs `Router`, so a missing one is a type error
 * at `render`.
 */
export const RouterView = (): View<string, never, Router> =>
  view(() => {
    const outer = currentContext("RouterView")
    const router = Context.getUnsafe(outer, Router)
    // Pages run on the router's runtime, with the renderer's host effects (`render` gives the browser's).
    const host = Context.getOption(outer, HostEffects)
    const internal = internalsOf(router)
    return withRuntime(
      () =>
        internal.runtime.provide((context) => {
          // A page body that dies shows the app's fallback, unless an `ErrorBoundary` is nearer.
          const routed = Context.add(
            Context.add(context, Router, router),
            ErrorBoundary,
            ({ cause }) => fallback(internal, cause),
          )
          return host._tag === "Some"
            ? Context.add(routed, HostEffects, host.value)
            : routed
        }),
      () => {
        const written = new Set<HeadKind>()
        watch(() => {
          const head = headOf(router.meta())
          if (typeof document !== "undefined") syncHead(document, head, written)
        })
        return nodes(MatchAt(router, 0))
      },
    )
  })

/** The page argument for `match`: its typed data, kept by identity while the page is mounted. */
const handleOf = (
  router: RouterShape,
  current: Accessor<Match>,
): MatchHandle<AnyTypedRoute> => ({
  data: () => current().data(),
  project: (f, options) => {
    const pick = (f ?? ((data: unknown) => data)) as (data: unknown) => unknown
    const projection = project(
      untrack(() => pick(current().data())),
      options?.key,
    )
    watch(() => {
      const picked = pick(current().data())
      untrack(() => projection.show(picked))
    })
    return projection.value as never
  },
  params: untrack(current).params,
  search: () => current().search(),
  context: () => current().context(),
  refreshing: () => current().refreshes() > 0,
  refreshError: () => current().refreshError(),
  setSearch: (fields, options) => {
    // A layout changes the search of the URL shown: printed from the deepest match, so the path stays.
    const leaf = untrack(router.matches).at(-1) ?? untrack(current)
    const search = { ...leaf.search.peek(), ...fields }
    internalsOf(router).go(
      printHref(leaf.route, {
        params: leaf.params,
        search,
        hash: untrack(router.location).hash.slice(1) || undefined,
      }),
      options,
    )
  },
})

type LinkTarget<T extends AnyTypedRoute> = {
  /**
   * The search of the link's URL: fields, or a function of the target route's
   * current search (`(search) => ({ ...search, page: 2 })`), read reactively.
   */
  readonly search?:
    Partial<SearchOf<T>> | ((current: SearchOf<T>) => Partial<SearchOf<T>>)
  readonly hash?: string
} & ([keyof ParamsInOf<T>] extends [never]
  ? { readonly params?: undefined }
  : {} extends ParamsInOf<T>
    ? {
        /** The route's params, or an accessor of them; those with a default may be left out. */
        readonly params?: ParamsInOf<T> | Accessor<ParamsInOf<T>>
      }
    : {
        /** The route's params, or an accessor of them (the href follows it). */
        readonly params: ParamsInOf<T> | Accessor<ParamsInOf<T>>
      })

export type LinkProps<T extends AnyTypedRoute> = {
  readonly to: T
  readonly children?: ServiceFreeChild
  readonly class?: string
  readonly preload?: "intent" | false
  /** `false` keeps the window's scroll where it is (it goes to the top by default). */
  readonly resetScroll?: boolean
  /**
   * Active only on its own path: `/dashboard` is not active on
   * `/dashboard/invoices`. Without it, a link is active on the paths below it.
   */
  readonly exact?: boolean
} & LinkTarget<T> &
  Omit<Props, "children" | "class" | "href">

/** Whether `location` is the page `href` links to: its path (or one below it), and its search when the link sets one. */
const isAt = (
  location: Location,
  to: AnyRoute,
  href: string,
  search: Record<string, unknown> | undefined,
  exact: boolean,
): boolean => {
  const url = new URL(href, "http://sigil.local")
  const pathname = url.pathname
  const onPath = exact
    ? location.pathname === pathname
    : location.pathname === pathname ||
      (pathname !== "/" && location.pathname.startsWith(`${pathname}/`))
  if (!onPath || search === undefined) return onPath
  const shown = to.decodeSearch(rawSearch(location.search))
  const linked = to.decodeSearch(rawSearch(url.search))
  return Object.keys(search).every(
    (key) => JSON.stringify(shown[key]) === JSON.stringify(linked[key]),
  )
}

/**
 * A typed `<a>`: prints its href from the route (following `params` and
 * `search` when they are accessors), navigates on click, preloads on hover
 * and focus after `preloadDelay` (cancelled if the pointer leaves), and marks
 * itself `data-status="active"` (`"pending"` while the navigation to it
 * loads) and `aria-current="page"`.
 */
export const Link: <T extends AnyTypedRoute>(
  props: LinkProps<T>,
) => View<"a", never, Scope.Scope> = component(function Link<
  T extends AnyTypedRoute,
>(props: LinkProps<T>): View<"a", never, Scope.Scope> {
  const router = routerFor("Link")
  const {
    to,
    params,
    search,
    hash,
    preload,
    exact,
    resetScroll,
    children,
    ...rest
  } = props as LinkProps<T> & {
    readonly params?: unknown
    readonly search?: unknown
    readonly hash?: string
  }
  const paramsOf = (): Record<string, unknown> | undefined =>
    typeof params === "function"
      ? (params as () => Record<string, unknown>)()
      : (params as Record<string, unknown> | undefined)
  const searchOf = (): Record<string, unknown> | undefined =>
    typeof search === "function"
      ? (search as (current: unknown) => Record<string, unknown>)(
          to.decodeSearch(rawSearch(router.location().search)),
        )
      : (search as Record<string, unknown> | undefined)
  const target = computed(() => {
    const fields = retainSearch(to, searchOf(), router.location().search)
    return {
      href: printHref(to, { params: paramsOf(), search: fields, hash }),
      search: fields,
    }
  })
  const href = () => target().href
  const internal = internalsOf(router)
  // `false` turns preloading off for this link; otherwise the router's `preload` default decides.
  const intent = () => {
    if (preload !== false) internal.preload(untrack(href))
  }
  const at = (location: Location | undefined, exactly: boolean) => {
    if (location === undefined) return false
    const { href, search } = target()
    return isAt(location, to, href, search, exactly)
  }
  return element("a", {
    ...rest,
    href,
    // The status follows the URL, which moves before the new page shows: "pending" while
    // the page it links to loads, "active" once shown; the old page's links lose it at once.
    "data-status": () => {
      const loading = router.pendingLocation()
      if (loading !== undefined)
        return at(loading, true)
          ? "pending"
          : at(loading, exact === true)
            ? "active"
            : undefined
      return at(router.location(), exact === true) ? "active" : undefined
    },
    "aria-current": () => (at(router.location(), true) ? "page" : undefined),
    onClick: (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return
      event.preventDefault()
      internal.go(untrack(href), { resetScroll })
    },
    onMouseEnter: intent,
    onFocus: intent,
    onTouchStart: intent,
    onMouseLeave: () => internal.cancelPreload(untrack(href)),
    children,
  })
})
