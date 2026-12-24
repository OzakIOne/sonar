import { Effect, Option } from "effect";
import { httpError } from "../http/problem.ts";
import { nowIso } from "../ids.ts";
import { isApiTokenLive } from "../repositories/api-tokens.ts";
import {
  findSessionWithUser,
  insertApiTokenSession,
  insertServerTokenSession,
} from "../repositories/sessions.ts";
import { ServerConfig } from "./server-config.ts";
import { requireServerKeyScope } from "./server-key.ts";
import { createSessionToken, hashToken } from "./tokens.ts";

export type Credential =
  | { readonly kind: "session"; readonly token: string; readonly sessionId: string }
  | { readonly kind: "api-token"; readonly tokenId: string }
  | { readonly kind: "server-token" };

export interface CredentialOwner {
  readonly userId: string;
  readonly credential: Credential;
}

export const invalidApiToken = () =>
  httpError({
    status: 401,
    code: "invalid_api_token",
    detail: "API token is unknown, expired or revoked",
  });

export const requireSession = Effect.fn("Auth.requireSession")(function* (token: string) {
  const found = yield* findSessionWithUser(hashToken(token), nowIso());
  if (Option.isNone(found)) {
    return yield* Effect.fail(
      httpError({ status: 401, code: "unauthenticated", detail: "Session expired or unknown" }),
    );
  }
  return { user: found.value.user, session: found.value.session, token };
});

export const requireLiveCredential = Effect.fn("Auth.requireLiveCredential")(function* (
  credential: Credential,
) {
  switch (credential.kind) {
    case "session":
      yield* requireSession(credential.token);
      return;
    case "api-token":
      if (!(yield* isApiTokenLive(credential.tokenId))) {
        return yield* Effect.fail(invalidApiToken());
      }
      return;
    case "server-token": {
      const config = yield* ServerConfig;
      yield* requireServerKeyScope({ config, scope: "full" });
      return;
    }
  }
});

export const playbackSessionId = ({ userId, credential }: CredentialOwner): string => {
  switch (credential.kind) {
    case "session":
      return credential.sessionId;
    case "api-token":
      return credential.tokenId;
    case "server-token":
      return `server-token:${userId}`;
  }
};

export const openPlaybackSession = Effect.fn("Auth.openPlaybackSession")(function* (
  owner: CredentialOwner,
) {
  yield* requireLiveCredential(owner.credential);
  const id = playbackSessionId(owner);
  if (owner.credential.kind === "session") return id;
  const row = { id, unusedTokenHash: hashToken(createSessionToken()), createdAt: nowIso() };
  yield* owner.credential.kind === "api-token"
    ? insertApiTokenSession(row)
    : insertServerTokenSession({ ...row, userId: owner.userId });
  return id;
});
