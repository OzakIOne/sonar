import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { RemoteProviderName, RemoteSearchType } from "../search/provider.ts";
import { searchRemote } from "../search/remote-search.ts";
import { requireUser } from "./guards.ts";
import { httpError } from "./problem.ts";
import { requestUrl } from "./request.ts";
import { respond } from "./respond.ts";
import { textParam } from "./params.ts";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

const invalid = (detail: string) => httpError({ status: 422, code: "invalid_body", detail });

const remoteLimit = (raw: string | null) =>
  Effect.gen(function* () {
    if (raw === null) return DEFAULT_LIMIT;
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

export const remoteSearchRoute = HttpRouter.add(
  "GET",
  "/api/v1/search/remote",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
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
