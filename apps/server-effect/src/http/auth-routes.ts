import { Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { deriveCsrfToken } from "../auth/tokens.ts";
import {
  changeProfile,
  getAuthStatus,
  loginAccount,
  logoutSession,
  readMe,
  setupAccount,
  type PublicUser,
} from "../auth/service.ts";
import { createMember, deleteMember, listAccounts, updateMember } from "../auth/members.ts";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import {
  credentialOwner,
  requireFullRead,
  requireFullWrite,
  requireOwnerFullRead,
  requireOwnerFullWrite,
  type Access,
} from "./access-guards.ts";
import { requireUserSession, sessionToken } from "./guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { limitParam, offsetParam } from "./params.ts";
import { requestUrl } from "./request.ts";

const SetupRequest = Schema.Struct({
  username: Schema.String,
  password: Schema.String,
  displayName: Schema.optional(Schema.String),
});

const LoginRequest = Schema.Struct({
  username: Schema.String.check(Schema.isBetweenLength(1, 64)),
  password: Schema.String.check(Schema.isBetweenLength(1, 256)),
});

const UpdateMeRequest = Schema.Struct({
  displayName: Schema.optional(Schema.String),
  currentPassword: Schema.optional(Schema.String.check(Schema.isBetweenLength(0, 256))),
  newPassword: Schema.optional(Schema.String),
});

const CreateUserRequest = Schema.Struct({
  username: Schema.String,
  password: Schema.String,
  displayName: Schema.optional(Schema.String),
});

const UpdateUserRequest = Schema.Struct({
  displayName: Schema.optional(Schema.String),
  password: Schema.optional(Schema.String),
});

const cookieOptions = (config: ServerConfigShape) => {
  const crossOrigin = config.allowedOrigins.length > 0;
  return {
    secure: crossOrigin || config.secureCookies,
    sameSite: crossOrigin ? ("none" as const) : ("lax" as const),
    path: "/",
  };
};

const withSession = (input: {
  readonly response: HttpServerResponse.HttpServerResponse;
  readonly config: ServerConfigShape;
  readonly token: string;
}) =>
  Effect.gen(function* () {
    const csrfToken = deriveCsrfToken(input.config.secret, input.token);
    const base = cookieOptions(input.config);
    const withSessionCookie = yield* HttpServerResponse.setCookie(
      input.response,
      input.config.sessionCookie,
      input.token,
      {
        httpOnly: true,
        ...base,
        maxAge: Duration.millis(input.config.sessionTtlMs),
      },
    );
    return yield* HttpServerResponse.setCookie(
      withSessionCookie,
      input.config.csrfCookie,
      csrfToken,
      {
        httpOnly: false,
        ...base,
      },
    );
  });

const meResponse = (input: {
  readonly user: PublicUser;
  readonly token: string;
  readonly config: ServerConfigShape;
}) => ({
  user: input.user,
  csrfToken: deriveCsrfToken(input.config.secret, input.token),
});

const accessCsrfToken = (input: {
  readonly access: Access;
  readonly config: ServerConfigShape;
}): string | null =>
  input.access.credential.kind === "session"
    ? deriveCsrfToken(input.config.secret, input.access.credential.token)
    : null;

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
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Body must be valid JSON" }),
        ),
      );
      const body = yield* Schema.decodeUnknownEffect(SetupRequest)(payload).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "username and password are required",
          }),
        ),
      );
      const result = yield* setupAccount({
        username: body.username,
        password: body.password,
        displayName: body.displayName,
        userAgent: request.headers["user-agent"] ?? null,
        ip: Option.getOrNull(request.remoteAddress),
      });
      const response = HttpServerResponse.jsonUnsafe(
        meResponse({ user: result.user, token: result.token, config }),
        { status: 201 },
      );
      return yield* withSession({ response, config, token: result.token });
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
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Body must be valid JSON" }),
        ),
      );
      const body = yield* Schema.decodeUnknownEffect(LoginRequest)(payload).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "username and password are required",
          }),
        ),
      );
      const result = yield* loginAccount({
        username: body.username,
        password: body.password,
        userAgent: request.headers["user-agent"] ?? null,
        ip: Option.getOrNull(request.remoteAddress),
      });
      const response = HttpServerResponse.jsonUnsafe(
        meResponse({ user: result.user, token: result.token, config }),
      );
      return yield* withSession({ response, config, token: result.token });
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
      const access = yield* requireFullRead(request, config);
      const user = yield* readMe(credentialOwner(access));
      return yield* HttpServerResponse.json({
        user,
        csrfToken: accessCsrfToken({ access, config }),
      });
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
      const access = yield* requireFullWrite(request, config);
      const payload = yield* request.json.pipe(
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Body must be valid JSON" }),
        ),
      );
      const body = yield* Schema.decodeUnknownEffect(UpdateMeRequest)(payload).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid profile update" }),
        ),
      );
      const user = yield* changeProfile({
        ...credentialOwner(access),
        actor: access.actor,
        ip: Option.getOrNull(request.remoteAddress),
        displayName: body.displayName,
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
      });
      return yield* HttpServerResponse.json({
        user,
        csrfToken: accessCsrfToken({ access, config }),
      });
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
      yield* requireOwnerFullRead(request, config);
      const url = requestUrl(request);
      const limit = yield* limitParam(url.searchParams);
      const offset = yield* offsetParam(url.searchParams);
      return yield* HttpServerResponse.json(yield* listAccounts({ limit, offset }));
    }),
  ),
);

