import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { disconnectPlaybackSession } from "../playback/hub.ts";
import { deleteTokenFamily } from "../repositories/api-tokens.ts";
import { deleteSessionPlaybackPlayers } from "../repositories/playback-handoff.ts";
import { insertSecurityEvent, type SecurityActor } from "../repositories/security-events.ts";
import { deleteSessionById } from "../repositories/sessions.ts";

/**
 * Deletes a token and every token created from it, with their players and backing sessions.
 * Call `disconnectTokens` with the returned ids once the outermost transaction is committed.
 */
export const removeTokenFamily = Effect.fn("Auth.removeTokenFamily")(function* (input: {
  readonly userId: string;
  readonly tokenId: string;
  readonly actor: SecurityActor;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const removed = yield* deleteTokenFamily(input);
      yield* Effect.forEach(
        removed,
        (token) =>
          Effect.gen(function* () {
            yield* deleteSessionPlaybackPlayers(token.id);
            yield* deleteSessionById(token.id);
            yield* insertSecurityEvent({
              userId: input.userId,
              kind: "token_revoked",
              actor: input.actor,
              subject: token.name,
            });
          }),
        { discard: true },
      );
      return removed.map((token) => token.id);
    }),
  );
});

export const disconnectTokens = (tokenIds: ReadonlyArray<string>) =>
  Effect.sync(() => {
    for (const tokenId of tokenIds) disconnectPlaybackSession(tokenId);
  });
