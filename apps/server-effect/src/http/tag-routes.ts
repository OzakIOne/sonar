import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import * as tags from "../repositories/tags.ts";
import * as tagGraph from "../repositories/tag-graph.ts";
import * as read from "../library/read.ts";
import { flagParam, integerParam, limitParam, offsetParam, textParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { requireOwnerWriter, requireReader } from "./access-guards.ts";
import { pathSegments, readJsonOrNull, requestUrl } from "./request.ts";

const TagValue = Schema.Union([Schema.String, Schema.Number, Schema.Null]);
const CreateTagRequest = Schema.Struct({
  facet: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  color: Schema.optional(Schema.NullOr(Schema.String)),
  hidden: Schema.optional(Schema.Boolean),
  parents: Schema.optional(Schema.Array(Schema.String)),
  aliases: Schema.optional(Schema.Array(Schema.String)),
});
const UpdateTagRequest = Schema.Struct({
  name: Schema.optional(Schema.String),
  color: Schema.optional(Schema.NullOr(Schema.String)),
  hidden: Schema.optional(Schema.Boolean),
});
const AliasInput = Schema.Struct({ alias: Schema.String });
const ParentsInput = Schema.Struct({ parents: Schema.Array(Schema.String) });
const AssertionInput = Schema.Struct({ tagId: Schema.String, value: Schema.optional(TagValue) });
const TagWriteRequest = Schema.Struct({ assertions: Schema.Array(AssertionInput) });
const BulkTagRequest = Schema.Struct({
  targets: Schema.Array(
    Schema.Struct({ type: Schema.Literals(["track", "album", "artist"]), id: Schema.String }),
  ),
  add: Schema.Array(Schema.String),
  remove: Schema.Array(Schema.String),
});

export const facetsRoute = HttpRouter.add(
  "GET",
  "/api/v1/facets",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireReader(request, config);
      const items = yield* tags.facetSummary;
      return yield* HttpServerResponse.json({
        items,
        total: items.length,
        limit: items.length,
        offset: 0,
      });
    }),
  ),
);

export const listTagsRoute = HttpRouter.add(
  "GET",
  "/api/v1/tags",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireReader(request, config);
      const params = requestUrl(request).searchParams;
      const hiddenRaw = params.get("hidden");
      const result = yield* tags.listTags({
        facet: textParam(params, "facet"),
        q: textParam(params, "q"),
        hidden: hiddenRaw === null ? undefined : hiddenRaw === "true",
        parentId: textParam(params, "parentId"),
        sort: textParam(params, "sort"),
        limit: yield* limitParam(params),
        offset: yield* offsetParam(params),
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const createTagRoute = HttpRouter.add(
  "POST",
  "/api/v1/tags",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerWriter(request, config);
      const body = yield* Schema.decodeUnknownEffect(CreateTagRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid request body" }),
        ),
      );
      const tag = yield* tags.createTag({
        facet: body.facet,
        slug: body.slug,
        name: body.name,
        color: body.color ?? null,
        hidden: body.hidden ?? false,
        parents: body.parents ?? [],
        aliases: body.aliases ?? [],
      });
      return yield* HttpServerResponse.json(tag, { status: 201 });
    }),
  ),
);

export const getTagGraphRoute = HttpRouter.add(
  "GET",
  "/api/v1/tags/graph",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireReader(request, config);
      const params = requestUrl(request).searchParams;
      const minCooccurrence = (yield* integerParam(params, "minCooccurrence")) ?? 1;
      if (minCooccurrence < 1 || minCooccurrence > 1000) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_limit",
            detail: "minCooccurrence must be an integer in 1..1000",
          }),
        );
      }
      const includeHidden = yield* flagParam(params, "includeHidden");
      const graph = yield* tagGraph.getTagGraph({ minCooccurrence, includeHidden });
      return yield* HttpServerResponse.json(graph);
    }),
  ),
);

