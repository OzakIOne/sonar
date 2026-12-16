import { type Cause, Data, Effect, Option, Schema, type Scope } from "effect"
import type { AsyncResult } from "effect/reactivity"
import type { ErrorProps } from "../render/errors.ts"
import type { KeyOf, Projected } from "../machine/project.ts"
import type { Accessor } from "../signal/core.ts"
import { type HrefOptions, printHref } from "./url.ts"
import type {
  Child,
  Content,
  ServicesOf as ViewServices,
  View,
} from "../render/view.ts"
import type { Location } from "./history.ts"
import type { Router } from "./router.ts"

/**
 * Routes form a tree, as in TanStack Router: a route with children is a
 * layout that renders an `<Outlet/>`, a route without a path is a pathless
 * layout, and only leaves are registered in the matcher.
 *
 * Paths use the syntax of Effect's HttpRouter (`/notes/:id`, `/files/*`)
 * because the leaves are registered in the same FindMyWay radix tree that
 * HttpRouter uses on the server.
 */

/**
 * The failure of a `beforeLoad` or `loader` that sends the user elsewhere;
 * found by its tag. Made by `Route.redirect(route, ...)`, so it always names
 * a route of the app.
 */
export class Redirect extends Data.TaggedError("Redirect")<{
  readonly route: AnyRoute
  readonly to: HrefOptions
  readonly replace: boolean
}> {
  /** The URL it sends the user to. */
  get href(): string {
    return printHref(this.route, this.to)
  }
}

/** The failure of a `beforeLoad` or `loader` that renders the nearest `notFound`; found by its tag. */
export class NotFound extends Data.TaggedError("NotFound")<{
  readonly message: string
}> {}

/**
 * Sends the user to `route` instead: `return yield* Route.redirect(loginRoute,
 * { search: { redirect: "/admin" } })`. Its params and search are typed by
 * the route, as in `href`. It replaces the history entry unless `replace` is
 * `false`.
 */
export const redirect = <T extends AnyTypedRoute>(
  route: T,
  ...[options]: HrefArgs<
    ParamsInOf<T>,
    SearchOf<T>,
    { readonly replace?: boolean }
  >
): Redirect =>
  new Redirect({
    route,
    to: {
      params: options?.params,
      search: options?.search,
      hash: options?.hash,
    },
    replace: options?.replace ?? true,
  })

export const notFound = (message = "Not found"): NotFound =>
  new NotFound({ message })

/**
 * The deferred loads of a route (its `defer` option): a record of Effects
 * the navigation does not wait for.
 */
export type DeferFields = Record<string, Effect.Effect<any, any, any>>

/** Each deferred field as the page reads it: an accessor of its `AsyncResult`. */
export type Deferred<Def> = {
  readonly [K in keyof Def]: Def[K] extends Effect.Effect<infer A, infer E, any>
    ? Accessor<AsyncResult.AsyncResult<A, E>>
    : never
}

/**
 * A route's data as the page reads it: the loader's data, plus one
 * `AsyncResult` accessor per deferred field. Without `defer`, the loader's data.
 */
export type Shown<Data, Def> = [keyof Def] extends [never]
  ? Data
  : Simplify<([Data] extends [undefined] ? {} : Data) & Deferred<Def>>

/** The data with each deferred field resolved: what the route's `schema` describes. */
export type Resolved<Data, Def> = [keyof Def] extends [never]
  ? Data
  : Simplify<
      ([Data] extends [undefined] ? {} : Data) & {
        readonly [K in keyof Def]: Def[K] extends Effect.Effect<
          infer A,
          any,
          any
        >
          ? A
          : never
      }
    >

/** The services of a route's deferred loads. */
export type DeferServices<Def> = Def[keyof Def] extends infer V
  ? V extends Effect.Effect<any, any, infer R>
    ? R
    : never
  : never

/**
 * What a route's fallbacks (its pending, error and not-found components)
 * render: views that may need services `R`, as a page's do. The `Router` is
 * there wherever they render (to show the missing path, or a link home); any
 * other service joins the route's services, which `Router.layer` requires.
 */
export type FallbackChild<R = never> = Content<
  View<string, never, R | Scope.Scope | Router> | string | number | true
