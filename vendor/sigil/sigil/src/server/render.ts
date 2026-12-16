import {
  Context,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Queue,
  Schema,
  Scope,
  Stream,
} from "effect"
import { HttpServerResponse } from "effect/http"
import { AsyncResult, Reactivity } from "effect/reactivity"
import {
  SIGIL_DATA_NOT_SENT,
  SIGIL_NO_APP_MARKER,
  SigilError,
} from "../diagnostics/codes.ts"
import { diagnose } from "../diagnostics/index.ts"
import { RouterView } from "../router/components.ts"
import { History, type Location } from "../router/history.ts"
import {
  type HeadKind,
  type HeadTag,
  headKinds,
  headOf,
  isKind,
  tagsOf,
} from "../router/head.ts"
import type { Head, Page } from "../router/route.ts"
import {
  type PagesServices,
  Router,
  type RouterOptions,
  type RouterShape,
  type RouterState,
  dataSchema,
  fieldsOf,
  internalsOf,
  ServerRender,
  stateId,
} from "../router/router.ts"
import { renderToString } from "../tree/host.ts"
import { CapturedKeys, Live } from "./live.ts"
import {
  bootstrap,
  chunk,
  liveTree,
  settle as settleField,
  type Streamed,
} from "./stream.ts"

/**
 * Server rendering of a routed app: the router runs the navigation of the
 * request's URL as it would in the browser, then the page is rendered to
 * HTML with the state the browser starts from (`start` hydrates it), so the
 * first load runs no loader twice; later navigations stay in the browser.
 * The server shows no pending UI: a navigation waits for its loaders.
 * Time is the Effect `Clock`: under `TestClock`, a loader that sleeps waits
 * until the test moves the clock (a scene's server render, or
 * `TestClock.adjust`).
 */

export interface Rendered {
  /** 200, 302 for a redirect, 404 when nothing or a `NotFound` matched, 500 when a loader failed. */
  readonly status: number
  /** Where a redirect goes. */
  readonly location: string | undefined
  /** The body of the app's container; empty for a redirect. */
  readonly html: string
  /** The page's head, from the shown matches' `meta` (empty for a redirect). */
  readonly head: Head
  readonly state: RouterState
}

const toLocation = (href: string): Location => {
  const url = new URL(href, "http://sigil.local")
  return {
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    href: `${url.pathname}${url.search}${url.hash}`,
    key: "server",
  }
}

export type ServerServices<Pages extends ReadonlyArray<Page<unknown>>> =
  Exclude<PagesServices<Pages>, Scope.Scope | Router> | Reactivity.Reactivity

/**
 * The router at `href` once its navigation is done, or the redirect its
 * navigation asked for: on the server a redirect is a response, not a second
 * navigation.
 */
const settle = <const Pages extends ReadonlyArray<Page<unknown>>>(
  href: string,
  options: RouterOptions<Pages>,
): Effect.Effect<
  { readonly router: RouterShape; readonly redirect: string | undefined },
  never,
  ServerServices<Pages> | Scope.Scope
> =>
  Effect.gen(function* () {
    const redirected = yield* Deferred.make<string>()
    const location = toLocation(href)
    const go = (to: string) =>
      Deferred.doneUnsafe(redirected, Effect.succeed(to))
    const history = History.of({
      location: () => location,
      push: go,
      replace: go,
      back: () => {},
      listen: () => () => {},
    })
    const router = Context.get(
      yield* Layer.build(Router.layer(options)).pipe(
        Effect.provideService(History, history),
        Effect.provideService(ServerRender, true),
      ),
      Router,
    )
    const redirect = yield* Effect.raceFirst(
      Effect.as(router.settled, undefined),
      Deferred.await(redirected),
    )
    return { router, redirect }
  })

/** The HTTP status of a settled navigation. */
const statusOf = (router: RouterShape): number => {
  if (router.notFound()) return 404
  const statuses = router.matches().map((match) => match.status.peek())
  if (statuses.includes("notFound")) return 404
  if (statuses.includes("error")) return 500
  return 200
}

/** The live channel's id before the loaders run, when `Live` is provided. */
const liveId: Effect.Effect<string | undefined> = Effect.flatMap(
  Effect.serviceOption(Live),
  (live) => (Option.isSome(live) ? live.value.lastEventId : Effect.undefined),
)

