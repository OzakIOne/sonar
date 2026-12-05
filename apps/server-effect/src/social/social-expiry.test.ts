import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, Result } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { afterEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { SocialRooms } from "./rooms.ts";
import { TasteBlends } from "./taste-blends.ts";

const HOST = "00000000-0000-7000-8000-000000000301";
const GUEST = "00000000-0000-7000-8000-000000000302";
const START = Date.parse("2026-12-05T10:00:00Z");

let filename = "";

afterEach(async () => {
  for (const suffix of ["", "-wal", "-shm"]) await rm(`${filename}${suffix}`, { force: true });
});

const run = <A, E>(
  program: Effect.Effect<
    A,
    E,
    SocialRooms | TasteBlends | SqlClient.SqlClient | TestClock.TestClock
  >,
) => {
  filename = join(tmpdir(), `sonar-social-clock-${randomUUID()}.db`);
  const database = databaseLayer({ filename });
  const services = Layer.mergeAll(
    database,
    Layer.merge(SocialRooms.layer, TasteBlends.layer).pipe(Layer.provide(database)),
    TestClock.layer(),
  );
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* runMigrations;
      yield* TestClock.setTime(START);
      const sql = yield* SqlClient.SqlClient;
      for (const [id, username] of [
        [HOST, "host"],
        [GUEST, "guest"],
      ] as const) {
        yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
          VALUES (${id}, ${username}, ${username}, 'hash', 'member', '2026-01-01T00:00:00Z')`;
      }
      return yield* program;
    }).pipe(Effect.provide(services)),
  );
};

describe("P5 invitation deadlines under a controlled clock", () => {
  test("an unused room invitation expires after one hour and grants nothing", async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const rooms = yield* SocialRooms;
        const created = yield* rooms.create({ hostId: HOST, recipientUsername: "guest" });
        yield* TestClock.adjust("59 minutes");
        const beforeDeadline = yield* rooms.previewInvitation({
          userId: GUEST,
          invitationId: created.invitationId,
        });
        yield* TestClock.adjust("1 minute");
        const preview = yield* Effect.result(
          rooms.previewInvitation({ userId: GUEST, invitationId: created.invitationId }),
        );
        const accept = yield* Effect.result(
          rooms.acceptInvitation({ userId: GUEST, invitationId: created.invitationId }),
        );
        const guestRooms = yield* rooms.list({ userId: GUEST, limit: 50, offset: 0 });
        const hostRooms = yield* rooms.list({ userId: HOST, limit: 50, offset: 0 });
        return { created, beforeDeadline, preview, accept, guestRooms, hostRooms };
      }),
    );
    expect(outcome.created.expiresAt).toBe("2026-12-05T11:00:00Z");
    expect(outcome.beforeDeadline.expiresAt).toBe("2026-12-05T11:00:00Z");
    expect(Result.isFailure(outcome.preview)).toBe(true);
    expect(Result.isFailure(outcome.accept)).toBe(true);
    expect(outcome.guestRooms.items).toEqual([]);
    expect(outcome.hostRooms.items).toEqual([
      { kind: "hosted", roomId: outcome.created.roomId, invitationId: null },
    ]);
  });

  test("an edit key replays for 24 hours, then counts as a new edit", async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const rooms = yield* SocialRooms;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO tracks (id, title, duration_ms, path, format, added_at, updated_at)
          VALUES ('00000000-0000-7000-8000-000000000501', 'Track', 1000, '/lib/t.flac', 'flac',
                  '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
        const created = yield* rooms.create({ hostId: HOST, recipientUsername: "guest" });
        const mutation = {
          userId: HOST,
          roomId: created.roomId,
          idempotencyKey: "6f1c2a4e-3b5d-4c7e-8f90-123456789abc",
          mutation: {
            expectedVersion: 1,
            edit: { kind: "append" as const, trackId: "00000000-0000-7000-8000-000000000501" },
          },
        };
        yield* rooms.mutate(mutation);
        yield* TestClock.adjust("23 hours");
        yield* rooms.mutate(mutation);
        const withinWindow = yield* rooms.read({ userId: HOST, roomId: created.roomId });
        yield* TestClock.adjust("1 hour");
        yield* TestClock.adjust("1 second");
        const late = yield* Effect.result(rooms.mutate(mutation));
        return { withinWindow, late };
      }),
    );
    expect(outcome.withinWindow.queue).toHaveLength(1);
    expect(outcome.withinWindow.queueVersion).toBe(2);
    expect(Result.isFailure(outcome.late)).toBe(true);
    if (Result.isFailure(outcome.late)) {
      expect(outcome.late.failure).toMatchObject({
        _tag: "RoomQueueConflict",
        reason: "room_queue_stale",
      });
    }
  });

  test("an accepted guest keeps access after the acceptance deadline", async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const rooms = yield* SocialRooms;
        const created = yield* rooms.create({ hostId: HOST, recipientUsername: "guest" });
        yield* rooms.acceptInvitation({ userId: GUEST, invitationId: created.invitationId });
        yield* TestClock.adjust("3 hours");
        return yield* rooms.read({ userId: GUEST, roomId: created.roomId });
      }),
    );
    expect(outcome.guest).toEqual({ id: GUEST, displayName: "guest" });
  });

  test("a taste invitation expires unanswered, but an active blend outlives the deadline", async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const blends = yield* TasteBlends;
        const expiring = yield* blends.invite({ inviterId: HOST, recipientUsername: "guest" });
        const kept = yield* blends.invite({ inviterId: HOST, recipientUsername: "guest" });
        yield* blends.accept({ userId: GUEST, blendId: kept.blendId });
        yield* TestClock.adjust("61 minutes");
        const late = yield* Effect.result(
          blends.accept({ userId: GUEST, blendId: expiring.blendId }),
        );
        const result = yield* blends.result({ userId: HOST, blendId: kept.blendId });
        const listed = yield* blends.list({ userId: GUEST, limit: 50, offset: 0 });
        return { late, result, listed, kept };
      }),
    );
    expect(Result.isFailure(outcome.late)).toBe(true);
    expect(outcome.result).toEqual({ state: "insufficient_signal", basis: "favorites" });
    expect(outcome.listed.items).toEqual([
      { kind: "active", blendId: outcome.kept.blendId, peer: { id: HOST, displayName: "host" } },
    ]);
  });
});
