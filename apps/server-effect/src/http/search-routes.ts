import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { DiscogsResourceType } from "../search/discogs.ts";
import { RemoteProviderName, RemoteSearchType } from "../search/provider.ts";
import { discoverDiscogsRemote, searchRemote } from "../search/remote-search.ts";
import { requireFullRead } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { requestUrl } from "./request.ts";
import { respond } from "./respond.ts";
import { textParam } from "./params.ts";

const DEFAULT_LIMIT = 10;
const DISCOGS_DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const YEAR_PATTERN = /^\d{4}$/;

const invalid = (detail: string) => httpError({ status: 422, code: "invalid_body", detail });

const remoteLimit = (raw: string | null, fallback = DEFAULT_LIMIT) =>
  Effect.gen(function* () {
    if (raw === null) return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_limit",
          detail: `limit must be an integer in 1..${MAX_LIMIT}`,
        }),
      );
    }
    return value;
  });

const boundedFilter = (input: {
  readonly params: URLSearchParams;
  readonly name: string;
  readonly maxLength: number;
}) =>
  Effect.gen(function* () {
    const value = textParam(input.params, input.name);
    if (value === undefined) return undefined;
    if (value.length > input.maxLength) {
      return yield* Effect.fail(invalid(`${input.name} is too long`));
    }
    return value;
  });

export const remoteSearchRoute = HttpRouter.add(
  "GET",
  "/api/v1/search/remote",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireFullRead(request, config);
      const params = requestUrl(request).searchParams;
      const query = textParam(params, "q");
      if (query === undefined) return yield* Effect.fail(invalid("q is required"));
      const provider = yield* Schema.decodeUnknownEffect(RemoteProviderName)(
        params.get("provider"),
      ).pipe(Effect.mapError(() => invalid("unknown search provider")));
      const types = yield* Schema.decodeUnknownEffect(Schema.Array(RemoteSearchType))(
        params.getAll("types"),
      ).pipe(Effect.mapError(() => invalid("unknown search type")));
      const limit = yield* remoteLimit(params.get("limit"));
      const result = yield* searchRemote({
        provider,
        query,
        types,
        limit,
        userId: session.user.id,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const discoverDiscogsRoute = HttpRouter.add(
  "GET",
  "/api/v1/discover/discogs",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireFullRead(request, config);
      const params = requestUrl(request).searchParams;
      const q = yield* boundedFilter({ params, name: "q", maxLength: 200 });
      const genre = yield* boundedFilter({ params, name: "genre", maxLength: 100 });
      const style = yield* boundedFilter({ params, name: "style", maxLength: 100 });
      const label = yield* boundedFilter({ params, name: "label", maxLength: 100 });
      const year = textParam(params, "year");
      if (year !== undefined && !YEAR_PATTERN.test(year)) {
        return yield* Effect.fail(invalid("year must be a 4-digit year"));
      }
      if (
        q === undefined &&
        genre === undefined &&
        style === undefined &&
        year === undefined &&
        label === undefined
      ) {
        return yield* Effect.fail(invalid("at least one filter is required"));
      }
      const rawType = params.get("type");
      const type =
        rawType === null
          ? ("master" as const)
          : yield* Schema.decodeUnknownEffect(DiscogsResourceType)(rawType).pipe(
              Effect.mapError(() => invalid("unknown discogs resource type")),
            );
      const limit = yield* remoteLimit(params.get("limit"), DISCOGS_DEFAULT_LIMIT);
      const result = yield* discoverDiscogsRemote({
        q,
        genre,
        style,
        year,
        label,
        type,
        limit,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);