/**
 * The state the browser's router starts from: the loader results of the
 * shown matches whose route has a `schema`, each encoded with it, and the
 * deferred fields that have not succeeded yet, which a streamed page sends
 * later (`pending` in the state; the route's `schema` must be a struct for
 * its fields to be sent one by one). Synchronous: no deferred field settles
 * between it and the HTML taken in the same step. `unsent` are the routes
 * whose data is not sent, for `SIGIL_DATA_NOT_SENT`.
 */
const dehydrate = (router: RouterShape) => {
  const matches: Array<RouterState["matches"][number]> = []
  const streamed: Array<Streamed> = []
  const unsent: Array<string> = []
  for (const match of router.matches()) {
    const schema = match.route.options.schema
    if (match.status.peek() !== "success") continue
    const shown = match.data.peek()
    if (schema === undefined) {
      if (shown !== undefined) unsent.push(`route "${match.route.fullPath}"`)
      continue
    }
    const fields = fieldsOf(shown)
    const values: Record<string, unknown> = { ...(shown as object) }
    const pending: Array<string> = []
    for (const [key, field] of fields ?? []) {
      const result = field.cell.peek()
      if (AsyncResult.isSuccess(result)) values[key] = result.value
      else {
        delete values[key]
        pending.push(key)
      }
    }
    const encodeWith = dataSchema(schema, pending)
    if (encodeWith === undefined) {
      unsent.push(
        `route "${match.route.fullPath}" (its deferred fields need a struct \`schema\`)`,
      )
      continue
    }
    const data = Schema.encodeUnknownSync(Schema.toCodecJson(encodeWith))(
      fields === undefined ? shown : values,
    ) as Schema.Json
    matches.push(
      fields === undefined
        ? { id: match.id, data }
        : pending.length === 0
          ? { id: match.id, data, deferred: [...fields.keys()] }
          : { id: match.id, data, deferred: [...fields.keys()], pending },
    )
    for (const key of pending)
      streamed.push({ id: match.id, key, schema, field: fields!.get(key)! })
  }
  return { matches, streamed, unsent }
}

/** `SIGIL_DATA_NOT_SENT` for each route whose data the state leaves out. */
const warnUnsent = (unsent: ReadonlyArray<string>, href: string) =>
  Effect.forEach(
    unsent,
    (route) =>
      diagnose(SIGIL_DATA_NOT_SENT, { where: `${route}, rendered at ${href}` }),
    { discard: true },
  )

/**
 * Renders the app at `href` as data, once every deferred field has settled:
 * the status, the HTML of `RouterView()`, the head, and the state to embed
 * with `stateScript`. With `Live` provided, the state carries the live
 * channel's id from before the loaders ran, so a page that follows from it
 * misses no write. A page request is answered by `renderDocument`, which
 * streams instead.
 */
export const renderPage = <const Pages extends ReadonlyArray<Page<unknown>>>(
  href: string,
  options: RouterOptions<Pages>,
): Effect.Effect<Rendered, never, ServerServices<Pages>> =>
  Effect.scoped(
    Effect.gen(function* () {
      const live = yield* liveId
      const { router, redirect } = yield* settle(href, options)
      if (redirect !== undefined)
        return {
          status: 302,
          location: redirect,
          html: "",
          head: {},
          state: { matches: [], keys: [] },
        }
      yield* internalsOf(router).awaitDeferred
      // `RouterView()` with the router as a service: the view `start` hydrates.
      const html = yield* renderToString(RouterView()).pipe(
        Effect.provideService(Router, router),
      )
      const { matches, unsent } = dehydrate(router)
      yield* warnUnsent(unsent, href)
      return {
        status: statusOf(router),
        location: undefined,
        html,
        head: headOf(router.meta()),
        state:
          live === undefined
            ? { matches, keys: [] }
            : { matches, keys: [], live },
      }
    }),
  ) as Effect.Effect<Rendered, never, ServerServices<Pages>>

/** The state as a script element for the page's HTML; the browser's router starts from it. */
export const stateScript = (state: RouterState): string =>
  `<script type="application/json" id="${stateId}">${JSON.stringify(
    state,
  ).replace(/</g, "\\u003c")}</script>`

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

