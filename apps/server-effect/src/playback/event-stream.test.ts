import { Effect, Fiber, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { keepPlaybackStreamWhileActive } from "./event-stream.ts";

test("ends the event stream at the first heartbeat after the session expires", async () => {
  const pings = await Effect.runPromise(
    Effect.gen(function* () {
      yield* runMigrations;
      const sql = yield* SqlClient.SqlClient;
      const createdAt = "1970-01-01T00:00:00.000Z";
      yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
        VALUES ('owner', 'owner', 'Owner', 'hash', 'owner', ${createdAt})`;
      yield* sql`INSERT INTO sessions (id, user_id, token_hash, created_at, last_used_at, expires_at)
        VALUES ('session', 'owner', 'hash', ${createdAt}, ${createdAt}, '1970-01-01T00:01:00.000Z')`;
      yield* sql`INSERT INTO playback_players (id, user_id, session_id, name, proof_hash, created_at)
        VALUES ('player', 'owner', 'session', 'Salon', 'proof', ${createdAt})`;
      const stream = yield* keepPlaybackStreamWhileActive({
        events: Stream.never,
        playerId: "player",
        heartbeat: "25 seconds",
      });
      const reading = yield* Effect.forkChild(Stream.runCollect(stream));
      yield* TestClock.adjust("2 minutes");
      const chunks = yield* Fiber.join(reading);
      return chunks.map((chunk) => new TextDecoder().decode(chunk));
    }).pipe(Effect.provide([databaseLayer({ filename: ":memory:" }), TestClock.layer()])),
  );
  expect(pings).toEqual([": ping\n\n", ": ping\n\n"]);
});
