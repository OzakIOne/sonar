import {
  SERVER_KEY_ACCESS,
  type ApiTokenScope,
  type ServerKeyAccess,
} from "@sonar/contract/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import { disconnectPlaybackSession } from "../playback/hub.ts";
import { deleteSessionPlaybackPlayers } from "../repositories/playback-handoff.ts";
import { insertSecurityEvent, type SecurityActor } from "../repositories/security-events.ts";
import {
  readServerKeyAccessSetting,
  writeServerKeyAccessSetting,
} from "../repositories/server-settings.ts";
import {
  apiTokenTablesReady,
  listServerKeyLinkedTokens,
  listServerTokenSessionIds,
  type ServerKeyLinkedToken,
} from "../repositories/server-key-tokens.ts";
import { deleteSessionById } from "../repositories/sessions.ts";
import { ServerConfig, type ServerConfigShape } from "./server-config.ts";
import { disconnectTokens, removeTokenFamily } from "./token-families.ts";
import { serverKeyFingerprint } from "./tokens.ts";

const ServerKeyAccessSchema = Schema.Literals(SERVER_KEY_ACCESS);
const isServerKeyAccess = Schema.is(ServerKeyAccessSchema);

export const apiTokenScopeRank: Readonly<Record<ApiTokenScope, number>> = {
  read: 0,
  write: 1,
  full: 2,
};

export const startupServerKeyActor: SecurityActor = {
  kind: "server_key",
  tokenId: null,
  name: null,
  address: null,
};

export const resolveServerKeyAccess = (input: {
  readonly config: Pick<ServerConfigShape, "apiToken" | "apiTokenScope">;
  readonly stored: string | undefined;
}): ServerKeyAccess => {
  if (input.config.apiToken.length === 0) return "off";
  const ceiling = input.config.apiTokenScope;
  if (input.stored === undefined) return ceiling;
  if (!isServerKeyAccess(input.stored)) return "off";
  if (input.stored === "off") return "off";
  return apiTokenScopeRank[input.stored] < apiTokenScopeRank[ceiling] ? input.stored : ceiling;
};

export const readEffectiveServerKeyAccess = Effect.fn("Auth.readEffectiveServerKeyAccess")(
  function* (config: Pick<ServerConfigShape, "apiToken" | "apiTokenScope">) {
    const stored = yield* readServerKeyAccessSetting();
    return resolveServerKeyAccess({ config, stored: Option.getOrUndefined(stored) });
  },
);

export const requireServerKeyScope = Effect.fn("Auth.requireServerKeyScope")(function* (input: {
  readonly config: Pick<ServerConfigShape, "apiToken" | "apiTokenScope">;
  readonly scope: ApiTokenScope;
}) {
  const access = yield* readEffectiveServerKeyAccess(input.config);
  if (access === "off") {
    return yield* Effect.fail(
      httpError({
        status: 401,
        code: "invalid_api_token",
        detail: "API token is unknown, expired or revoked",
      }),
    );
  }
  if (apiTokenScopeRank[access] < apiTokenScopeRank[input.scope]) {
    return yield* Effect.fail(
      httpError({
        status: 403,
        code: "insufficient_scope",
        detail: `API token with the ${input.scope} scope required`,
      }),
    );
  }
  return access;
});

export const saveServerKeyAccess = (access: ServerKeyAccess) => writeServerKeyAccessSetting(access);

export interface ServerKeyReconcileResult {
  readonly tokenIds: ReadonlyArray<string>;
  readonly serverSessionIds: ReadonlyArray<string>;
}

const shouldRevoke = (input: {
  readonly token: ServerKeyLinkedToken;
  readonly access: ServerKeyAccess;
  readonly currentFingerprint: string | null;
}): boolean => {
  if (input.currentFingerprint === null || input.access === "off") return true;
  if (input.token.fingerprint !== input.currentFingerprint) return true;
  return apiTokenScopeRank[input.token.scope] > apiTokenScopeRank[input.access];
};

export const reconcileServerKeyTokens = Effect.fn("Auth.reconcileServerKeyTokens")(
  function* (input: {
    readonly config: ServerConfigShape;
    readonly access: ServerKeyAccess;
    readonly actor: SecurityActor;
  }) {
    const linked = yield* listServerKeyLinkedTokens();
    const currentFingerprint =
      input.config.apiToken.length === 0
        ? null
        : serverKeyFingerprint({ secret: input.config.secret, apiToken: input.config.apiToken });
    const targets = linked.filter((token) =>
      shouldRevoke({ token, access: input.access, currentFingerprint }),
    );
    const families = yield* Effect.forEach(
      targets,
      (token) =>
        removeTokenFamily({
          userId: token.userId,
          tokenId: token.id,
          actor: input.actor,
        }),
      { concurrency: 1 },
    );
    const tokenIds = families.flat();
    const serverSessionIds =
      input.config.apiToken.length === 0 || input.access !== "full"
        ? yield* listServerTokenSessionIds()
        : [];
    yield* Effect.forEach(
      serverSessionIds,
      (sessionId) =>
        deleteSessionPlaybackPlayers(sessionId).pipe(Effect.andThen(deleteSessionById(sessionId))),
      { discard: true },
    );
    return { tokenIds, serverSessionIds } satisfies ServerKeyReconcileResult;
  },
);

export const disconnectServerKeyReconcile = Effect.fn("Auth.disconnectServerKeyReconcile")(
  function* (result: ServerKeyReconcileResult) {
    yield* disconnectTokens(result.tokenIds);
    yield* Effect.sync(() => {
      for (const sessionId of result.serverSessionIds) disconnectPlaybackSession(sessionId);
    });
  },
);

export const reconcileServerKeyOnStartup = Effect.fn("Auth.reconcileServerKeyOnStartup")(
  function* () {
    if (!(yield* apiTokenTablesReady())) return;
    const config = yield* ServerConfig;
    const access = yield* readEffectiveServerKeyAccess(config);
    const result = yield* reconcileServerKeyTokens({
      config,
      access,
      actor: startupServerKeyActor,
    });
    yield* disconnectServerKeyReconcile(result);
  },
);

export const writeServerKeyChangedEvent = Effect.fn("Auth.writeServerKeyChangedEvent")(
  function* (input: {
    readonly userId: string;
    readonly actor: SecurityActor;
    readonly access: ServerKeyAccess;
  }) {
    yield* insertSecurityEvent({
      userId: input.userId,
      kind: "server_key_changed",
      actor: input.actor,
      subject: input.access,
    });
  },
);

export const updateServerKeyAccess = Effect.fn("Auth.updateServerKeyAccess")(function* (input: {
  readonly config: ServerConfigShape;
  readonly access: ServerKeyAccess;
  readonly actor: SecurityActor;
  readonly userId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const result = yield* sql.withTransaction(
    Effect.gen(function* () {
      const before = yield* readEffectiveServerKeyAccess(input.config);
      if (before === input.access) {
        return {
          tokenIds: [],
          serverSessionIds: [],
        } satisfies ServerKeyReconcileResult;
      }
      yield* saveServerKeyAccess(input.access);
      const reconciled = yield* reconcileServerKeyTokens({
        config: input.config,
        access: input.access,
        actor: input.actor,
      });
      yield* writeServerKeyChangedEvent({
        userId: input.userId,
        actor: input.actor,
        access: input.access,
      });
      return reconciled;
    }),
  );
  yield* disconnectServerKeyReconcile(result);
  return result;
});
