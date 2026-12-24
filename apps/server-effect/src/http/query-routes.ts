import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { runQuery } from "../library/query.ts";
import * as views from "../repositories/views.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { requirePostReader, requireReader, requireWriter } from "./access-guards.ts";
import { pathSegments, readJsonOrNull, requestUrl } from "./request.ts";

const QueryRequest = Schema.Struct({
  query: Schema.String,
  limit: Schema.optional(Schema.Number),
  offset: Schema.optional(Schema.Number),
});
const CreateViewRequest = Schema.Struct({
  name: Schema.String,
  query: Schema.String,
  sort: Schema.optional(Schema.NullOr(Schema.String)),
});
const UpdateViewRequest = Schema.Struct({
  name: Schema.optional(Schema.String),
  query: Schema.optional(Schema.String),
  sort: Schema.optional(Schema.NullOr(Schema.String)),
});

export const queryRoute = HttpRouter.add(
  "POST",
  "/api/v1/query",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requirePostReader(request, config);
      const body = yield* Schema.decodeUnknownEffect(QueryRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid query request" }),
        ),
      );
      const limit = Math.min(Math.max(body.limit ?? 200, 1), 500);
      const offset = Math.max(body.offset ?? 0, 0);
      const result = yield* runQuery({
        query: body.query,
        limit,
        offset,
        userId: session.user.id,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const listViewsRoute = HttpRouter.add(
  "GET",
  "/api/v1/views",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const items = yield* views.listViews(session.user.id);
      return yield* HttpServerResponse.json({
        items,
        total: items.length,
        limit: items.length,
        offset: 0,
      });
    }),
  ),
);

export const createViewRoute = HttpRouter.add(
  "POST",
  "/api/v1/views",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireWriter(request, config);
      const body = yield* Schema.decodeUnknownEffect(CreateViewRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid view" }),
        ),
      );
      const created = yield* views.createView({
        ownerId: session.user.id,
        name: body.name,
        query: body.query,
        sort: body.sort ?? null,
      });
      if (Option.isNone(created)) {
        return yield* Effect.fail(
          httpError({ status: 500, code: "internal_error", detail: "View not created" }),
        );
      }
      return yield* HttpServerResponse.json(created.value, { status: 201 });
    }),
  ),
);

export const updateViewRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/views/:viewId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireWriter(request, config);
      const parts = pathSegments(requestUrl(request));
      const viewId = parts[parts.length - 1] ?? "";
      const body = yield* Schema.decodeUnknownEffect(UpdateViewRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid view" }),
        ),
      );
      const updated = yield* views.updateView({
        ownerId: session.user.id,
        viewId,
        name: body.name,
        query: body.query,
        sort: body.sort,
      });
      if (Option.isNone(updated)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "view_not_found", detail: "Unknown view" }),
        );
      }
      return yield* HttpServerResponse.json(updated.value);
    }),
  ),
);

export const deleteViewRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/views/:viewId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireWriter(request, config);
      const parts = pathSegments(requestUrl(request));
      const viewId = parts[parts.length - 1] ?? "";
      const removed = yield* views.deleteView(session.user.id, viewId);
      if (!removed)
        return yield* Effect.fail(
          httpError({ status: 404, code: "view_not_found", detail: "Unknown view" }),
        );
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const queryRoutes = Layer.mergeAll(
  queryRoute,
  listViewsRoute,
  createViewRoute,
  updateViewRoute,
  deleteViewRoute,
);