export const getTagRoute = HttpRouter.add(
  "GET",
  "/api/v1/tags/:tagId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireReader(request, config);
      const parts = pathSegments(requestUrl(request));
      const tagId = parts[parts.length - 1] ?? "";
      const tag = yield* tags.getTag(tagId);
      if (Option.isNone(tag))
        return yield* Effect.fail(
          httpError({ status: 404, code: "tag_not_found", detail: "Unknown tag" }),
        );
      return yield* HttpServerResponse.json(tag.value);
    }),
  ),
);

export const updateTagRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/tags/:tagId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerWriter(request, config);
      const parts = pathSegments(requestUrl(request));
      const tagId = parts[parts.length - 1] ?? "";
      const body = yield* Schema.decodeUnknownEffect(UpdateTagRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid request body" }),
        ),
      );
      const updated = yield* tags.updateTag(tagId, {
        name: body.name,
        color: body.color,
        hidden: body.hidden,
      });
      if (Option.isNone(updated))
        return yield* Effect.fail(
          httpError({ status: 404, code: "tag_not_found", detail: "Unknown tag" }),
        );
      return yield* HttpServerResponse.json(updated.value);
    }),
  ),
);

export const deleteTagRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/tags/:tagId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerWriter(request, config);
      const parts = pathSegments(requestUrl(request));
      const tagId = parts[parts.length - 1] ?? "";
      const removed = yield* tags.deleteTag(tagId);
      if (!removed)
        return yield* Effect.fail(
          httpError({ status: 404, code: "tag_not_found", detail: "Unknown tag" }),
        );
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const addAliasRoute = HttpRouter.add(
  "POST",
  "/api/v1/tags/:tagId/aliases",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerWriter(request, config);
      const parts = pathSegments(requestUrl(request));
      const tagId = parts[parts.length - 2] ?? "";
      const body = yield* Schema.decodeUnknownEffect(AliasInput)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid request body" }),
        ),
      );
      const updated = yield* tags.addAlias(tagId, body.alias);
      if (Option.isNone(updated))
        return yield* Effect.fail(
          httpError({ status: 404, code: "tag_not_found", detail: "Unknown tag" }),
        );
      return yield* HttpServerResponse.json(updated.value, { status: 201 });
    }),
  ),
);

export const removeAliasRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/tags/:tagId/aliases/:alias",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerWriter(request, config);
      const parts = pathSegments(requestUrl(request));
      const alias = decodeURIComponent(parts[parts.length - 1] ?? "");
      const tagId = parts[parts.length - 3] ?? "";
      const removed = yield* tags.removeAlias(tagId, alias);
      if (!removed)
        return yield* Effect.fail(
          httpError({ status: 404, code: "alias_not_found", detail: "Unknown alias" }),
        );
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const replaceParentsRoute = HttpRouter.add(
  "PUT",
  "/api/v1/tags/:tagId/parents",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerWriter(request, config);
      const parts = pathSegments(requestUrl(request));
      const tagId = parts[parts.length - 2] ?? "";
      const body = yield* Schema.decodeUnknownEffect(ParentsInput)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid request body" }),
        ),
      );
      const updated = yield* tags.replaceParents(tagId, body.parents);
      if (Option.isNone(updated))
        return yield* Effect.fail(
          httpError({ status: 404, code: "tag_not_found", detail: "Unknown tag" }),
        );
      return yield* HttpServerResponse.json(updated.value);
    }),
  ),
);

const NOT_FOUND_CODE: Readonly<Record<tags.TargetType, string>> = {
  track: "track_not_found",
  album: "album_not_found",
  artist: "artist_not_found",
};

const assertTargetExists = (target: tags.TargetType, id: string) =>
  Effect.gen(function* () {
    const exists = yield* tags.targetExists({ target, id });
    if (!exists) {
      return yield* Effect.fail(
        httpError({ status: 404, code: NOT_FOUND_CODE[target], detail: `Unknown ${target}` }),
      );
    }
  });

