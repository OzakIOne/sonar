import type { ApiTokenScope } from "@sonar/contract/domain";
import { Clock, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { disconnectPlaybackSession } from "../playback/hub.ts";
import { deleteApiToken, insertApiToken } from "../repositories/api-tokens.ts";
import { deleteSessionPlaybackPlayers } from "../repositories/playback-handoff.ts";
import { deleteSessionById } from "../repositories/sessions.ts";
import { requireLiveCredential, type Credential } from "./credential.ts";
import { createApiToken, hashToken } from "./tokens.ts";

const DAY_MS = 86_400_000;

const isoSeconds = (milliseconds: number): string =>
  new Date(Math.floor(milliseconds / 1000) * 1000).toISOString().replace(".000Z", "Z");

export const issueApiToken = Effect.fn("Auth.issueApiToken")(function* (input: {
  readonly credential: Credential;
  readonly userId: string;
  readonly name: string;
  readonly scope: ApiTokenScope;
  readonly expiresInDays: number | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const token = createApiToken();
  const created = yield* sql.withTransaction(
    requireLiveCredential(input.credential).pipe(
      Effect.andThen(
        insertApiToken({
          userId: input.userId,
          name: input.name,
          scope: input.scope,
          tokenHash: hashToken(token),
          createdAt: isoSeconds(now),
          expiresAt:
            input.expiresInDays === null ? null : isoSeconds(now + input.expiresInDays * DAY_MS),
        }),
      ),
    ),
  );
  return Option.map(created, (apiToken) => ({ apiToken, token }));
});

export const revokeApiToken = Effect.fn("Auth.revokeApiToken")(function* (input: {
  readonly userId: string;
  readonly tokenId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const removed = yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* deleteApiToken(input))) return false;
      yield* deleteSessionPlaybackPlayers(input.tokenId);
      yield* deleteSessionById(input.tokenId);
      return true;
    }),
  );
  if (removed) yield* Effect.sync(() => disconnectPlaybackSession(input.tokenId));
  return removed;
});
