import type { ApiTokenScope } from "@sonar/contract/domain";
import { Clock, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import { findApiTokenParent, insertApiToken } from "../repositories/api-tokens.ts";
import { insertSecurityEvent, type SecurityActor } from "../repositories/security-events.ts";
import * as users from "../repositories/users.ts";
import { networksWithin } from "./allowed-networks.ts";
import { invalidApiToken, requireLiveCredential, type Credential } from "./credential.ts";
import { verifyCurrentPassword } from "./current-password.ts";
import { ServerConfig } from "./server-config.ts";
import { disconnectTokens, removeTokenFamily } from "./token-families.ts";
import { createApiToken, hashToken, serverKeyFingerprint } from "./tokens.ts";

const DAY_MS = 86_400_000;

const isoSeconds = (milliseconds: number): string =>
  new Date(Math.floor(milliseconds / 1000) * 1000).toISOString().replace(".000Z", "Z");

export const issueApiToken = Effect.fn("Auth.issueApiToken")(function* (input: {
  readonly credential: Credential;
  readonly userId: string;
  readonly name: string;
  readonly scope: ApiTokenScope;
  readonly expiresInDays: number | null;
  readonly allowedNetworks: ReadonlyArray<string>;
  readonly currentPassword: string | undefined;
  readonly actor: SecurityActor;
}) {
  if (input.credential.kind === "session" && input.scope === "full") {
    if (input.currentPassword === undefined) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_body",
          detail: "currentPassword is required to create a full API token",
        }),
      );
    }
    const user = yield* users.findUserById(input.userId);
    if (Option.isNone(user)) {
      return yield* Effect.fail(
        httpError({
          status: 401,
          code: "unauthenticated",
          detail: "The account no longer exists",
        }),
      );
    }
    yield* verifyCurrentPassword({
      username: user.value.username,
      passwordHash: user.value.password_hash,
      password: input.currentPassword,
      address: input.actor.address,
    });
  }
  let fingerprint: string | null = null;
  if (input.credential.kind === "server-token") {
    const config = yield* ServerConfig;
    fingerprint = serverKeyFingerprint({ secret: config.secret, apiToken: config.apiToken });
  }
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const token = createApiToken();
  const requestedExpiresAt =
    input.expiresInDays === null ? null : isoSeconds(now + input.expiresInDays * DAY_MS);
  const created = yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* requireLiveCredential(input.credential);
      let parentId: string | null = null;
      let effectiveExpiresAt = requestedExpiresAt;
      let effectiveNetworks = input.allowedNetworks;
      if (input.credential.kind === "api-token") {
        const parent = yield* findApiTokenParent(input.credential.tokenId);
        if (Option.isNone(parent) || parent.value.userId !== input.userId) {
          return yield* Effect.fail(invalidApiToken());
        }
        parentId = parent.value.id;
        if (
          parent.value.expiresAt !== null &&
          (effectiveExpiresAt === null ||
            Date.parse(effectiveExpiresAt) > Date.parse(parent.value.expiresAt))
        ) {
          effectiveExpiresAt = parent.value.expiresAt;
        }
        if (input.allowedNetworks.length === 0) {
          effectiveNetworks = parent.value.allowedNetworks;
        } else if (
          !networksWithin({
            child: input.allowedNetworks,
            parent: parent.value.allowedNetworks,
          })
        ) {
          return yield* Effect.fail(
            httpError({
              status: 422,
              code: "invalid_body",
              detail: "A child token must stay inside its parent's networks",
            }),
          );
        }
      }
      const inserted = yield* insertApiToken({
        userId: input.userId,
        name: input.name,
        scope: input.scope,
        tokenHash: hashToken(token),
        createdAt: isoSeconds(now),
        expiresAt: effectiveExpiresAt,
        allowedNetworks: effectiveNetworks,
        parentId,
        serverKeyFingerprint: fingerprint,
      });
      if (Option.isNone(inserted)) return Option.none();
      yield* insertSecurityEvent({
        userId: input.userId,
        kind: "token_created",
        actor: input.actor,
        subject: input.name,
      });
      return inserted;
    }),
  );
  return Option.map(created, (apiToken) => ({ apiToken, token }));
});

export const revokeApiToken = Effect.fn("Auth.revokeApiToken")(function* (input: {
  readonly userId: string;
  readonly tokenId: string;
  readonly actor: SecurityActor;
}) {
  const removed = yield* removeTokenFamily(input);
  yield* disconnectTokens(removed);
  return removed.length > 0;
});