>
/** A pending or not-found component: a fallback with no props. */
export type Component<R = never> = () => FallbackChild<R>

/** The services of a route's fallbacks, apart from those they always have. */
export type FallbackServices<R> = Exclude<R, Scope.Scope | Router>

/** A page that is loaded on first use (route-level code splitting). */
export interface Lazy<F> {
  readonly _tag: "Lazy"
  readonly load: () => Promise<F>
}

/** `Route.lazy(() => import("./NotePage.tsx"))`: the module's default export is the page. */
export const lazy = <F>(
  load: () => Promise<{ readonly default: F }>,
): Lazy<F> => ({
  _tag: "Lazy",
  load: () => load().then((module) => module.default),
})

type StructFields = Schema.Struct.Fields

/**
 * A search field with a default: `search: { page: Route.withDefault(Schema.Int,
 * 1) }`. A URL without it, or with a value that does not decode, reads
 * `value`; `href` leaves it out of URLs when it equals `value`.
 */
export const withDefault = <S extends Schema.Top>(
  schema: S,
  value: S["Type"],
): Schema.withDecodingDefaultTypeKey<S> =>
  schema.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(value)))

type Merge<A, B> = [keyof B] extends [never] ? A : Omit<A, keyof B> & B
type Simplify<A> = { [K in keyof A]: A[K] } & {}

/**
 * A reactivity key: a string made by a key set from `Route.keys`, so a
 * misspelt name or a wrong id type does not compile. It works with Effect's
 * `Reactivity` (`invalidate`, `mutation`) like any string key.
 */
export type ReactivityKey = string & { readonly "~sigil/ReactivityKey": true }

/**
 * The reactivity keys of an app, from their names and id types; `void` for a
 * key without id. `key("notes")` is `"notes"`, `key("note", 3)` is
 * `"note:3"`. Record keys (`{ note: [3] }`) are not expressible: Effect's
 * `Reactivity` also registers the bare name for them, which reloads every id.
 */
export const keys =
  <Shape extends Record<string, string | number | void>>() =>
  <const K extends keyof Shape & string>(
    ...args: Shape[K] extends void ? [name: K] : [name: K, id: Shape[K]]
  ): ReactivityKey =>
    (args.length === 1 ? args[0] : `${args[0]}:${args[1]}`) as ReactivityKey

export interface LoadArgs<Params, Search, Ctx> {
  readonly params: Params
  readonly search: Search
  readonly context: Ctx
  readonly preload: boolean
}

export interface RouteOptions<
  Params,
  Search,
  Deps,
  Ctx,
  Own,
  Data,
  E,
  R,
  Def = {},
  /** The services of the pending, error and not-found components, each its own so each is inferred. */
  PendingR = never,
  ErrorR = never,
  NotFoundR = never,
