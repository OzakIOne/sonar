import { ACQUISITION_PROVIDERS, type AcquisitionProvider } from "@sonar/contract/domain";
import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { BackgroundRuntime } from "../background/runtime.ts";
import { createHash } from "node:crypto";
import { extname } from "node:path";
import {
  cacheStats,
  cancelAcquisition,
  clearCache,
  createAcquisitionRequest,
  discover,
  ensureRemoteCache,
  runAcquisition,
} from "../acquisition/service.ts";
import { serveFile } from "../media/serve.ts";
import { originalContentType } from "../media/service.ts";
import * as acquisitions from "../repositories/acquisitions.ts";
import { requireCsrf, requireOwner, requireUser, sessionToken } from "./guards.ts";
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

const ProviderName = Schema.Literals(ACQUISITION_PROVIDERS);
const decodeProvider = Schema.decodeUnknownOption(ProviderName);
const CreateRequest = Schema.Struct({
  provider: ProviderName,
  providerId: Schema.String,
  query: Schema.optional(Schema.NullOr(Schema.String)),
});

const requireMutation = (request: HttpServerRequest.HttpServerRequest, config: ServerConfigShape) =>
  Effect.gen(function* () {
    const session = yield* requireOwner(request, config);
    const token = sessionToken(request, config) ?? "";
    yield* requireCsrf(request, config, token);
    return session;
  });

const contentTypeForPath = (filePath: string): string =>
  originalContentType(extname(filePath).replace(/^\./, "").toLowerCase());

export const discoverRoute = HttpRouter.add(
  "GET",
  "/api/v1/discover/search",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const params = urlOf(request).searchParams;
      const q = textParam(params, "q");
      if (q === undefined)
        return yield* Effect.fail(httpError(422, "invalid_body", "q is required"));
      const rawProviders = params.getAll("providers");
      const providers: ReadonlyArray<AcquisitionProvider> | undefined =
        rawProviders.length === 0
          ? undefined
          : rawProviders.flatMap((value) =>
              Option.match(decodeProvider(value), {
                onNone: () => [],
                onSome: (parsed) => [parsed],
              }),
            );
      const limit = yield* limitParam(params);
      const results = yield* discover({ query: q, providers, limit, config });
      return yield* HttpServerResponse.json({
        items: results,
        total: results.length,
        limit,
        offset: 0,
      });
    }),
  ),
);

export const createRequestRoute = HttpRouter.add(
  "POST",
  "/api/v1/acquisition/requests",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const payload = yield* readJson(request);
      const body = yield* Schema.decodeUnknownEffect(CreateRequest)(payload).pipe(
        Effect.mapError(() => httpError(422, "invalid_body", "Invalid acquisition request")),
      );
      const idempotencyKey = request.headers["idempotency-key"] ?? null;
      const endpoint = "/api/v1/acquisition/requests";
      const requestHash = createHash("sha256").update(JSON.stringify(body)).digest("hex");

      if (idempotencyKey !== null) {
        const stored = yield* acquisitions.getIdempotency(endpoint, idempotencyKey);
        if (stored._tag === "Some") {
          if (stored.value.requestHash !== requestHash) {
            return yield* Effect.fail(
              httpError(409, "idempotency_conflict", "Idempotency key reused with another body"),
            );
          }
          return yield* HttpServerResponse.json(stored.value.body, { status: stored.value.status });
        }
      }

      const outcome = yield* createAcquisitionRequest({
        userId: session.user.id,
        provider: body.provider,
        providerId: body.providerId,
        query: body.query ?? null,
        config,
      });

      if (idempotencyKey !== null) {
        yield* acquisitions.putIdempotency({
          endpoint,
          key: idempotencyKey,
          requestHash,
          status: outcome.status,
          body: outcome.body,
        });
      }

      if (outcome.requestId !== null && outcome.jobId !== null) {
        const requestId = outcome.requestId;
        const jobId = outcome.jobId;
        const background = yield* BackgroundRuntime;
        yield* background.spawn(
          runAcquisition({ requestId, jobId, config }).pipe(Effect.withSpan("acquisition.run")),
        );
      }
      return yield* HttpServerResponse.json(outcome.body, { status: outcome.status });
    }),
  ),
);

export const listRequestsRoute = HttpRouter.add(
  "GET",
  "/api/v1/acquisition/requests",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const params = urlOf(request).searchParams;
      const result = yield* acquisitions.listRequests({
        status: textParam(params, "status"),
        limit: yield* limitParam(params),
        offset: yield* offsetParam(params),
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const getRequestRoute = HttpRouter.add(
  "GET",
  "/api/v1/acquisition/requests/:requestId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const parts = pathParts(urlOf(request));
      const found = yield* acquisitions.getRequest(parts[parts.length - 1] ?? "");
      if (found._tag === "None") {
        return yield* Effect.fail(
          httpError(404, "request_not_found", "Unknown acquisition request"),
        );
      }
      return yield* HttpServerResponse.json(found.value);
    }),
  ),
);

export const cancelRequestRoute = HttpRouter.add(
  "POST",
  "/api/v1/acquisition/requests/:requestId/cancel",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const parts = pathParts(urlOf(request));
      const outcome = yield* cancelAcquisition({
        userId: session.user.id,
        requestId: parts[parts.length - 2] ?? "",
      });
      if (outcome === null) {
        return yield* Effect.fail(
          httpError(404, "request_not_found", "Unknown acquisition request"),
        );
      }
      return yield* HttpServerResponse.json(outcome.request);
    }),
  ),
);

export const cacheRoute = HttpRouter.add(
  "GET",
  "/api/v1/cache",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const stats = yield* cacheStats(config);
      const entries = yield* acquisitions.listMediaCache;
      const items = entries.map((entry) => ({
        id: entry.id,
        provider: entry.provider,
        providerId: entry.provider_id,
        path: entry.path,
        sizeBytes: entry.size_bytes,
        lastAccessedAt: entry.last_accessed_at,
        expiresAt: entry.expires_at,
      }));
      return yield* HttpServerResponse.json({
        ...stats,
        items,
        total: items.length,
        limit: items.length,
        offset: 0,
      });
    }),
  ),
);

export const clearCacheRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/cache",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireMutation(request, config);
      const cleared = yield* clearCache(config);
      return yield* HttpServerResponse.json(cleared);
    }),
  ),
);

export const remoteStreamRoute = HttpRouter.add(
  "GET",
  "/api/v1/stream/remote/:provider/:providerId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const parts = pathParts(urlOf(request));
      const providerId = parts[parts.length - 1] ?? "";
      const provider = decodeProvider(parts[parts.length - 2] ?? "");
      if (Option.isNone(provider)) {
        return yield* Effect.fail(httpError(404, "provider_not_found", "Unknown provider"));
      }
      const entry = yield* ensureRemoteCache({
        provider: provider.value,
        providerId,
        config,
      });
      return yield* serveFile({
        method: request.method,
        path: entry.path,
        size: entry.size_bytes,
        etag: `"${entry.id}-remote"`,
        contentType: contentTypeForPath(entry.path),
        rangeHeader: request.headers["range"],
        ifNoneMatch: request.headers["if-none-match"],
        cacheControl: "private, max-age=300",
      });
    }),
  ),
);

export const acquisitionRoutes = Layer.mergeAll(
  discoverRoute,
  createRequestRoute,
  listRequestsRoute,
  getRequestRoute,
  cancelRequestRoute,
  cacheRoute,
  clearCacheRoute,
  remoteStreamRoute,
);
