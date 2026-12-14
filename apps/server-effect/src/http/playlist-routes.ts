import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import * as playlists from "../repositories/playlists.ts";
import { PluginHost } from "../plugins/host.ts";
import { requireCsrf, requireUser, sessionToken } from "./guards.ts";
import { limitParam, offsetParam, textParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const urlOf = (request: HttpServerRequest.HttpServerRequest): URL =>
  new URL(request.url, "http://localhost");
const pathParts = (url: URL): ReadonlyArray<string> =>
  url.pathname.split("/").filter((part) => part.length > 0);

const readJson = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const parsed = yield* Effect.result(request.json);
    return parsed._tag === "Failure" ? null : parsed.success;
  });

const Origin = Schema.Literals(["manual", "pin", "exclusion"]);
const Mode = Schema.Literals(["manual", "auto", "hybrid"]);
const ItemInput = Schema.Struct({
  trackId: Schema.String,
  position: Schema.optional(Schema.Number),
  origin: Schema.optional(Origin),
});
const CreatePlaylistRequest = Schema.Struct({
  name: Schema.String,
  description: Schema.optional(Schema.NullOr(Schema.String)),
  mode: Schema.optional(Mode),
  rule: Schema.optional(Schema.NullOr(Schema.String)),
  coverId: Schema.optional(Schema.NullOr(Schema.String)),
  sortHint: Schema.optional(Schema.String),
  items: Schema.optional(Schema.Array(ItemInput)),
  folderId: Schema.optional(Schema.NullOr(Schema.String)),
});
const UpdatePlaylistRequest = Schema.Struct({
  name: Schema.optional(Schema.String),
  description: Schema.optional(Schema.NullOr(Schema.String)),
  mode: Schema.optional(Mode),
  rule: Schema.optional(Schema.NullOr(Schema.String)),
  coverId: Schema.optional(Schema.NullOr(Schema.String)),
  sortHint: Schema.optional(Schema.String),
  folderId: Schema.optional(Schema.NullOr(Schema.String)),
});
const UpdateItemRequest = Schema.Struct({
  position: Schema.optional(Schema.Number),
  origin: Schema.optional(Origin),
});

const requireMutation = (request: HttpServerRequest.HttpServerRequest, config: ServerConfigShape) =>
  Effect.gen(function* () {
    const session = yield* requireUser(request, config);
    const token = sessionToken(request, config) ?? "";
    yield* requireCsrf({ request, config, token });
    return session;
  });

const playlistIdOf = (url: URL): string => {
  const parts = pathParts(url);
  const index = parts.indexOf("playlists");
  return parts[index + 1] ?? "";
};

const trackIdOf = (url: URL): string => {
  const parts = pathParts(url);
  const index = parts.indexOf("items");
  return parts[index + 1] ?? "";
};

const notFound = httpError({ status: 404, code: "playlist_not_found", detail: "Unknown playlist" });

export const listPlaylistsRoute = HttpRouter.add(
  "GET",
  "/api/v1/playlists",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const params = urlOf(request).searchParams;
      const result = yield* playlists.listPlaylists({
        ownerId: session.user.id,
        sort: textParam(params, "sort"),
        limit: yield* limitParam(params),
        offset: yield* offsetParam(params),
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const createPlaylistRoute = HttpRouter.add(
  "POST",
  "/api/v1/playlists",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const body = yield* Schema.decodeUnknownEffect(CreatePlaylistRequest)(
        yield* readJson(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid playlist" }),
        ),
      );
      const created = yield* playlists.createPlaylist({
        ownerId: session.user.id,
        name: body.name,
        description: body.description ?? null,
        mode: body.mode ?? "manual",
        rule: body.rule ?? null,
        coverId: body.coverId ?? null,
        sortHint: body.sortHint ?? null,
        folderId: body.folderId ?? null,
        items: (body.items ?? []).map((item) => ({
          trackId: item.trackId,
          position: item.position ?? null,
          origin: item.origin ?? "manual",
        })),
      });
      if (Option.isNone(created)) {
        return yield* Effect.fail(
          httpError({ status: 500, code: "internal_error", detail: "Playlist not created" }),
        );
      }
      return yield* HttpServerResponse.json(created.value, { status: 201 });
    }),
  ),
);

export const getPlaylistRoute = HttpRouter.add(
  "GET",
  "/api/v1/playlists/:playlistId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const playlist = yield* playlists.getPlaylist(session.user.id, playlistIdOf(urlOf(request)));
      if (Option.isNone(playlist)) return yield* Effect.fail(notFound);
      return yield* HttpServerResponse.json(playlist.value);
    }),
  ),
);

export const updatePlaylistRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/playlists/:playlistId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const body = yield* Schema.decodeUnknownEffect(UpdatePlaylistRequest)(
        yield* readJson(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid playlist" }),
        ),
      );
      const rawPrecondition = request.headers["if-unmodified-since"];
      const parsedPrecondition =
        rawPrecondition !== undefined ? Date.parse(rawPrecondition) : Number.NaN;
      const updated = yield* playlists.updatePlaylist({
        ownerId: session.user.id,
        playlistId: playlistIdOf(urlOf(request)),
        name: body.name,
        description: body.description,
        mode: body.mode,
        rule: body.rule,
        coverId: body.coverId,
        sortHint: body.sortHint,
        ...(body.folderId === undefined ? {} : { folderId: body.folderId }),
        ...(Number.isFinite(parsedPrecondition) ? { ifUnmodifiedSinceMs: parsedPrecondition } : {}),
      });
      if (Option.isNone(updated)) return yield* Effect.fail(notFound);
      return yield* HttpServerResponse.json(updated.value);
    }),
  ),
);

