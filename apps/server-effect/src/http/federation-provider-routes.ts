import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { serveFile } from "../media/serve.ts";
import {
  findFederationCover,
  findFederationTrackMedia,
  readFederationCatalog,
} from "../repositories/federation-catalog.ts";
import { federationServerId } from "../repositories/federation-grants.ts";
import { requireFederationGrant } from "./federation-guard.ts";
import { streamTrackMedia } from "./media-routes.ts";
import { httpError } from "./problem.ts";
import { requestUrl } from "./request.ts";
import { respond } from "./respond.ts";

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 500;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const catalogLimit = (params: URLSearchParams) =>
  Effect.gen(function* () {
    const raw = params.get("limit");
    if (raw === null) return DEFAULT_LIMIT;
    if (!/^\d+$/u.test(raw)) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_limit",
          detail: `limit must be an integer in 0..${MAX_LIMIT}`,
        }),
      );
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 0 || value > MAX_LIMIT) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_limit",
          detail: `limit must be an integer in 0..${MAX_LIMIT}`,
        }),
      );
    }
    return value;
  });

const catalogCursor = (params: URLSearchParams) =>
  Effect.gen(function* () {
    const raw = params.get("cursor");
    if (raw === null) return undefined;
    if (!UUID_PATTERN.test(raw)) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_cursor", detail: "cursor must be a UUID" }),
      );
    }
    return raw;
  });

const trackIdPath = HttpRouter.schemaPathParams(Schema.Struct({ trackId: Schema.String }));
const coverIdPath = HttpRouter.schemaPathParams(Schema.Struct({ coverId: Schema.String }));

const catalogRoute = HttpRouter.add(
  "GET",
  "/api/v1/federation/catalog",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      yield* requireFederationGrant(request);
      const params = requestUrl(request).searchParams;
      const limit = yield* catalogLimit(params);
      const cursor = yield* catalogCursor(params);
      const serverId = yield* federationServerId();
      const page = yield* readFederationCatalog({ cursor, limit });
      return yield* HttpServerResponse.json({ serverId, ...page });
    }),
  ),
);

const streamRoute = HttpRouter.add(
  "GET",
  "/api/v1/federation/stream/:trackId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireFederationGrant(request);
      const { trackId } = yield* trackIdPath;
      const track = yield* findFederationTrackMedia(trackId);
      if (Option.isNone(track)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
        );
      }
      return yield* streamTrackMedia({ request, config, track: track.value });
    }),
  ),
);

const coverRoute = HttpRouter.add(
  "GET",
  "/api/v1/federation/covers/:coverId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      yield* requireFederationGrant(request);
      const { coverId } = yield* coverIdPath;
      const blob = yield* findFederationCover(coverId);
      if (Option.isNone(blob)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "cover_not_found", detail: "Unknown cover" }),
        );
      }
      return yield* serveFile({
        method: request.method,
        path: blob.value.path,
        size: blob.value.size_bytes,
        etag: `"${blob.value.sha256}"`,
        contentType: blob.value.mime,
        rangeHeader: request.headers["range"],
        ifNoneMatch: request.headers["if-none-match"],
      });
    }),
  ),
);

export const federationProviderRoutes = Layer.mergeAll(catalogRoute, streamRoute, coverRoute);
