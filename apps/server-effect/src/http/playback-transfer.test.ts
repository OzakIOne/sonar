import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@sonar/api-client";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, expect, test } from "vitest";
import { hashPassword } from "../auth/password.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";

const TRACK_ID = "00000000-0000-7000-8000-000000000401";
const MISSING_TRACK_ID = "00000000-0000-7000-8000-000000000403";
const OWNER = { username: "owner", password: "correct horse" };
const OTHER = { username: "other", password: "other pass" };

let filename = "";
let handle: (request: Request) => Promise<Response>;
let dispose: () => Promise<void>;
let streams: Array<AbortController> = [];

const signIn = async (credentials: { readonly username: string; readonly password: string }) => {
  let cookie = "";
  const client = createClient({
    baseUrl: "http://sonar.test",
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (cookie !== "") request.headers.set("cookie", cookie);
      const response = await handle(request);
      cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      return response;
    },
  });
  await client.auth.login(credentials);
  return client.library.playback;
};

const connect = async (input: { readonly name: string; readonly account?: typeof OWNER }) => {
  const playback = await signIn(input.account ?? OWNER);
  const { playerId, proof } = await playback.registerPlayer({ name: input.name });
  const abort = new AbortController();
  streams.push(abort);
  const response = await playback.openEvents(proof, abort.signal);
  expect(response.status).toBe(200);
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error("Expected an event stream");
  const nextFrame = async (): Promise<string> =>
    new TextDecoder().decode((await reader.read()).value);
  expect(await nextFrame()).toContain(": connected");
  return { playback, playerId, proof, nextFrame, hangUp: () => reader.cancel() };
};

const snapshot = { trackIds: [TRACK_ID], currentIndex: 0, positionMs: 61_000, wasPlaying: true };

beforeEach(async () => {
  streams = [];
  filename = join(tmpdir(), `sonar-transfer-${randomUUID()}.db`);
  const ownerHash = await Effect.runPromise(hashPassword(OWNER.password));
  const otherHash = await Effect.runPromise(hashPassword(OTHER.password));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* runMigrations;
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-01-01T00:00:00.000Z";
      yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at) VALUES
        ('00000000-0000-7000-8000-000000000998', 'owner', 'Owner', ${ownerHash}, 'owner', ${now}),
        ('00000000-0000-7000-8000-000000000999', 'other', 'Other', ${otherHash}, 'member', ${now})`;
      yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at)
        VALUES ('00000000-0000-7000-8000-000000000411', 'Tri Repetae', 'tri repetae', 1995, ${now}, ${now})`;
      yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, size_bytes, missing, added_at, updated_at) VALUES
        (${TRACK_ID}, 'Dael', '00000000-0000-7000-8000-000000000411', 1, 399000, '/lib/dael.flac', 'flac', 1000, 0, ${now}, ${now}),
        (${MISSING_TRACK_ID}, 'Gone', '00000000-0000-7000-8000-000000000411', 2, 200000, '/lib/gone.flac', 'flac', 1000, 1, ${now}, ${now})`;
    }).pipe(Effect.provide(databaseLayer({ filename }))),
  );
  const built = createWebHandler({ filename, secret: "transfer-secret" });
  handle = built.handler;
  dispose = built.dispose;
});

afterEach(async () => {
  for (const stream of streams) stream.abort();
  await dispose();
  await rm(filename, { force: true });
  await rm(`${filename}-wal`, { force: true });
  await rm(`${filename}-shm`, { force: true });
});

test("an account sees its own connected devices, what they play, and nobody else's", async () => {
  const phone = await connect({ name: "Phone" });
  const laptop = await connect({ name: "Laptop" });
  const stranger = await connect({ name: "Stranger", account: OTHER });
  expect(await phone.nextFrame()).toContain("event: players.updated");

  await laptop.playback.updatePresence({
    proof: laptop.proof,
    body: { trackId: TRACK_ID, playing: true },
  });
  expect((await phone.playback.listPlayers(phone.proof)).items).toEqual([
    { playerId: laptop.playerId, name: "Laptop", trackTitle: "Dael", playing: true },
  ]);
  expect((await stranger.playback.listPlayers(stranger.proof)).items).toEqual([]);

  await laptop.playback.updatePresence({
    proof: laptop.proof,
    body: { trackId: MISSING_TRACK_ID, playing: true },
  });
  expect((await phone.playback.listPlayers(phone.proof)).items).toEqual([
    { playerId: laptop.playerId, name: "Laptop", trackTitle: null, playing: false },
  ]);

  await laptop.hangUp();
  await expect.poll(async () => (await phone.playback.listPlayers(phone.proof)).items).toEqual([]);
});

test("listening here asks the playing device to stop, then hands over its position", async () => {
  const phone = await connect({ name: "Phone" });
  const laptop = await connect({ name: "Laptop" });
  const body = { sourcePlayerId: laptop.playerId, destinationPlayerId: phone.playerId };

  const transfer = await phone.playback.startTransfer({ proof: phone.proof, body });
  if (transfer.state !== "pending") throw new Error("Expected a pending transfer");
  expect(await laptop.nextFrame()).toContain('"state":"pending"');
  expect(await phone.playback.startTransfer({ proof: phone.proof, body })).toEqual(transfer);

  const granted = await laptop.playback.confirmHandoff({
    proof: laptop.proof,
    offerId: transfer.offerId,
    body: { requestId: transfer.requestId, controlVersion: transfer.controlVersion, snapshot },
  });
  expect(granted.destinationPlayerId).toBe(phone.playerId);
  expect(await phone.playback.getOffer(phone.proof, transfer.offerId)).toEqual(granted);

  expect(await phone.playback.startTransfer({ proof: phone.proof, body })).toEqual(granted);
  await laptop.playback.updatePresence({
    proof: laptop.proof,
    body: { trackId: TRACK_ID, playing: true },
  });
  expect(await phone.playback.startTransfer({ proof: phone.proof, body })).toMatchObject({
    state: "pending",
  });
});

test("an offer reserved for a silent device can be reopened to every device", async () => {
  const phone = await connect({ name: "Phone" });
  const laptop = await connect({ name: "Laptop" });
  const tablet = await connect({ name: "Tablet" });
  const reserved = await phone.playback.startTransfer({
    proof: phone.proof,
    body: { sourcePlayerId: phone.playerId, destinationPlayerId: laptop.playerId },
  });
  const reopened = await phone.playback.createOffer(phone.proof);
  expect(reopened.offerId).toBe(reserved.offerId);
  expect((await tablet.playback.listOffers(tablet.proof)).items).toEqual([reopened]);
});

test("a device whose session expired is no longer listed", async () => {
  const phone = await connect({ name: "Phone" });
  const laptop = await connect({ name: "Laptop" });
  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE sessions SET expires_at = '2026-01-01T00:00:00.000Z'
        WHERE id = (SELECT session_id FROM playback_players WHERE id = ${laptop.playerId})`;
    }).pipe(Effect.provide(databaseLayer({ filename }))),
  );
  expect((await phone.playback.listPlayers(phone.proof)).items).toEqual([]);
});

