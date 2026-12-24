import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { deleteFederationGrant, insertFederationGrant } from "../repositories/federation-grants.ts";
import { insertSecurityEvent, type SecurityActor } from "../repositories/security-events.ts";

export const createFederationGrant = Effect.fn("Federation.createGrant")(function* (input: {
  readonly ownerId: string | null;
  readonly actor: SecurityActor;
  readonly name: string;
  readonly tokenHash: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const grant = yield* insertFederationGrant({
        name: input.name,
        tokenHash: input.tokenHash,
      });
      if (input.ownerId !== null) {
        yield* insertSecurityEvent({
          userId: input.ownerId,
          kind: "federation_grant_created",
          actor: input.actor,
          subject: grant.name,
        });
      }
      return grant;
    }),
  );
});

export const revokeFederationGrant = Effect.fn("Federation.revokeGrant")(function* (input: {
  readonly ownerId: string | null;
  readonly actor: SecurityActor;
  readonly grantId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const removed = yield* deleteFederationGrant(input.grantId);
      if (Option.isNone(removed)) return false;
      if (input.ownerId !== null) {
        yield* insertSecurityEvent({
          userId: input.ownerId,
          kind: "federation_grant_revoked",
          actor: input.actor,
          subject: removed.value.name,
        });
      }
      return true;
    }),
  );
});