> {
  /** Segment relative to the parent. Omit it for a pathless layout. */
  readonly path?: string
  /** Decodes the path params of this segment; they are merged with the parent's. */
  readonly params?: StructFields
  /** Decodes this route's search params. Invalid values fall back to their default. */
  readonly search?: StructFields
  /**
   * Search fields kept from the URL shown in every link and navigation to
   * this route or one below it that does not set them: `retain: ["sortBy",
   * "filterBy"]` keeps a list's sort and filter in its rows' links. A field
   * at its default stays out of URLs. `route.href` does not read the URL
   * shown, so it keeps nothing.
   */
  readonly retain?: ReadonlyArray<keyof Search & string>
  /**
   * Picks the search params the loader depends on. They are part of the match
   * id, so a change reloads; the rest of the search never does.
   */
  readonly loaderDeps?: (args: { readonly search: Search }) => Deps
  /**
   * Runs serially, parent to child, on every navigation and preload. Its
   * result extends the context. `location` is where the navigation goes, for
   * a redirect that comes back: `Route.redirect(loginRoute, { search: {
   * redirect: location.href } })`.
   */
  readonly beforeLoad?: (
    args: LoadArgs<Params, Search, Ctx> & { readonly location: Location },
  ) => Effect.Effect<Own, E | Redirect | NotFound, R>
  /** Runs in parallel with the other matches' loaders. Its result is cached by match id. */
  readonly loader?: (
    args: LoadArgs<Params, Search, Simplify<Merge<Ctx, Own>>> & {
      readonly deps: Deps
    },
  ) => Effect.Effect<Data, E | Redirect | NotFound, R>
  /**
   * Loads the navigation does not wait for: `defer: ({ params }) => ({
   * activity: api.activity(params.id) })`. They start with the loader, with
   * the same arguments, so there is no waterfall; the page reads each field
   * beside the loader's data as an accessor of its `AsyncResult`
   * (`match.data().activity()`). A failed loader or a match that leaves
   * interrupts them. On the server, `renderPage` waits for them and sends
   * their values with the route's `schema`.
   */
  readonly defer?: (
    args: LoadArgs<Params, Search, Simplify<Merge<Ctx, Own>>> & {
      readonly deps: Deps
    },
  ) => Def
  /**
   * The Schema of the loader's data, deferred fields resolved. A route with one can send its data from
   * the server to the browser (`router.dehydrate`, `Router.layer({ state })`),
   * so the first load and single-flight writes do not run the loader again.
   */
  readonly schema?: Schema.Codec<Resolved<Data, NoInfer<Def>>, unknown>
  /**
   * The reactivity keys the loader reads, as in Effect's `Reactivity`.
   * Invalidating one (`Reactivity.invalidate`, `Reactivity.mutation`) reloads
   * the loader: a shown match gets its new data in place, any other cached
   * result is dropped so the next visit loads it. Prefer string keys
   * made with `Route.keys`: `[key("note", params.id)]`.
   */
  readonly reactivityKeys?: (args: {
    readonly params: Params
    readonly deps: Deps
  }) => ReadonlyArray<ReactivityKey>
  /** Shown when the loader takes longer than `pendingMs`. Inherited from the parent. */
  readonly pendingComponent?: Component<PendingR>
  /**
   * The root's only: the app's fallback for what no page's `error` shows. A
   * defect (a loader, beforeLoad or page body that died: a bug), or a typed
   * failure of a route whose page has no `error`. `cause` is the whole
   * `Cause`, untyped (`Cause.hasDies` for a bug); `reset` reruns the
   * navigation. A layout that wants its own fallback for its pages' defects
   * wraps its `Outlet()` in `ErrorBoundary`.
   */
  readonly errorComponent?: (props: ErrorProps) => FallbackChild<ErrorR>
  /** Shown when a `NotFound` is thrown here or below, or no child matches. */
  readonly notFoundComponent?: Component<NotFoundR>
  readonly staleTime?: number
  readonly preloadStaleTime?: number
  readonly gcTime?: number
  readonly pendingMs?: number
  readonly pendingMinMs?: number
  /**
   * The route's head entries (`title`, `description`, `canonical`,
   * `alternates`, `jsonLd`) and its `breadcrumb`. The shown matches' meta
   * make the page's head (see `Head`).
   */
  readonly meta?: (args: {
    readonly params: Params
    readonly data: Shown<NoInfer<Data>, NoInfer<Def>> | undefined
  }) => RouteMeta
}

/** Any route's options, as the router reads them. */
export type AnyRouteOptions = RouteOptions<
  any,
  any,
  any,
  any,
  any,
  any,
  any,
  any,
  any,
  any,
  any,
  any
>

/**
 * A page's head: what the server puts in the document's `<head>` and the
 * browser keeps in sync on each navigation. Made from the shown matches'
 * `meta`, root first: for `title`, `description`, `canonical` and
 * `alternates` the deepest route that defines one wins; `jsonLd` is every
 * match's entries, in order (a layout's `Organization` beside a page's
 * `Article`).
 */
export interface Head {
  /** `<title>`. */
  readonly title?: string
  /** `<meta name="description" content>`. */
  readonly description?: string
  /** `<link rel="canonical" href>`. */
  readonly canonical?: string
  /** One `<link rel="alternate" hreflang href>` each (`x-default` included). */
  readonly alternates?: ReadonlyArray<{
    readonly hreflang: string
    readonly href: string
  }>
  /** One `<script type="application/ld+json">` each, `JSON.stringify`d. */
  readonly jsonLd?: ReadonlyArray<unknown>
}