test("sending reserves the offer for one device, which must claim it before the source stops", async () => {
  const phone = await connect({ name: "Phone" });
  const laptop = await connect({ name: "Laptop" });
  const tablet = await connect({ name: "Tablet" });

  const offer = await phone.playback.startTransfer({
    proof: phone.proof,
    body: { sourcePlayerId: phone.playerId, destinationPlayerId: laptop.playerId },
  });
  expect(offer.state).toBe("offered");
  expect((await tablet.playback.listOffers(tablet.proof)).items).toEqual([]);
  await expect(tablet.playback.getOffer(tablet.proof, offer.offerId)).rejects.toMatchObject({
    code: "handoff_not_found",
  });
  const claim = { offerId: offer.offerId, body: { controlVersion: offer.controlVersion } };
  await expect(
    tablet.playback.requestHandoff({ proof: tablet.proof, ...claim }),
  ).rejects.toMatchObject({ code: "handoff_conflict" });

  const claimed = await laptop.playback.requestHandoff({ proof: laptop.proof, ...claim });
  expect(claimed).toMatchObject({ state: "pending", destinationPlayerId: laptop.playerId });
  await expect(
    tablet.playback.startTransfer({
      proof: tablet.proof,
      body: { sourcePlayerId: phone.playerId, destinationPlayerId: tablet.playerId },
    }),
  ).rejects.toMatchObject({ code: "handoff_in_progress" });
});

test("a transfer is refused to outsiders and towards a device that went away", async () => {
  const phone = await connect({ name: "Phone" });
  const laptop = await connect({ name: "Laptop" });
  const tablet = await connect({ name: "Tablet" });
  const stranger = await connect({ name: "Stranger", account: OTHER });
  const body = { sourcePlayerId: laptop.playerId, destinationPlayerId: phone.playerId };

  await expect(tablet.playback.startTransfer({ proof: tablet.proof, body })).rejects.toMatchObject({
    status: 403,
    code: "playback_player_forbidden",
  });
  await expect(
    stranger.playback.startTransfer({
      proof: stranger.proof,
      body: { sourcePlayerId: laptop.playerId, destinationPlayerId: stranger.playerId },
    }),
  ).rejects.toMatchObject({ status: 404, code: "playback_player_not_found" });

  await laptop.hangUp();
  await expect
    .poll(async () => (await phone.playback.listPlayers(phone.proof)).items.length)
    .toBe(1);
  await expect(phone.playback.startTransfer({ proof: phone.proof, body })).rejects.toMatchObject({
    status: 409,
    code: "handoff_source_unavailable",
  });
  await expect(
    phone.playback.startTransfer({
      proof: phone.proof,
      body: { sourcePlayerId: phone.playerId, destinationPlayerId: laptop.playerId },
    }),
  ).rejects.toMatchObject({ status: 409, code: "handoff_destination_unavailable" });
});
