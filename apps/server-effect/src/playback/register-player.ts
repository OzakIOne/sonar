import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { openPlaybackSession, type CredentialOwner } from "../auth/credential.ts";
import { registerPlaybackPlayer } from "../repositories/playback-handoff.ts";

export const registerOwnedPlaybackPlayer = Effect.fn("Playback.registerOwnedPlayer")(
  function* (input: { readonly owner: CredentialOwner; readonly name: string }) {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      openPlaybackSession(input.owner).pipe(
        Effect.flatMap((sessionId) =>
          registerPlaybackPlayer({ userId: input.owner.userId, sessionId, name: input.name }),
        ),
      ),
    );
  },
);