export interface RouteMeta extends Head {
  readonly breadcrumb?: string
}

export interface AnyRoute {
  readonly id: string
  readonly fullPath: string
  readonly parent: AnyRoute | undefined
  readonly depth: number
  readonly children: Array<AnyRoute>
  readonly options: AnyRouteOptions
  readonly decodeParams: (
    raw: Record<string, string | undefined>,
  ) => Option.Option<Record<string, unknown>>
  /** The URL form of decoded params, through each route's param Schemas. */
  readonly encodeParams: (
    params: Record<string, unknown>,
  ) => Record<string, unknown>
  readonly decodeSearch: (
    raw: Record<string, unknown>,
  ) => Record<string, unknown>
  readonly encodeSearch: (
    search: Record<string, unknown>,
  ) => Record<string, unknown>
}

export interface Route<
  Params,
  Search,
  Ctx,
  Data,
  E = never,
  R = never,
  /** The params `href` takes: those with a default (an optional `:param?`) may be left out. */
  ParamsIn = Params,
> extends AnyRoute {
  readonly "~types": {
    readonly params: Params
    readonly paramsIn: ParamsIn
    readonly search: Search
    readonly context: Ctx
    readonly data: Data
    readonly error: E
    readonly services: R
  }
  /** Prints the URL of this route. Search values equal to their default are left out. */
  readonly href: (...args: HrefArgs<ParamsIn, Search>) => string
}

/**
 * What a page receives: the typed data of its own route. A match keeps its
 * identity while its id is the same, so these accessors stay valid while the
 * page is mounted. To give it to a child component, pass it as a prop.
 */
export interface MatchHandle<T extends AnyTypedRoute> {
  /** @internal The route it is a match of: one route's match is not another's. */
  readonly "~route"?: T
  readonly data: Accessor<DataOf<T>>
  readonly params: ParamsOf<T>
  readonly search: Accessor<SearchOf<T>>
  readonly context: Accessor<ContextOf<T>>
  /**
   * The loader data as a read-only projection, like a machine handle's
   * `project`: a property read subscribes to that property alone, and arrays
   * are matched by `id`, so a keyed `For` over loader rows updates a renamed
   * row in place. `f` picks part of the data (all of it by default); call it
   * in the page body. `match.project((data) => data.rows)`.
   */
  readonly project: <A = DataOf<T>>(
    f?: (data: DataOf<T>) => A,
    options?: { readonly key?: KeyOf },
  ) => Accessor<Projected<A>>
  /** True while the loader reloads in the background; `data` stays the previous value. */
  readonly refreshing: Accessor<boolean>
  /** Why the last background reload failed, until one succeeds; `data` is the previous value. */
  readonly refreshError: Accessor<Cause.Cause<unknown> | undefined>
  /**
   * Navigates to the same route with `fields` changed and the rest of the
   * search kept: `match.setSearch({ q, page: 1 }, { replace: true })`.
   */
  readonly setSearch: (
    fields: Partial<SearchOf<T>>,
    options?: {
      readonly replace?: boolean
      /** `false` keeps the window's scroll where it is. */
      readonly resetScroll?: boolean
    },
  ) => void
}

/** The typed failures of a route's loaders and beforeLoads, its parents' included; redirects and not found apart. */
export type RouteError<T> = Exclude<ErrorOf<T>, Redirect | NotFound>

/**
 * What a page's `error` receives: the typed failure of its route's (or a
 * parent's) `loader` or `beforeLoad`, its `Cause`, and `reset`, which reruns
 * the navigation.
 */
export interface PageErrorProps<T extends AnyTypedRoute> {
  readonly error: RouteError<T>
  readonly cause: Cause.Cause<RouteError<T>>
  readonly reset: () => void
}

/** A page's `error`: a view of the typed failure, or an Effect (its services) that builds one. */
export type PageError<T extends AnyTypedRoute> = (
  props: PageErrorProps<T>,
) => Child | Effect.Effect<Child, never, any>

