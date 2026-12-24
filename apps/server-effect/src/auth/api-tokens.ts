import type { ApiTokenScope } from "@sonar/contract/domain";
import { Clock, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { insertApiToken } from "../repositories/api-tokens.ts";
import { requireSession } from "./service.ts";
import { createApiToken, hashToken } from "./tokens.ts";

const DAY_MS = 86_400_000;

const isoSeconds = (milliseconds: number): string =>
  new Date(Math.floor(milliseconds / 1000) * 1000).toISOString().replace(".000Z", "Z");

export const issueApiToken = Effect.fn("Auth.issueApiToken")(function* (input: {
  readonly sessionToken: string;
  readonly userId: string;
  readonly name: string;
  readonly scope: ApiTokenScope;
  readonly expiresInDays: number | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const token = createApiToken();
  const created = yield* sql.withTransaction(
    requireSession(input.sessionToken).pipe(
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
