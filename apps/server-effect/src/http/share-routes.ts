import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import {
  createShareLink,
  deleteShareLink,
  listShareLinks,
  renderPublicShareHtml,
  resolvePublicShare,
} from "../repositories/shares.ts";
import { requireCsrf, requireUser } from "./guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const CreateShareBody = Schema.Struct({
  targetType: Schema.Literals(["track", "album", "playlist"]),
  targetId: Schema.String,
  expiresInDays: Schema.optional(Schema.NullOr(Schema.Number)),
});

const shareIdPath = HttpRouter.schemaPathParams(Schema.Struct({ shareId: Schema.String }));
const tokenPath = HttpRouter.schemaPathParams(Schema.Struct({ token: Schema.String }));

const listSharesRoute = HttpRouter.add(
  "GET",
  "/api/v1/shares",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const items = yield* listShareLinks(session.user.id);
      return yield* HttpServerResponse.json({ items });
    }),
  ),
);

const createShareRoute = HttpRouter.add(
  "POST",
  "/api/v1/shares",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      yield* requireCsrf(request, config, session.token);
      const raw = yield* request.json.pipe(
        Effect.mapError(() => httpError(400, "invalid_json", "Invalid JSON body")),
      );
      const body = yield* Schema.decodeUnknownEffect(CreateShareBody)(raw).pipe(
        Effect.mapError(() => httpError(422, "invalid_body", "Invalid share link payload")),
      );
      if (
        body.expiresInDays !== undefined &&
        body.expiresInDays !== null &&
        (!Number.isInteger(body.expiresInDays) ||
          body.expiresInDays < 1 ||
          body.expiresInDays > 365)
      ) {
        return yield* Effect.fail(
          httpError(422, "invalid_body", "expiresInDays must be an integer between 1 and 365"),
        );
      }
      const created = yield* createShareLink({
        userId: session.user.id,
        targetType: body.targetType,
        targetId: body.targetId,
        ...(body.expiresInDays === undefined ? {} : { expiresInDays: body.expiresInDays }),
      });
      if (created === null) {
        return yield* Effect.fail(httpError(404, "not_found", "Share target not found"));
      }
      return yield* HttpServerResponse.json(created, { status: 201 });
    }),
  ),
);

const deleteShareRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/shares/:shareId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      yield* requireCsrf(request, config, session.token);
      const { shareId } = yield* shareIdPath;
      const deleted = yield* deleteShareLink({ userId: session.user.id, shareId });
      if (!deleted) {
        return yield* Effect.fail(httpError(404, "not_found", "Unknown share link"));
      }
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

const getPublicShareRoute = HttpRouter.add(
  "GET",
  "/api/v1/public/shares/:token",
  respond(
    Effect.gen(function* () {
      const { token } = yield* tokenPath;
      const resolved = yield* resolvePublicShare(token);
      if (resolved === null) {
        return yield* Effect.fail(httpError(404, "not_found", "Unknown or expired share link"));
      }
      return yield* HttpServerResponse.json(resolved);
    }),
  ),
);

const SAFE_HOST_RE = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/;

const canonicalOriginOf = (headers: Readonly<Record<string, string | undefined>>): string => {
  const rawProto = (headers["x-forwarded-proto"] ?? "").split(",")[0]?.trim().toLowerCase();
  const proto = rawProto === "https" ? "https" : "http";
  const forwardedHost = (headers["x-forwarded-host"] ?? "").split(",")[0]?.trim() ?? "";
  const directHost = (headers["host"] ?? "").trim();
  const host = SAFE_HOST_RE.test(forwardedHost)
    ? forwardedHost
    : SAFE_HOST_RE.test(directHost)
      ? directHost
      : "sonar.local";
  return `${proto}://${host}`;
};

const renderPublicShareRoute = HttpRouter.add(
  "GET",
  "/share/:token",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { token } = yield* tokenPath;
      const resolved = yield* resolvePublicShare(token);
      if (resolved === null) {
        return HttpServerResponse.text(
          '<!doctype html><html lang="fr"><head><meta charset="utf-8" /><title>Lien introuvable — Sonar</title></head><body><main><h1>Lien de partage introuvable ou expiré</h1></main></body></html>',
          { status: 404, contentType: "text/html; charset=utf-8" },
        );
      }
      const canonicalUrl = `${canonicalOriginOf(request.headers)}/share/${encodeURIComponent(token)}`;
      return HttpServerResponse.text(renderPublicShareHtml(resolved, canonicalUrl), {
        status: 200,
        contentType: "text/html; charset=utf-8",
      });
    }),
  ),
);

export const shareRoutes = Layer.mergeAll(
  listSharesRoute,
  createShareRoute,
  deleteShareRoute,
  getPublicShareRoute,
  renderPublicShareRoute,
);