/** What a page is given beside its body. */
export interface PageOptions<Err> {
  /**
   * Shown in place of the page when its route's (or a parent's) `loader` or
   * `beforeLoad` fails with a typed error, typed by the route:
   * `error: ({ error, reset }) => …`. Defects go to the root's
   * `errorComponent` (or an `ErrorBoundary` around a layout's `Outlet()`).
   */
  readonly error?: Err
}

/** A page body: a view, or an Effect (its services) that builds one. */
export type PageComponent<T extends AnyTypedRoute> = (
  match: MatchHandle<T>,
) => Child | Effect.Effect<Child, never, any>

/** A page of some route, as the router stores it. */
export type AnyPageComponent = PageComponent<AnyTypedRoute>

/** The services a page body needs. */
export type PageServices<F> = F extends (match: any) => infer Out
  ? Out extends Effect.Effect<infer V, never, infer R>
    ? ViewServices<V> | R | Scope.Scope
    : ViewServices<Out>
  : never

/**
 * A route paired with what it renders. `Router.layer({ pages })` takes one per
 * route and requires the services of every page and every loader, so a
 * missing service is a type error.
 */
export interface Page<out R> {
  readonly _tag: "Page"
  readonly route: AnyRoute
  readonly component: PageComponent<any> | Lazy<PageComponent<any>>
  readonly error: PageError<any> | undefined
  readonly "~services"?: () => R
}

/**
 * The page of `route`. The body gets the route's match, so a page can only
 * read its own route's data: `Route.page(noteRoute, (match) => h.h1(() =>
 * match.data().title))`, or a lazily loaded module whose default export has
 * that shape: `Route.page(noteRoute, Route.lazy(() => import("./NotePage.ts")))`.
 * `error` shows its route's typed failures: `Route.page(noteRoute, NotePage,
 * { error: ({ error }) => h.p(error.message) })`.
 */
export const page: {
  <T extends AnyTypedRoute, F extends PageComponent<T>>(
    route: T,
    component: F | Lazy<F>,
  ): Page<PageServices<F> | ServicesOf<T>>
  <
    T extends AnyTypedRoute,
    F extends PageComponent<T>,
    Err extends PageError<T>,
  >(
    route: T,
    component: F | Lazy<F>,
    options: PageOptions<Err>,
  ): Page<PageServices<F> | PageServices<Err> | ServicesOf<T>>
} = (
  route: AnyRoute,
  component: PageComponent<any> | Lazy<PageComponent<any>>,
  options?: PageOptions<PageError<any>>,
): Page<never> => ({
  _tag: "Page",
  route,
  component,
  error: options?.error,
})

type IsEmpty<A> = [keyof A] extends [never] ? true : false

/**
 * Where a URL of a route goes: its params (required when it has any), search
 * and hash, plus `Extra` (`replace` for a navigation).
 */
export type HrefArgs<Params, Search, Extra = {}> =
  IsEmpty<Params> extends true
    ? [
        options?: {
          readonly params?: undefined
          readonly search?: Partial<Search> | undefined
          readonly hash?: string | undefined
        } & Extra,
      ]
    : {} extends Params
      ? [
          options?: {
            readonly params?: Params | undefined
            readonly search?: Partial<Search> | undefined
            readonly hash?: string | undefined
          } & Extra,
        ]
      : [
          options: {
            readonly params: Params
            readonly search?: Partial<Search> | undefined
            readonly hash?: string | undefined
          } & Extra,
        ]

/**
 * A URL read by `router.parse(href)`: the route it matches, its decoded params
 * and search, and its hash. Navigate to it with `router.navigate(parsed.route,
 * parsed)`.
 */
export interface Parsed<T extends AnyTypedRoute = AnyTypedRoute> {
  readonly route: T
  readonly params: ParamsOf<T>
  readonly search: SearchOf<T>
  readonly hash: string | undefined
}

export type AnyTypedRoute = Route<any, any, any, any, any, any>
/** What a route carries, read from `~types` (inferring `Route<infer P, …>` would mix `params` with `paramsIn`). */
export type ParamsOf<T> = T extends AnyTypedRoute
  ? T["~types"]["params"]
  : never
/** The params a URL of `T` is printed from: a param with a default is optional. */
export type ParamsInOf<T> = T extends AnyTypedRoute
  ? T["~types"]["paramsIn"]
  : never
