import { Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { deriveCsrfToken, csrfMatches } from "../auth/tokens.ts";
import {
  changeProfile,
  getAuthStatus,
  loginAccount,
  logoutSession,
  readMe,
  requireSession,
  setupAccount,
} from "../auth/service.ts";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { HttpError, httpError } from "./problem.ts";
import { requireUser } from "./guards.ts";
import { listUsers } from "../repositories/users.ts";
import { respond } from "./respond.ts";
import { limitParam, offsetParam } from "./params.ts";

const SetupRequest = Schema.Struct({
  username: Schema.String,
  password: Schema.String,
  displayName: Schema.optional(Schema.String),
});

const LoginRequest = Schema.Struct({
  username: Schema.String,
  password: Schema.String,
});

const UpdateMeRequest = Schema.Struct({
  displayName: Schema.optional(Schema.String),
  currentPassword: Schema.optional(Schema.String),
  newPassword: Schema.optional(Schema.String),
});

const sessionToken = (request: HttpServerRequest.HttpServerRequest, config: ServerConfigShape) =>
  request.cookies[config.sessionCookie];

const csrfHeader = (request: HttpServerRequest.HttpServerRequest, config: ServerConfigShape) =>
  request.headers[config.csrfHeader];

const assertCsrf = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
  token: string,
): Effect.Effect<void, HttpError> => {
  const expected = deriveCsrfToken(config.secret, token);
  if (!csrfMatches(expected, csrfHeader(request, config))) {
    return Effect.fail(httpError(403, "csrf_missing", "X-Sonar-CSRF header is missing or invalid"));
  }
  return Effect.void;
};

const withSession = (
  response: HttpServerResponse.HttpServerResponse,
  config: ServerConfigShape,
  token: string,
) =>
  Effect.gen(function* () {
    const csrfToken = deriveCsrfToken(config.secret, token);
    const withSessionCookie = yield* HttpServerResponse.setCookie(
      response,
      config.sessionCookie,
      token,
      {
        httpOnly: true,
        secure: config.secureCookies,
        sameSite: "lax",
        path: "/",
        maxAge: Duration.millis(config.sessionTtlMs),
      },
    );
    return yield* HttpServerResponse.setCookie(withSessionCookie, config.csrfCookie, csrfToken, {
      httpOnly: false,
      secure: config.secureCookies,
      sameSite: "lax",
      path: "/",
    });
  });

const meResponse = (user: unknown, token: string, config: ServerConfigShape) =>
  ({ user, csrfToken: deriveCsrfToken(config.secret, token) }) satisfies {
    user: unknown;
    csrfToken: string;
  };

export const statusRoute = HttpRouter.add(
  "GET",
  "/api/v1/auth/status",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const config = yield* ServerConfig;
    const status = yield* getAuthStatus(sessionToken(request, config));
    return yield* HttpServerResponse.json(status);
  }).pipe(respond),
);

export const setupRoute = HttpRouter.add(
  "POST",
  "/api/v1/auth/setup",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const payload = yield* request.json.pipe(
        Effect.mapError(() => httpError(400, "invalid_body", "Body must be valid JSON")),
      );
      const body = yield* Schema.decodeUnknownEffect(SetupRequest)(payload).pipe(
        Effect.mapError(() => httpError(422, "invalid_body", "username and password are required")),
      );
      const result = yield* setupAccount({
        username: body.username,
        password: body.password,
        displayName: body.displayName,
        userAgent: request.headers["user-agent"] ?? null,
        ip: Option.getOrNull(request.remoteAddress),
      });
      const response = HttpServerResponse.jsonUnsafe(
        meResponse(result.user, result.token, config),
        { status: 201 },
      );
      return yield* withSession(response, config, result.token);
    }),
  ),
);

export const loginRoute = HttpRouter.add(
  "POST",
  "/api/v1/auth/login",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const payload = yield* request.json.pipe(
        Effect.mapError(() => httpError(400, "invalid_body", "Body must be valid JSON")),
      );
      const body = yield* Schema.decodeUnknownEffect(LoginRequest)(payload).pipe(
        Effect.mapError(() => httpError(422, "invalid_body", "username and password are required")),
      );
      const result = yield* loginAccount({
        username: body.username,
        password: body.password,
        userAgent: request.headers["user-agent"] ?? null,
        ip: Option.getOrNull(request.remoteAddress),
      });
      const response = HttpServerResponse.jsonUnsafe(meResponse(result.user, result.token, config));
      return yield* withSession(response, config, result.token);
    }),
  ),
);

export const meRoute = HttpRouter.add(
  "GET",
  "/api/v1/auth/me",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const token = sessionToken(request, config);
      if (token === undefined) {
        return yield* Effect.fail(httpError(401, "unauthenticated", "Session cookie required"));
      }
      const user = yield* readMe(token);
      return yield* HttpServerResponse.json(meResponse(user, token, config));
    }),
  ),
);

export const updateMeRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/auth/me",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const token = sessionToken(request, config);
      if (token === undefined) {
        return yield* Effect.fail(httpError(401, "unauthenticated", "Session cookie required"));
      }
      yield* requireSession(token);
      yield* assertCsrf(request, config, token);
      const payload = yield* request.json.pipe(
        Effect.mapError(() => httpError(400, "invalid_body", "Body must be valid JSON")),
      );
      const body = yield* Schema.decodeUnknownEffect(UpdateMeRequest)(payload).pipe(
        Effect.mapError(() => httpError(422, "invalid_body", "Invalid profile update")),
      );
      const user = yield* changeProfile({
        token,
        displayName: body.displayName,
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
      });
      return yield* HttpServerResponse.json(meResponse(user, token, config));
    }),
  ),
);

export const listUsersRoute = HttpRouter.add(
  "GET",
  "/api/v1/users",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      if (session.user.role !== "owner") {
        return yield* Effect.fail(httpError(403, "forbidden", "Owner only"));
      }
      const url = new URL(request.url, "http://localhost");
      const limit = yield* limitParam(url.searchParams);
      const offset = yield* offsetParam(url.searchParams);
      const listed = yield* listUsers({ limit, offset });
      const items = listed.rows.map((row) => ({
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        scrobbling: {
          enabled: row.scrobbling_enabled === 1,
          lastfmConnected: row.lastfm_connected === 1,
          lastfmUsername: row.lastfm_username,
          listenbrainzConnected: row.listenbrainz_connected === 1,
          listenbrainzUsername: null,
        },
      }));
      return yield* HttpServerResponse.json({
        items,
        total: listed.total,
        limit,
        offset,
      });
    }),
  ),
);

export const logoutRoute = HttpRouter.add(
  "POST",
  "/api/v1/auth/logout",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const token = sessionToken(request, config);
      if (token === undefined) {
        return yield* Effect.fail(httpError(401, "unauthenticated", "Session cookie required"));
      }
      yield* requireSession(token);
      yield* assertCsrf(request, config, token);
      yield* logoutSession(token);
      return yield* HttpServerResponse.expireCookie(
        HttpServerResponse.empty({ status: 204 }),
        config.sessionCookie,
        { httpOnly: true, secure: config.secureCookies, sameSite: "lax", path: "/" },
      );
    }),
  ),
);

export const authRoutes = Layer.mergeAll(
  statusRoute,
  setupRoute,
  loginRoute,
  meRoute,
  updateMeRoute,
  logoutRoute,
  listUsersRoute,
);
