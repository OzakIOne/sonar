import { Cause, Effect, Layer, Schema, Stream } from "effect"
import {
  type Headers,
  HttpRouter,
  type HttpServerRequest,
  HttpServerResponse,
  Multipart,
} from "effect/http"
import { RpcGroup, RpcSerialization, RpcServer } from "effect/rpc"
import {
  answerCodec,
  type AnyServerFn,
  callHeader,
  decodeForm,
  decodeUpload,
  type Entries,
  fieldsPart,
  fnPath,
  hrefHeader,
  type Implementation,
  ServerFns,
} from "../fn/fn.ts"
import { originHeader } from "../live/live.ts"
import type { Page } from "../router/route.ts"
import type { RouterOptions } from "../router/router.ts"
import { Live, LiveOrigin } from "./live.ts"
import { type ServerServices, singleFlight } from "./render.ts"

type ServicesOfImplementations<I> =
  I extends ReadonlyArray<Implementation<infer R>> ? R : never

/** The page a form was posted from, as a path on this server: where its `303` goes. */
const backTo = (referer: string | undefined): string => {
  if (referer === undefined) return "/"
  const url = new URL(referer, "http://sigil.local")
  return `${url.pathname}${url.search}`
}

/**
 * What a post to `/_sigil/fn/<name>` carries: its fields, URL-encoded or
 * `multipart/form-data`, each file read into a `File` (name, type, bytes).
 */
const entriesOf = (
  request: HttpServerRequest.HttpServerRequest,
): Effect.Effect<Entries, unknown> =>
  request.headers["content-type"]?.toLowerCase().includes("multipart/form-data")
    ? request.multipartStream.pipe(
        Stream.mapEffect(
          (part): Effect.Effect<Entries[number], Multipart.MultipartError> =>
            Multipart.isFile(part)
              ? Effect.map(
                  part.contentEffect,
                  (bytes) =>
                    [
                      part.key,
                      new File([bytes as Uint8Array<ArrayBuffer>], part.name, {
                        type: part.contentType,
                      }),
                    ] as const,
                )
              : Effect.succeed([
                  part.key,
                  (part as Multipart.Field).value,
                ] as const),
        ),
        Stream.runCollect,
      )
    : Effect.map(request.urlParamsBody, (params) =>
        // A form's fields are plain strings: nothing posted is redacted.
        params.params.map(([key, value]) => [key, String(value)] as const),
      )

/** The first line of why a post was refused. */
const refused = (error: unknown) =>
  HttpServerResponse.text(Cause.pretty(Cause.fail(error)).split("\n")[0]!, {
    status: 400,
  })

/**
 * The server side of server functions: the routes the browser reaches, and
 * `ServerFns` for each request, which runs a call with its handler
 * (`fn.implement(handler)`) in the request's fiber.
 *
 * - `POST /_sigil/fn`: the Effect RPC of every function. The answer carries
 *   the call's value and, when the browser sent the page it shows, the new
 *   data of that page's loaders whose reactivity keys the write invalidated
 *   (`singleFlight`); the keys go to other tabs through the live channel,
 *   except to the page that called.
 * - `POST /_sigil/fn/<name>`: the function's form, posted without
 *   JavaScript (URL-encoded, or `multipart/form-data` when the payload has a
 *   file field): its fields are decoded with the function's `payload`, the
 *   handler runs, and the answer is a `303` back to the page (its
 *   `Referer`), which the browser loads again with the new data. Fields that
 *   do not decode, or a handler that fails, answer `400` with the reason.
 *   An upload call from `ServerFn.layerClient` (a payload with a file field)
 *   posts here too, marked by its header: its answer is the RPC's, the
 *   call's `Exit` with the single-flight data, as JSON.
 *
 * `ServerFns` is a request service: an `HttpRouter` middleware provides it to
 * these routes and to the routes this Layer is provided to (a page route
 * whose `renderDocument` runs loaders that call server functions). A handler
 * reads the request it serves (`yield* HttpServerRequest.HttpServerRequest`:
 * cookies, headers) and what other request middleware provides (a session);
 * those are request requirements of this Layer, which `HttpRouter.toWebHandler`
 * and `HttpRouter.serve` check: every other service the handlers and the pages
 * need is an output of the app's Layer (`Layer.provideMerge`) or comes from a
 * middleware. Outside a request there is no `ServerFns`: rendering pages that
 * call one does not compile unless a `ServerFns` is provided
 * (`ServerFn.layerInPlace`).
 */