export type SearchOf<T> = T extends AnyTypedRoute
  ? T["~types"]["search"]
  : never
export type DataOf<T> = T extends AnyTypedRoute ? T["~types"]["data"] : never
export type ContextOf<T> = T extends AnyTypedRoute
  ? T["~types"]["context"]
  : never
export type ServicesOf<T> = T extends AnyTypedRoute
  ? T["~types"]["services"]
  : never
export type ErrorOf<T> = T extends AnyTypedRoute ? T["~types"]["error"] : never

const joinPath = (parent: string, segment: string | undefined): string => {
  if (segment === undefined || segment === "" || segment === "/")
    return parent === "" ? "/" : parent
  const base = parent === "/" ? "" : parent
  return `${base}/${segment.replace(/^\/+/, "")}`.replace(/\/+$/, "") || "/"
}

const makeSearchCodec = (fields: StructFields | undefined) => {
  if (fields === undefined) {
    return {
      decode: () => ({}),
      encode: () => ({}),
    }
  }
  const perField = Object.entries(fields).map(([key, schema]) => {
    const struct = Schema.Struct({ [key]: schema }) as unknown as Schema.Codec<
      Record<string, unknown>,
      Record<string, unknown>
    >
    const decode = Schema.decodeUnknownOption(struct)
    const encode = Schema.encodeUnknownOption(struct)
    const fallback = decode({})
    const encodedDefault = Option.flatMap(fallback, encode)
    return { key, decode, encode, fallback, encodedDefault }
  })
  return {
    decode: (raw: Record<string, unknown>) => {
      const out: Record<string, unknown> = {}
      for (const { key, decode, fallback } of perField) {
        const decoded = key in raw ? decode({ [key]: raw[key] }) : Option.none()
        const value = Option.isSome(decoded) ? decoded : fallback
        if (Option.isSome(value) && key in value.value)
          out[key] = value.value[key]
      }
      return out
    },
    encode: (search: Record<string, unknown>) => {
      const out: Record<string, unknown> = {}
      for (const { key, encode, encodedDefault } of perField) {
        if (search[key] === undefined) continue
        const encoded = encode({ [key]: search[key] })
        if (Option.isNone(encoded) || !(key in encoded.value)) continue
        const value = encoded.value[key]
        const defaultValue = Option.isSome(encodedDefault)
          ? encodedDefault.value[key]
          : undefined
        if (
          defaultValue !== undefined &&
          JSON.stringify(defaultValue) === JSON.stringify(value)
        )
          continue
        out[key] = value
      }
      return out
    },
  }
}

/** The indices leading to `route`'s children: `"0.2."` for the third child's children of the first. */
const positionOf = (route: AnyRoute): string =>
  route.parent === undefined
    ? ""
    : `${positionOf(route.parent)}${route.parent.children.indexOf(route)}.`

const build = (
  parent: AnyRoute | undefined,
  options: AnyRouteOptions,
  id: string | undefined,
): AnyRoute => {
  const fullPath =
    parent === undefined ? "/" : joinPath(parent.fullPath, options.path)
  const paramsCodec =
    options.params === undefined
      ? undefined
      : (Schema.Struct(options.params) as unknown as Schema.Codec<
          Record<string, unknown>,
          Record<string, unknown>
        >)
  const ownParams =
    paramsCodec === undefined
      ? undefined
      : Schema.decodeUnknownOption(paramsCodec)
  const encodeOwnParams =
    paramsCodec === undefined
      ? undefined
      : Schema.encodeUnknownOption(paramsCodec)
  const search = makeSearchCodec(options.search)
  const route: AnyRoute & { href: (options?: HrefOptions) => string } = {
    // Its place in the tree, so the server's and the browser's ids agree
    // whatever else the process built (server state is keyed by it).
    id:
      id ??
      (parent === undefined
        ? "__root__"
        : `${fullPath}#${positionOf(parent)}${parent.children.length}`),
    fullPath,
    parent,
    depth: parent === undefined ? 0 : parent.depth + 1,
    children: [],
    options,
    decodeParams: (raw) => {
      const inherited =
        parent === undefined ? Option.some({}) : parent.decodeParams(raw)
      if (Option.isNone(inherited)) return inherited
      if (ownParams === undefined) return inherited
      // A missing optional param is absent from `raw`, so its Schema's default applies.
      const own = ownParams(raw)
      return Option.map(own, (value) => ({ ...inherited.value, ...value }))
    },
    encodeParams: (params) => {
      const inherited =
        parent === undefined ? params : parent.encodeParams(params)
      if (encodeOwnParams === undefined) return inherited
      const own = encodeOwnParams(
        Object.keys(params).length === 0 && ownParams !== undefined
          ? Option.getOrElse(ownParams({}), () => params)
          : params,
      )
      return Option.isSome(own) ? { ...inherited, ...own.value } : inherited
    },
    decodeSearch: (raw) => ({
      ...parent?.decodeSearch(raw),
      ...search.decode(raw),
    }),
    encodeSearch: (value) => ({
      ...parent?.encodeSearch(value),
      ...search.encode(value),
    }),
    href: (hrefOptions) => printHref(route, hrefOptions),
  }
  parent?.children.push(route)
  return route
}