const ownerAccess = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  const access = yield* requireOwnerFullWrite(request, config);
  return { request, access };
});

const readBody = <S extends Schema.Decoder<unknown, never>>(
  request: HttpServerRequest.HttpServerRequest,
  schema: S,
) =>
  Effect.gen(function* () {
    const payload = yield* request.json.pipe(
      Effect.mapError(() =>
        httpError({ status: 400, code: "invalid_body", detail: "Body must be valid JSON" }),
      ),
    );
    return yield* Schema.decodeUnknownEffect(schema)(payload, { onExcessProperty: "error" }).pipe(
      Effect.mapError(() =>
        httpError({ status: 422, code: "invalid_body", detail: "Invalid account payload" }),
      ),
    );
  });

const userIdPath = HttpRouter.schemaPathParams(Schema.Struct({ userId: Schema.String }));

export const createUserRoute = HttpRouter.add(
  "POST",
  "/api/v1/users",
  respond(
    Effect.gen(function* () {
      const { request, access } = yield* ownerAccess;
      const body = yield* readBody(request, CreateUserRequest);
      const user = yield* createMember({
        ownerId: access.user.id,
        actor: access.actor,
        username: body.username,
        password: body.password,
        displayName: body.displayName,
      });
      return yield* HttpServerResponse.json(user, { status: 201 });
    }),
  ),
);

export const updateUserRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/users/:userId",
  respond(
    Effect.gen(function* () {
      const { request, access } = yield* ownerAccess;
      const body = yield* readBody(request, UpdateUserRequest);
      const user = yield* updateMember({
        ownerId: access.user.id,
        actor: access.actor,
        userId: (yield* userIdPath).userId,
        displayName: body.displayName,
        password: body.password,
      });
      return yield* HttpServerResponse.json(user);
    }),
  ),
);

export const deleteUserRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/users/:userId",
  respond(
    Effect.gen(function* () {
      const { access } = yield* ownerAccess;
      yield* deleteMember({
        ownerId: access.user.id,
        actor: access.actor,
        userId: (yield* userIdPath).userId,
      });
      return HttpServerResponse.empty({ status: 204 });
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
      const token = (yield* requireUserSession(request, config)).token;
      yield* logoutSession(token);
      return yield* HttpServerResponse.expireCookie(
        HttpServerResponse.empty({ status: 204 }),
        config.sessionCookie,
        { httpOnly: true, ...cookieOptions(config) },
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
  createUserRoute,
  updateUserRoute,
  deleteUserRoute,
);
