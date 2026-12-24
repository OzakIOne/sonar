import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { integrationConfig } from "../auth/integration-settings.ts";
import { ServerConfig } from "../auth/server-config.ts";
import * as read from "../library/read.ts";
import { getArtist, listArtists } from "../library/read-artists.ts";
import { searchLibrary } from "../library/search.ts";
import { getArtistOverview } from "../library/artist-overview.ts";
import { exportLibrary } from "../library/export.ts";
import { getTrackLyrics } from "../library/lyrics.ts";
import { listSimilarTracks } from "../library/similar.ts";
import { setTrackFavorite } from "../repositories/track-favorites.ts";
import { flagParam, integerParam, limitParam, offsetParam, textParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { requireOwner } from "./guards.ts";
import { requireReader, requireWriter } from "./access-guards.ts";
import { requestUrl } from "./request.ts";

const pathParam = (url: URL): string => url.pathname.slice(url.pathname.lastIndexOf("/") + 1);

export const exportRoute = HttpRouter.add(
  "GET",
  "/api/v1/library/export",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwner(request, config);
      const payload = yield* exportLibrary();
      return yield* HttpServerResponse.json(payload);
    }),
  ),
);

export const libraryStatsRoute = HttpRouter.add(
  "GET",
  "/api/v1/library/stats",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const stats = yield* read.libraryStats(session.user.id);
      return yield* HttpServerResponse.json(stats);
    }),
  ),
);

export const listArtistsRoute = HttpRouter.add(
  "GET",
  "/api/v1/artists",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const params = requestUrl(request).searchParams;
      const q = textParam(params, "q");
      const sort = textParam(params, "sort");
      const favorites = yield* flagParam(params, "favorite");
      const limit = yield* limitParam(params);
      const offset = yield* offsetParam(params);
      const result = yield* listArtists({
        q,
        sort,
        limit,
        offset,
        favoritesOf: favorites ? session.user.id : undefined,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const getArtistRoute = HttpRouter.add(
  "GET",
  "/api/v1/artists/:artistId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireReader(request, config);
      const artist = yield* getArtist(pathParam(requestUrl(request)));
      return yield* HttpServerResponse.json(artist);
    }),
  ),
);

const artistPath = HttpRouter.schemaPathParams(Schema.Struct({ artistId: Schema.String }));

const artistOverviewRoute = HttpRouter.add(
  "GET",
  "/api/v1/artists/:artistId/overview",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const path = yield* artistPath;
      const overview = yield* getArtistOverview({
        artistId: path.artistId,
        userId: session.user.id,
      });
      return yield* HttpServerResponse.json(overview);
    }),
  ),
);

export const listAlbumsRoute = HttpRouter.add(
  "GET",
  "/api/v1/albums",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const params = requestUrl(request).searchParams;
      const q = textParam(params, "q");
      const artistId = textParam(params, "artistId");
      const releaseType = textParam(params, "releaseType");
      const year = yield* integerParam(params, "year");
      const sort = textParam(params, "sort");
      const favorites = yield* flagParam(params, "favorite");
      const limit = yield* limitParam(params);
      const offset = yield* offsetParam(params);
      const result = yield* read.listAlbums({
        q,
        artistId,
        year,
        releaseType,
        sort,
        limit,
        offset,
        favoritesOf: favorites ? session.user.id : undefined,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const getAlbumRoute = HttpRouter.add(
  "GET",
  "/api/v1/albums/:albumId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const album = yield* read.getAlbum(pathParam(requestUrl(request)), session.user.id);
      return yield* HttpServerResponse.json(album);
    }),
  ),
);

export const listTracksRoute = HttpRouter.add(
  "GET",
  "/api/v1/tracks",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const params = requestUrl(request).searchParams;
      const q = textParam(params, "q");
      const albumId = textParam(params, "albumId");
      const artistId = textParam(params, "artistId");
      const tagId = textParam(params, "tagId");
      const sort = textParam(params, "sort");
      const limit = yield* limitParam(params);
      const offset = yield* offsetParam(params);
      const result = yield* read.listTracks({
        q,
        albumId,
        artistId,
        tagId,
        sort,
        limit,
        offset,
        userId: session.user.id,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const getTrackRoute = HttpRouter.add(
  "GET",
  "/api/v1/tracks/:trackId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const track = yield* read.getTrack(pathParam(requestUrl(request)), session.user.id);
      return yield* HttpServerResponse.json(track);
    }),
  ),
);

const trackFavoritePath = HttpRouter.schemaPathParams(Schema.Struct({ trackId: Schema.String }));

const trackFavoriteRoute = (method: "PUT" | "DELETE") =>
  HttpRouter.add(
    method,
    "/api/v1/tracks/:trackId/favorite",
    respond(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const config = yield* ServerConfig;
        const session = yield* requireWriter(request, config);
        const { trackId } = yield* trackFavoritePath;
        const exists = yield* setTrackFavorite({
          userId: session.user.id,
          trackId,
          favorite: method === "PUT",
        });
        if (!exists)
          return yield* Effect.fail(
            httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
          );
        return HttpServerResponse.empty({ status: 204 });
      }),
    ),
  );

const similarTracksRoute = HttpRouter.add(
  "GET",
  "/api/v1/tracks/:trackId/similar",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const { trackId } = yield* trackFavoritePath;
      const params = requestUrl(request).searchParams;
      const rawLimit = yield* integerParam(params, "limit");
      const limit = rawLimit ?? 20;
      if (limit < 1 || limit > 50) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "limit must be between 1 and 50",
          }),
        );
      }
      const result = yield* listSimilarTracks({ trackId, userId: session.user.id, limit });
      if (result === null) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
        );
      }
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

const trackLyricsRoute = HttpRouter.add(
  "GET",
  "/api/v1/tracks/:trackId/lyrics",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* integrationConfig();
      yield* requireReader(request, config);
      const { trackId } = yield* trackFavoritePath;
      const lyrics = yield* getTrackLyrics({ trackId, offline: config.lyricsOffline });
      if (lyrics === null) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
        );
      }
      return yield* HttpServerResponse.json(lyrics);
    }),
  ),
);

const SearchTypes = Schema.Array(Schema.Literals(["track", "album", "artist", "tag"]));

export const searchRoute = HttpRouter.add(
  "GET",
  "/api/v1/search",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const params = requestUrl(request).searchParams;
      const q = textParam(params, "q");
      if (q === undefined) {
        return yield* Effect.fail(
          httpError({ status: 422, code: "invalid_body", detail: "q is required" }),
        );
      }
      const rawTypes = params.getAll("types");
      const parsedTypes = yield* Schema.decodeUnknownEffect(SearchTypes)(rawTypes).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "unknown search type" }),
        ),
      );
      const limit = yield* limitParam(params);
      const offset = yield* offsetParam(params);
      const result = yield* searchLibrary({
        q,
        types: parsedTypes,
        limit,
        offset,
        userId: session.user.id,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const libraryRoutes = Layer.mergeAll(
  exportRoute,
  libraryStatsRoute,
  listArtistsRoute,
  getArtistRoute,
  artistOverviewRoute,
  listAlbumsRoute,
  getAlbumRoute,
  listTracksRoute,
  getTrackRoute,
  trackFavoriteRoute("PUT"),
  trackFavoriteRoute("DELETE"),
  similarTracksRoute,
  trackLyricsRoute,
  searchRoute,
);
