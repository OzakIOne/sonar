import {
  SECURITY_ACTOR_KINDS,
  SECURITY_ALERT_KINDS,
  SECURITY_EVENT_KINDS,
  type SecurityActorKind,
  type SecurityEventKind,
} from "@sonar/contract/domain";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRows } from "../db/decode.ts";
import { nowIso, uuidv7 } from "../ids.ts";

const RETENTION_MS = 365 * 86_400_000;
const ALERT_LIMIT = 50;

export interface SecurityActor {
  readonly kind: SecurityActorKind;
  readonly tokenId: string | null;
  readonly name: string | null;
  readonly address: string | null;
}

const SecurityEventRow = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(SECURITY_EVENT_KINDS),
  actorKind: Schema.Literals(SECURITY_ACTOR_KINDS),
  actorTokenId: Schema.NullOr(Schema.String),
  actorName: Schema.NullOr(Schema.String),
  address: Schema.NullOr(Schema.String),
  subject: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  seenAt: Schema.NullOr(Schema.String),
});

const toSecurityEvent = (row: typeof SecurityEventRow.Type) => ({
  id: row.id,
  kind: row.kind,
  actor: { kind: row.actorKind, tokenId: row.actorTokenId, name: row.actorName },
  address: row.address,
  subject: row.subject,
  createdAt: row.createdAt,
  seenAt: row.seenAt,
});

const oldestKept = (now: string): string =>
  new Date(Date.parse(now) - RETENTION_MS).toISOString().replace(".000Z", "Z");

/** `userId` is the account whose log shows the event. Run it in the transaction of the action. */
export const insertSecurityEvent = Effect.fn("SecurityEvents.insert")(function* (input: {
  readonly userId: string;
  readonly kind: SecurityEventKind;
  readonly actor: SecurityActor;
  readonly subject: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = nowIso();
  yield* sql`
    DELETE FROM security_events
    WHERE user_id = ${input.userId} AND created_at < ${oldestKept(now)}`;
  yield* sql`
    INSERT INTO security_events
      (id, user_id, kind, actor_kind, actor_token_id, actor_name, address, subject, created_at)
    VALUES (${uuidv7()}, ${input.userId}, ${input.kind}, ${input.actor.kind},
      ${input.actor.tokenId}, ${input.actor.name}, ${input.actor.address}, ${input.subject}, ${now})`;
});

const selectColumns = `id, kind, actor_kind AS "actorKind", actor_token_id AS "actorTokenId",
  actor_name AS "actorName", address, subject, created_at AS "createdAt", seen_at AS "seenAt"`;

export const listSecurityEvents = Effect.fn("SecurityEvents.list")(function* (input: {
  readonly userId: string;
  readonly limit: number;
  readonly offset: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const oldest = oldestKept(nowIso());
  const rows = yield* decodeRows(
    SecurityEventRow,
    yield* sql`
      SELECT ${sql.literal(selectColumns)} FROM security_events
      WHERE user_id = ${input.userId} AND created_at >= ${oldest}
      ORDER BY id DESC LIMIT ${input.limit} OFFSET ${input.offset}`,
  );
  const totals = yield* sql<{ total: number }>`
    SELECT COUNT(*) AS total FROM security_events
    WHERE user_id = ${input.userId} AND created_at >= ${oldest}`;
  return {
    items: rows.map(toSecurityEvent),
    total: totals[0]?.total ?? 0,
    limit: input.limit,
    offset: input.offset,
  };
});

export const listUnseenSecurityAlerts = Effect.fn("SecurityEvents.listUnseen")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const oldest = oldestKept(nowIso());
  const rows = yield* decodeRows(
    SecurityEventRow,
    yield* sql`
      SELECT ${sql.literal(selectColumns)} FROM security_events
      WHERE user_id = ${userId} AND created_at >= ${oldest} AND seen_at IS NULL
        AND ${sql.in("kind", SECURITY_ALERT_KINDS)}
      ORDER BY id DESC LIMIT ${ALERT_LIMIT}`,
  );
  return rows.map(toSecurityEvent);
});

export const markSecurityEventsSeen = Effect.fn("SecurityEvents.markSeen")(function* (input: {
  readonly userId: string;
  readonly eventIds: ReadonlyArray<string>;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE security_events SET seen_at = ${nowIso()}
    WHERE user_id = ${input.userId} AND seen_at IS NULL AND ${sql.in("id", input.eventIds)}`;
});