export const deletePlaylistRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/playlists/:playlistId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const removed = yield* playlists.deletePlaylist(
        session.user.id,
        playlistIdOf(urlOf(request)),
      );
      if (!removed) return yield* Effect.fail(notFound);
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const listItemsRoute = HttpRouter.add(
  "GET",
  "/api/v1/playlists/:playlistId/items",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const params = urlOf(request).searchParams;
      const resolved = yield* playlists.getResolved(session.user.id, playlistIdOf(urlOf(request)));
      if (Option.isNone(resolved)) return yield* Effect.fail(notFound);
      const originFilter = textParam(params, "origin");
      const sort = textParam(params, "sort") ?? "position";
      const allowed = new Set(["position", "-position", "addedAt", "-addedAt"]);
      if (!allowed.has(sort)) {
        return yield* Effect.fail(
          httpError({ status: 422, code: "invalid_sort", detail: `Unknown sort value: ${sort}` }),
        );
      }
      let items = [...resolved.value.items];
      if (originFilter !== undefined) items = items.filter((item) => item.origin === originFilter);
      const descending = sort.startsWith("-");
      const field = descending ? sort.slice(1) : sort;
      items.sort((left, right) => {
        const comparison =
          field === "addedAt"
            ? left.addedAt.localeCompare(right.addedAt)
            : left.position - right.position;
        return descending ? -comparison : comparison;
      });
      const limit = yield* limitParam(params);
      const offset = yield* offsetParam(params);
      return yield* HttpServerResponse.json({
        items: items.slice(offset, offset + limit),
        total: items.length,
        limit,
        offset,
      });
    }),
  ),
);

export const addItemRoute = HttpRouter.add(
  "POST",
  "/api/v1/playlists/:playlistId/items",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const body = yield* Schema.decodeUnknownEffect(ItemInput)(yield* readJson(request)).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid item" }),
        ),
      );
      const item = yield* playlists.addPlaylistItem({
        ownerId: session.user.id,
        playlistId: playlistIdOf(urlOf(request)),
        trackId: body.trackId,
        position: body.position ?? null,
        origin: body.origin ?? "manual",
      });
      if (Option.isNone(item)) return yield* Effect.fail(notFound);
      return yield* HttpServerResponse.json(item.value, { status: 201 });
    }),
  ),
);

export const updateItemRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/playlists/:playlistId/items/:trackId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const body = yield* Schema.decodeUnknownEffect(UpdateItemRequest)(
        yield* readJson(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid item" }),
        ),
      );
      const item = yield* playlists.updatePlaylistItem({
        ownerId: session.user.id,
        playlistId: playlistIdOf(urlOf(request)),
        trackId: trackIdOf(urlOf(request)),
        position: body.position ?? null,
        origin: body.origin ?? null,
      });
      if (Option.isNone(item)) return yield* Effect.fail(notFound);
      return yield* HttpServerResponse.json(item.value);
    }),
  ),
);

export const removeItemRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/playlists/:playlistId/items/:trackId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const removed = yield* playlists.removePlaylistItem({
        ownerId: session.user.id,
        playlistId: playlistIdOf(urlOf(request)),
        trackId: trackIdOf(urlOf(request)),
      });
      if (!removed)
        return yield* Effect.fail(
          httpError({ status: 404, code: "item_not_found", detail: "Unknown item" }),
        );
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const resolvePlaylistRoute = HttpRouter.add(
  "POST",
  "/api/v1/playlists/:playlistId/resolve",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const resolved = yield* playlists.resolvePlaylist(
        session.user.id,
        playlistIdOf(urlOf(request)),
      );
      if (Option.isNone(resolved)) return yield* Effect.fail(notFound);
      const plugins = yield* PluginHost;
      yield* Effect.forkDetach(
        plugins
          .emit("playlist.resolved", {
            playlistId: resolved.value.playlistId,
            itemCount: resolved.value.itemCount,
            userId: session.user.id,
          })
          .pipe(Effect.timeout("2 seconds"), Effect.ignore),
      );
      return yield* HttpServerResponse.json(resolved.value);
    }),
  ),
);

export const freezePlaylistRoute = HttpRouter.add(
  "POST",
  "/api/v1/playlists/:playlistId/freeze",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const frozen = yield* playlists.freezePlaylist(session.user.id, playlistIdOf(urlOf(request)));
      if (Option.isNone(frozen)) return yield* Effect.fail(notFound);
      return yield* HttpServerResponse.json(frozen.value);
    }),
  ),
);

export const playlistRoutes = Layer.mergeAll(
  listPlaylistsRoute,
  createPlaylistRoute,
  getPlaylistRoute,
  updatePlaylistRoute,
  deletePlaylistRoute,
  listItemsRoute,
  addItemRoute,
  updateItemRoute,
  removeItemRoute,
  resolvePlaylistRoute,
  freezePlaylistRoute,
);