export const serverFns = <
  const Implementations extends ReadonlyArray<Implementation<unknown>>,
  const Pages extends ReadonlyArray<Page<unknown>>,
>(
  implementations: Implementations,
  options: RouterOptions<Pages>,
): Layer.Layer<
  HttpRouter.Request<"Requires", ServerFns>,
  never,
  | HttpRouter.HttpRouter
  | HttpRouter.Request.From<
      "Requires",
      Exclude<
        | ServicesOfImplementations<Implementations>
        | ServerServices<Pages>
        | Live,
        HttpRouter.Provided | ServerFns
      >
    >
> => {
  const byName = new Map(
    implementations.map((implementation) => [
      implementation.fn.name,
      implementation,
    ]),
  )
  // Runs in the caller's fiber: a request's, with its request services.
  const fns = ServerFns.of({
    call: (fn, input) =>
      byName.get(fn.name)!.handler(input) as Effect.Effect<unknown, unknown>,
  })
  const provided = HttpRouter.middleware<{ provides: ServerFns }>()((effect) =>
    Effect.provideService(effect, ServerFns, fns),
  ).layer
  const group = RpcGroup.make(
    ...implementations.map((implementation) => implementation.fn.rpc),
  )
  const handlers = group.toLayer(
    Effect.succeed(
      Object.fromEntries(
        implementations.map((implementation) => [
          implementation.fn.name,
          (
            payload: unknown,
            { headers }: { readonly headers: Headers.Headers },
          ) =>
            singleFlight(implementation.handler(payload), {
              ...options,
              href: headers[hrefHeader],
            }).pipe(Effect.provideService(LiveOrigin, headers[originHeader])),
        ]),
      ),
    ) as never,
  )
  const rpc = RpcServer.layerHttp({
    group,
    path: fnPath,
    protocol: "http",
  }).pipe(Layer.provide([handlers, RpcSerialization.layerJson]))
  /** An upload call: its payload from the posted parts, answered with its encoded `Exit`. */
  const uploadCall = Effect.fnUntraced(function* (
    implementation: Implementation<unknown>,
    request: HttpServerRequest.HttpServerRequest,
    entries: Entries,
  ) {
    const fn: AnyServerFn = implementation.fn
    const fields = entries.find(([key]) => key === fieldsPart)?.[1]
    const input = yield* decodeUpload(
      fn,
      typeof fields === "string" ? fields : "",
      entries,
    )
    const exit = yield* singleFlight(implementation.handler(input), {
      ...options,
      href: request.headers[hrefHeader],
    }).pipe(
      Effect.provideService(LiveOrigin, request.headers[originHeader]),
      Effect.exit,
    )
    const encoded = yield* Schema.encodeUnknownEffect(
      answerCodec(fn) as unknown as Schema.Encoder<unknown>,
    )(exit)
    return HttpServerResponse.jsonUnsafe(encoded)
  })
  const forms = HttpRouter.addAll(
    implementations.map((implementation) => {
      const fn: AnyServerFn = implementation.fn
      return HttpRouter.route("POST", `${fnPath}/${fn.name}`, (request) =>
        Effect.gen(function* () {
          const entries = yield* entriesOf(request)
          if (request.headers[callHeader] !== undefined)
            return yield* uploadCall(implementation, request, entries)
          const input = yield* decodeForm(fn, entries)
          yield* ServerFns.use((fns) => fns.call(fn, input))
          return HttpServerResponse.redirect(backTo(request.headers.referer), {
            status: 303,
          })
        }).pipe(
          Effect.catch((error: unknown) => Effect.succeed(refused(error))),
        ),
      )
    }),
  )
  return Layer.mergeAll(rpc, forms).pipe(Layer.provideMerge(provided)) as never
}
