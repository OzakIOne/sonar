import { Effect, Result, Schema, type Scope } from "effect"
import type { AnyRoute, AnyTypedRoute } from "../router/route.ts"
import type { RouterLike } from "./service.ts"
import { failure, inputCodec, type Registry, success } from "./tools.ts"

type Fields = { readonly [key: string]: Schema.Top }

/** The params and search fields of `route` and the routes above it. */
const fieldsOf = (route: AnyRoute) => {
  let params: Fields = {}
  let search: Fields = {}
  for (let at: AnyRoute | undefined = route; at !== undefined; at = at.parent) {
    params = { ...(at.options.params as Fields | undefined), ...params }
    search = { ...(at.options.search as Fields | undefined), ...search }
  }
  return { params, search }
}

interface NavigateInput {
  readonly route: string
  readonly params?: Record<string, unknown>
  readonly search?: Record<string, unknown>
}

/**
 * Registers the `navigate` tool until the Scope closes: its input names one
 * of `routes` by path, with that route's params and search in their URL form
 * (checked by their Schemas); it navigates, waits until the navigation
 * commits, and returns the URL and each shown route's status.
 */
export const navigateTool = (
  mcp: Registry,
  routes: ReadonlyArray<AnyRoute>,
  router: RouterLike,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    if (routes.length === 0) return
    const byPath = new Map(routes.map((route) => [route.fullPath, route]))
    const variants = routes.map((route) => {
      const { params, search } = fieldsOf(route)
      return Schema.Struct({
        route: Schema.Literal(route.fullPath),
        ...(Object.keys(params).length === 0
          ? {}
          : { params: Schema.Struct(params) }),
        ...(Object.keys(search).length === 0
          ? {}
          : { search: Schema.optionalKey(Schema.Struct(search)) }),
      })
    })
    const codec = inputCodec(
      (variants.length === 1
        ? variants[0]!
        : Schema.Union(variants)) as unknown as Schema.Codec<
        NavigateInput,
        unknown
      >,
    )
    const go = (input: NavigateInput) => {
      const route = byPath.get(input.route)! as AnyTypedRoute
      return router
        .navigate(route, {
          params: input.params,
          search: input.search,
        })
        .pipe(
          Effect.andThen(router.settled),
          Effect.map(() =>
            success({
              href: router.location().href,
              matches: router.matches().map((match) => ({
                route: match.route.fullPath,
                status: match.status(),
              })),
            }),
          ),
        )
    }
    yield* mcp.register({
      name: "navigate",
      description: `Opens a page of this app and waits until it has loaded. Routes: ${routes
        .map((route) => route.fullPath)
        .join(", ")}. Params and search are given as in the URL.`,
      inputSchema: codec.jsonSchema,
      execute: (input) =>
        Result.match(codec.decode(input), {
          onFailure: (message) =>
            Effect.succeed(failure(`Invalid input for navigate: ${message}`)),
          onSuccess: go,
        }),
    })
  })