const escapeAttribute = (text: string) =>
  escapeText(text).replace(/"/g, "&quot;")

const printTag = (tag: HeadTag): string =>
  `<${tag.name}${tag.attributes
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join("")}>${tag.name === "script" ? `${tag.text ?? ""}</script>` : ""}`

/** A `<meta>` or `<link>` tag, or a `<script>` with its content. */
const headTag = /<(meta|link)\b[^>]*>|<script\b[^>]*>[\s\S]*?<\/script>/gi

/** The attributes of a tag's opening, by lower-case name. */
const attributesOf = (tag: string): Map<string, string> => {
  const opening = tag.slice(0, tag.indexOf(">"))
  const attributes = new Map<string, string>()
  for (const [, name, double, single, bare] of opening.matchAll(
    /\s([^\s="'>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g,
  ))
    attributes.set(name!.toLowerCase(), double ?? single ?? bare ?? "")
  return attributes
}

/**
 * `template` with one kind of head tags in place of its own: the first one
 * it has is replaced, the others removed; with none, they go before
 * `</head>`.
 */
const withTags = (template: string, kind: HeadKind, tags: string): string => {
  let placed = false
  const replaced = template.replace(headTag, (tag) => {
    const name = /^<(\w+)/.exec(tag)![1]!.toLowerCase()
    const attributes = attributesOf(tag)
    if (!isKind(kind, name, (attribute) => attributes.get(attribute)))
      return tag
    if (placed) return ""
    placed = true
    return tags
  })
  if (placed) return replaced
  return template.includes("</head>")
    ? template.replace("</head>", () => `${tags}</head>`)
    : tags + template
}

/**
 * `template` with `head`: its `<title>` and, for each kind the head defines
 * (description, canonical, alternates, JSON-LD), its tags in place of the
 * template's. Attribute values are escaped, and `<` in JSON-LD, so a value
 * cannot end its tag.
 */
const withHead = (template: string, head: Head): string => {
  let out = template
  if (head.title !== undefined) {
    const tag = `<title>${escapeText(head.title)}</title>`
    const titled = /<title>[\s\S]*?<\/title>/
    // Functions as replacements, so `$&` in the title stays as it is.
    out = titled.test(out)
      ? out.replace(titled, () => tag)
      : out.includes("</head>")
        ? out.replace("</head>", () => `${tag}</head>`)
        : tag + out
  }
  for (const kind of headKinds) {
    const tags = tagsOf(head, kind)
    if (tags !== undefined)
      out = withTags(out, kind, tags.map(printTag).join(""))
  }
  return out
}

/** A module script with a `src` (an entry such as Vite's), with what follows it on its line. */
const moduleScript = /<script\b([^>]*)>\s*<\/script>[^\S\n]*\n?/g

/**
 * `template` around the page: what goes before its HTML (with the page's
 * head, `withHead`), what goes after it up to `</body>`, where the streamed chunks
 * go, and the rest. Its module scripts with a `src` go at the end of `after`,
 * `async`: the app's code runs once it has loaded, after the page's HTML,
 * while the rest of the page streams (deferred, it would wait for the end).
 */
const partsOf = (
  template: string,
  head: Head,
): {
  readonly before: string
  readonly after: string
  readonly end: string
} => {
  const scripts: Array<string> = []
  const moved = withHead(template, head).replace(
    moduleScript,
    (tag, attributes: string) => {
      if (
        !/\btype=["']?module\b/.test(attributes) ||
        !/\bsrc=/.test(attributes)
      )
        return tag
      scripts.push(
        /\basync\b/.test(attributes)
          ? `<script${attributes}></script>`
          : `<script${attributes} async></script>`,
      )
      return ""
    },
  )
  const marker = moved.indexOf("<!--app-->")
  const before = moved.slice(0, marker)
  const rest = moved.slice(marker + "<!--app-->".length)
  const body = rest.lastIndexOf("</body>")
  const after = body < 0 ? rest : rest.slice(0, body)
  return {
    before,
    after: after + scripts.join(""),
    end: body < 0 ? "" : rest.slice(body),
  }
}

/**
 * The response to a page request, streamed: the app rendered at `href`
 * inside `template`, the app's `index.html`. The navigation settles first, so
 * a redirect (302), a URL nothing matches or a `NotFound` (404) and a failed
 * loader (500) are decided before the first byte. Then the first chunk goes
 * out: the template up to `</body>` with the page's head (the shown matches'
 * `meta`: title, description, canonical, alternates, JSON-LD; escaped) in
 * place of the template's tags of the same kind, the page's HTML at the `<!--app-->` marker (inside the app's
 * container) drawn with what has loaded (each deferred field still loading
 * shows its pending view), and the state the browser starts from. Each
 * deferred field (a route's `defer`) follows as it settles: its value encoded
 * with the route's `schema`, and the HTML of what it changed, which an inline
 * script puts in the page until `start` hydrates it; then `</body>`.
 *
 * The page lives in the Scope of the request (`HttpRouter` routes provide
 * it): a client that disconnects interrupts the deferred loads still running.
 * With `@sigil/vite`'s `server` option, `template` is `virtual:sigil/template`
 * (Vite's `index.html`, with its asset tags).
 */
export const renderDocument = <
  const Pages extends ReadonlyArray<Page<unknown>>,
>(
  href: string,
  options: RouterOptions<Pages> & { readonly template: string },
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  ServerServices<Pages> | Scope.Scope
> =>
  Effect.gen(function* () {
    if (!options.template.includes("<!--app-->"))
      throw new SigilError(SIGIL_NO_APP_MARKER, `renderDocument at ${href}`)
    const live = yield* liveId
    const { router, redirect } = yield* settle(href, options)
    if (redirect !== undefined)
      return HttpServerResponse.redirect(redirect, { status: 302 })
    const page = yield* liveTree(router)
    // The HTML and the state in one step: they show the same fields settled.
    const { html, matches, streamed, unsent } = yield* Effect.sync(() => ({
      html: page.html(),
      ...dehydrate(router),
    }))
    yield* warnUnsent(unsent, href)
    const state: RouterState =
      live === undefined ? { matches, keys: [] } : { matches, keys: [], live }
    const parts = partsOf(options.template, headOf(router.meta()))
    let swaps = 0
    const next = () => ++swaps
    // A field that failed before the page was drawn: the page shows its
    // failure, and `start` gets it before it hydrates.
    const failed = streamed.filter(
      (each) => !AsyncResult.isInitial(each.field.cell.peek()),
    )
    const body = Stream.callback<string>((queue) =>
      Effect.gen(function* () {
        yield* Queue.offer(
          queue,
          parts.before +
            html +
            stateScript(state) +
            bootstrap +
            (failed.length === 0
              ? ""
              : chunk([], failed.map(settleField), next)) +
            parts.after,
        )
        let waiting = streamed.filter(
          (each) => !failed.includes(each) && each.field.fiber !== undefined,
        )
        while (waiting.length > 0) {
          yield* Effect.raceAll(
            waiting.map((each) => Fiber.await(each.field.fiber!)),
          )
          const done = waiting.filter(
            (each) => each.field.fiber!.pollUnsafe() !== undefined,
          )
          waiting = waiting.filter((each) => !done.includes(each))
          // A field interrupted before it settled sends nothing.
          const settled = done
            .filter((each) => !AsyncResult.isInitial(each.field.cell.peek()))
            .map(settleField)
          const changed = page.swaps()
          if (changed.length > 0 || settled.length > 0)
            yield* Queue.offer(queue, chunk(changed, settled, next))
        }
        yield* Queue.offer(queue, parts.end)
        yield* Queue.end(queue)
      }),
    )
    return HttpServerResponse.stream(Stream.encodeText(body), {
      status: statusOf(router),
      contentType: "text/html; charset=utf-8",
    })
  }) as Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    ServerServices<Pages> | Scope.Scope
  >

/**
 * Runs a write, then the loaders at `href` (the page the browser shows) whose
 * reactivity keys the write invalidated, and returns both: the browser
 * applies the state with `router.apply`, so it gets the new data in the same
 * response instead of reloading. Needs `Live`, whose `Reactivity` collects
 * the keys. Without `href`, or when the write invalidated nothing, no loader
 * runs and the state carries only the keys.
 */
export const singleFlight = <
  A,
  E,
  R,
  const Pages extends ReadonlyArray<Page<unknown>>,
>(
  write: Effect.Effect<A, E, R>,
  options: RouterOptions<Pages> & { readonly href: string | undefined },
): Effect.Effect<
  { readonly value: A; readonly state: RouterState },
  E,
  R | ServerServices<Pages> | Live
> =>
  Effect.gen(function* () {
    yield* Live
    const keys = new Set<string>()
    const value = yield* Effect.provideService(write, CapturedKeys, keys)
    const invalidated = [...keys]
    const href = options.href
    const state =
      href === undefined || invalidated.length === 0
        ? { matches: [] }
        : yield* Effect.scoped(
            Effect.gen(function* () {
              const { router, redirect } = yield* settle(href, options)
              return redirect === undefined
                ? yield* router.dehydrate(invalidated)
                : { matches: [] }
            }),
          )
    return { value, state: { ...state, keys: invalidated } }
  }) as Effect.Effect<
    { readonly value: A; readonly state: RouterState },
    E,
    R | ServerServices<Pages> | Live
  >