const assertionTargetRoute = (route: {
  readonly method: "GET" | "PUT";
  readonly path: `/${string}`;
  readonly target: tags.TargetType;
}) =>
  HttpRouter.add(
    route.method,
    route.path,
    respond(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const config = yield* ServerConfig;
        if (route.method === "PUT") yield* requireOwnerWriter(request, config);
        else yield* requireReader(request, config);
        const parts = pathSegments(requestUrl(request));
        const id = parts[parts.length - 2] ?? "";
        yield* assertTargetExists(route.target, id);
        if (route.method === "GET") {
          const params = requestUrl(request).searchParams;
          const includeInherited = params.get("includeInherited") !== "false";
          const items = yield* tags.effectiveAssertions(route.target, id);
          const filtered = includeInherited ? items : items.filter((view) => !view.inherited);
          return yield* HttpServerResponse.json({
            items: filtered,
            total: filtered.length,
            limit: filtered.length,
            offset: 0,
          });
        }
        const body = yield* Schema.decodeUnknownEffect(TagWriteRequest)(
          yield* readJsonOrNull(request),
        ).pipe(
          Effect.mapError(() =>
            httpError({ status: 422, code: "invalid_body", detail: "Invalid request body" }),
          ),
        );
        const items = yield* tags.replaceManualAssertions({
          target: route.target,
          id,
          assertions: body.assertions.map((assertion) => ({
            tagId: assertion.tagId,
            value: assertion.value ?? null,
          })),
        });
        return yield* HttpServerResponse.json({
          items,
          total: items.length,
          limit: items.length,
          offset: 0,
        });
      }),
    ),
  );

const trackTagsRoute = assertionTargetRoute({
  method: "GET",
  path: "/api/v1/tracks/:trackId/tags",
  target: "track",
});
const replaceTrackTagsRoute = assertionTargetRoute({
  method: "PUT",
  path: "/api/v1/tracks/:trackId/tags",
  target: "track",
});
const albumTagsRoute = assertionTargetRoute({
  method: "GET",
  path: "/api/v1/albums/:albumId/tags",
  target: "album",
});
const replaceAlbumTagsRoute = assertionTargetRoute({
  method: "PUT",
  path: "/api/v1/albums/:albumId/tags",
  target: "album",
});
const artistTagsRoute = assertionTargetRoute({
  method: "GET",
  path: "/api/v1/artists/:artistId/tags",
  target: "artist",
});
const replaceArtistTagsRoute = assertionTargetRoute({
  method: "PUT",
  path: "/api/v1/artists/:artistId/tags",
  target: "artist",
});

export const listTagTracksRoute = HttpRouter.add(
  "GET",
  "/api/v1/tags/:tagId/tracks",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const parts = pathSegments(requestUrl(request));
      const tagId = parts[parts.length - 2] ?? "";
      const tag = yield* tags.getTag(tagId);
      if (Option.isNone(tag)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "tag_not_found", detail: "Unknown tag" }),
        );
      }
      const params = requestUrl(request).searchParams;
      const result = yield* read.listTracksForTag({
        tagId,
        sort: textParam(params, "sort"),
        limit: yield* limitParam(params),
        offset: yield* offsetParam(params),
        userId: session.user.id,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const bulkTagRoute = HttpRouter.add(
  "POST",
  "/api/v1/tags/bulk",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerWriter(request, config);
      const body = yield* Schema.decodeUnknownEffect(BulkTagRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid request body" }),
        ),
      );
      const result = yield* tags.bulkTag({
        targets: body.targets,
        add: body.add,
        remove: body.remove,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const tagRoutes = Layer.mergeAll(
  facetsRoute,
  listTagsRoute,
  createTagRoute,
  getTagGraphRoute,
  getTagRoute,
  updateTagRoute,
  deleteTagRoute,
  addAliasRoute,
  removeAliasRoute,
  replaceParentsRoute,
  listTagTracksRoute,
  trackTagsRoute,
  replaceTrackTagsRoute,
  albumTagsRoute,
  replaceAlbumTagsRoute,
  artistTagsRoute,
  replaceArtistTagsRoute,
  bulkTagRoute,
);