type FieldsType<F> = F extends StructFields ? Schema.Struct<F>["Type"] : {}

/** Whether a field has a decoding default (`Route.withDefault`): it may be left out of a URL. */
type Defaulted<S> =
  S extends Schema.withDecodingDefaultTypeKey<any, any> ? true : false

/** The params of fields `F` as `href` takes them: fields with a default are optional. */
type FieldsInput<F> = F extends StructFields
  ? Simplify<
      {
        readonly [
          K in keyof F as Defaulted<F[K]> extends true ? never : K
        ]: F[K]["Type"]
      } & {
        readonly [
          K in keyof F as Defaulted<F[K]> extends true ? K : never
        ]?: F[K]["Type"]
      }
    >
  : {}

/** The root route: the app shell. Its context is what `Router.layer` is given. */
export const root = <
  Ctx = {},
  const SF extends StructFields = {},
  Deps = undefined,
  Own = {},
  Data = undefined,
  E = never,
  R = never,
  Def extends DeferFields = {},
  PendingR = never,
  ErrorR = never,
  NotFoundR = never,
>(
  options: Omit<
    RouteOptions<
      {},
      FieldsType<SF>,
      Deps,
      Ctx,
      Own,
      Data,
      E,
      R,
      Def,
      PendingR,
      ErrorR,
      NotFoundR
    >,
    "path" | "params" | "search"
  > & {
    readonly search?: SF
  } = {},
): Route<
  {},
  FieldsType<SF>,
  Simplify<Merge<Ctx, Own>>,
  Shown<Data, Def>,
  E,
  R | DeferServices<Def> | FallbackServices<PendingR | ErrorR | NotFoundR>
> => build(undefined, options as AnyRouteOptions, "__root__") as never

/** A child route. Params, search and context accumulate from the parent. */
export const make = <
  P extends AnyTypedRoute,
  const PF extends StructFields = {},
  const SF extends StructFields = {},
  Deps = undefined,
  Own = {},
  Data = undefined,
  E = never,
  R = never,
  Def extends DeferFields = {},
  PendingR = never,
  NotFoundR = never,
>(
  parent: P,
  options: Omit<
    RouteOptions<
      Simplify<ParamsOf<P> & FieldsType<PF>>,
      Simplify<SearchOf<P> & FieldsType<SF>>,
      Deps,
      ContextOf<P>,
      Own,
      Data,
      E,
      R,
      Def,
      PendingR,
      never,
      NotFoundR
    >,
    "params" | "search" | "errorComponent"
  > & { readonly params?: PF; readonly search?: SF; readonly id?: string },
): Route<
  Simplify<ParamsOf<P> & FieldsType<PF>>,
  Simplify<SearchOf<P> & FieldsType<SF>>,
  Simplify<Merge<ContextOf<P>, Own>>,
  Shown<Data, Def>,
  E | ErrorOf<P>,
  | R
  | ServicesOf<P>
  | DeferServices<Def>
  | FallbackServices<PendingR | NotFoundR>,
  Simplify<ParamsInOf<P> & FieldsInput<PF>>
> => build(parent, options as unknown as AnyRouteOptions, options.id) as never
