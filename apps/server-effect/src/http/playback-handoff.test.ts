import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { hashPassword } from "../auth/password.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";

const TRACK_A = "00000000-0000-7000-8000-000000000401";
const TRACK_B = "00000000-0000-7000-8000-000000000402";
const TRACK_MISSING = "00000000-0000-7000-8000-000000000403";
const ALBUM_ID = "00000000-0000-7000-8000-000000000411";

interface SessionCreds {
  readonly cookie: string;
  readonly csrf: string;
}

interface PlayerCreds extends SessionCreds {
  readonly playerId: string;
  readonly name: string;
  readonly proof: string;
}

const req = (
  method: string,
  path: string,
  options: {
    readonly cookie?: string;
    readonly csrf?: string;
    readonly proof?: string;
    readonly body?: unknown;
    readonly rawBody?: string;
  } = {},
): Request => {
  const headers: Record<string, string> = {};
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.csrf !== undefined) headers["x-sonar-csrf"] = options.csrf;
  if (options.proof !== undefined) headers["x-sonar-playback-player"] = options.proof;
  const init: RequestInit = { method, headers };
  if (options.rawBody !== undefined) init.body = options.rawBody;
  else if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://sonar.test${path}`, init);
};

const readString = (value: unknown, field: string): string => {
  if (typeof value !== "object" || value === null || !(field in value)) return "";
  const candidate = Reflect.get(value, field);
  return typeof candidate === "string" ? candidate : "";
};

const readNumber = (value: unknown, field: string): number => {
  if (typeof value !== "object" || value === null || !(field in value)) return -1;
  const candidate = Reflect.get(value, field);
  return typeof candidate === "number" ? candidate : -1;
};

describe("P4 playback handoff HTTP & SSE conformance", () => {
  let filename = "";
  let ownerSession1: SessionCreds;
  let ownerSession2: SessionCreds;
  let ownerSession3: SessionCreds;
  let otherUserSession: SessionCreds;
  let handle: (request: Request) => Promise<Response>;
  let dispose: () => Promise<void>;

  const loginAs = async (username: string, password: string): Promise<SessionCreds> => {
    const res = await handle(req("POST", "/api/v1/auth/login", { body: { username, password } }));
    expect(res.status).toBe(200);
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const csrf = readString(await res.json(), "csrfToken");
    return { cookie, csrf };
  };

  const registerPlayer = async (session: SessionCreds, name: string): Promise<PlayerCreds> => {
    const res = await handle(
      req("POST", "/api/v1/playback/players", {
        cookie: session.cookie,
        csrf: session.csrf,
        body: { name },
      }),
    );
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const json: unknown = await res.json();
    expect(Object.keys(typeof json === "object" && json !== null ? json : {}).sort()).toEqual([
      "playerId",
      "proof",
    ]);
    return {
      ...session,
      playerId: readString(json, "playerId"),
      name,
      proof: readString(json, "proof"),
    };
  };

  beforeEach(async () => {
    filename = join(tmpdir(), `sonar-handoff-${randomUUID()}.db`);
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        const now = "2026-01-01T00:00:00.000Z";
        yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
          VALUES ('00000000-0000-7000-8000-000000000001', 'Autechre', 'autechre', ${now}, ${now})`;
        yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at)
          VALUES (${ALBUM_ID}, 'Tri Repetae', 'tri repetae', 1995, ${now}, ${now})`;
        yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, size_bytes, missing, added_at, updated_at)
          VALUES (${TRACK_A}, 'Dael', ${ALBUM_ID}, 1, 399000, '/lib/dael.flac', 'flac', 1000, 0, ${now}, ${now})`;
        yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, size_bytes, missing, added_at, updated_at)
          VALUES (${TRACK_B}, 'Clipper', ${ALBUM_ID}, 2, 513000, '/lib/clipper.flac', 'flac', 1000, 0, ${now}, ${now})`;
        yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, size_bytes, missing, added_at, updated_at)
          VALUES (${TRACK_MISSING}, 'Gone', ${ALBUM_ID}, 3, 200000, '/lib/gone.flac', 'flac', 1000, 1, ${now}, ${now})`;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );
    const built = createWebHandler({ filename, secret: "handoff-secret" });
    handle = built.handler;
    dispose = built.dispose;

    const setup = await handle(
      req("POST", "/api/v1/auth/setup", {
        body: { username: "owner", displayName: "Owner", password: "correct horse" },
      }),
    );
    ownerSession1 = {
      cookie: (setup.headers.get("set-cookie") ?? "").split(";")[0] ?? "",
      csrf: readString(await setup.json(), "csrfToken"),
    };
    ownerSession2 = await loginAs("owner", "correct horse");
    ownerSession3 = await loginAs("owner", "correct horse");

    const otherHash = await Effect.runPromise(hashPassword("other pass"));
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
          VALUES ('00000000-0000-7000-8000-000000000999', 'other', 'Other', ${otherHash}, 'member', '2026-01-01T00:00:00.000Z')`;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );
    otherUserSession = await loginAs("other", "other pass");
  });

  afterEach(async () => {
    await dispose();
    await rm(filename, { force: true });
    await rm(`${filename}-wal`, { force: true });
    await rm(`${filename}-shm`, { force: true });
  });

  test("1-3. registration, session boundaries, idempotent publish & listing without proofs/snapshots", async () => {
    const tab1 = await registerPlayer(ownerSession1, "Bureau Onglet 1");
    const tab2 = await registerPlayer(ownerSession1, "Bureau Onglet 2");
    const dest = await registerPlayer(ownerSession2, "Salon");

    expect(tab1.playerId).not.toBe(tab2.playerId);
    expect(tab1.proof).not.toBe(tab2.proof);
    expect(dest.proof).not.toBe(tab1.proof);

    // Boundary checks
    expect((await handle(req("GET", "/api/v1/playback/offers"))).status).toBe(401);
    expect(
      (await handle(req("GET", "/api/v1/playback/offers", { cookie: ownerSession1.cookie })))
        .status,
    ).toBe(403);
    expect(
      (
        await handle(
          req("GET", "/api/v1/playback/offers", {
            cookie: ownerSession2.cookie,
            proof: tab1.proof,
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await handle(
          req("POST", "/api/v1/playback/offers", {
            cookie: tab1.cookie,
            proof: tab1.proof,
          }),
        )
      ).status,
    ).toBe(403);

    // Publish & idempotent repeat
    const created = await handle(
      req("POST", "/api/v1/playback/offers", {
        cookie: tab1.cookie,
        csrf: tab1.csrf,
        proof: tab1.proof,
      }),
    );
    expect(created.status).toBe(201);
    const offer1: unknown = await created.json();
    const offerId = readString(offer1, "offerId");
    const expiresAt = readString(offer1, "expiresAt");
    expect(expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(readString(offer1, "state")).toBe("offered");
    expect(readNumber(offer1, "controlVersion")).toBe(1);

    const repeated = await handle(
      req("POST", "/api/v1/playback/offers", {
        cookie: tab1.cookie,
        csrf: tab1.csrf,
        proof: tab1.proof,
      }),
    );
    expect(repeated.status).toBe(200);
    const offer1Repeat: unknown = await repeated.json();
    expect(readString(offer1Repeat, "offerId")).toBe(offerId);
    expect(readString(offer1Repeat, "expiresAt")).toBe(expiresAt);

    // Source listing excludes itself; destination listing includes source without proof or snapshot
    const sourceListRes = await handle(
      req("GET", "/api/v1/playback/offers", { cookie: tab1.cookie, proof: tab1.proof }),
    );
    expect(sourceListRes.status).toBe(200);
    expect(await sourceListRes.json()).toEqual({ items: [], total: 0, limit: 50, offset: 0 });

    const destListRes = await handle(
      req("GET", "/api/v1/playback/offers", { cookie: dest.cookie, proof: dest.proof }),
    );
    expect(destListRes.status).toBe(200);
    const destListText = await destListRes.text();
    expect(destListText).not.toContain(tab1.proof);
    expect(destListText).not.toContain("snapshot");
    const destList = JSON.parse(destListText);
    expect(destList.total).toBe(1);
    expect(destList.items[0].offerId).toBe(offerId);
  });

  test("4-6. competing destinations race, cross-account isolation, nonparticipant permissions & malformed input", async () => {
    const source = await registerPlayer(ownerSession1, "Source");
    const dest1 = await registerPlayer(ownerSession2, "Dest 1");
    const dest2 = await registerPlayer(ownerSession3, "Dest 2");
    const outsider = await registerPlayer(otherUserSession, "Outsider");

    // Malformed inputs -> 400
    expect(
      (
        await handle(
          req("GET", "/api/v1/playback/offers/not-a-uuid", {
            cookie: source.cookie,
            proof: source.proof,
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await handle(
          req("POST", "/api/v1/playback/players", {
            cookie: ownerSession1.cookie,
            csrf: ownerSession1.csrf,
            rawBody: "{broken json",
          }),
        )
      ).status,
    ).toBe(400);

    const created = await handle(
      req("POST", "/api/v1/playback/offers", {
        cookie: source.cookie,
        csrf: source.csrf,
        proof: source.proof,
      }),
    );
    const offerId = readString(await created.json(), "offerId");

    // Outsider cannot see or claim offer -> 404 handoff_not_found
    const outsiderList: unknown = await (
      await handle(
        req("GET", "/api/v1/playback/offers", { cookie: outsider.cookie, proof: outsider.proof }),
      )
    ).json();
    expect(readNumber(outsiderList, "total")).toBe(0);

    const outsiderGet = await handle(
      req("GET", `/api/v1/playback/offers/${offerId}`, {
        cookie: outsider.cookie,
        proof: outsider.proof,
      }),
    );
    expect(outsiderGet.status).toBe(404);
    expect(readString(await outsiderGet.json(), "code")).toBe("handoff_not_found");

    // Race: dest1 wins, dest2 gets 409 handoff_conflict
    const claim1 = await handle(
      req("POST", `/api/v1/playback/offers/${offerId}/request`, {
        cookie: dest1.cookie,
        csrf: dest1.csrf,
        proof: dest1.proof,
        body: { controlVersion: 1 },
      }),
    );
    expect(claim1.status).toBe(200);
    const pending1: unknown = await claim1.json();
    expect(readString(pending1, "state")).toBe("pending");
    const requestId = readString(pending1, "requestId");
    const pendingExpiresAt = readString(pending1, "expiresAt");

    const claim2 = await handle(
      req("POST", `/api/v1/playback/offers/${offerId}/request`, {
        cookie: dest2.cookie,
        csrf: dest2.csrf,
        proof: dest2.proof,
        body: { controlVersion: 1 },
      }),
    );
    expect(claim2.status).toBe(409);
    expect(readString(await claim2.json(), "code")).toBe("handoff_conflict");

    // Offer disappears from list & repeating publish while pending -> 409 handoff_in_progress
    const listAfterClaim: unknown = await (
      await handle(
        req("GET", "/api/v1/playback/offers", { cookie: dest2.cookie, proof: dest2.proof }),
      )
    ).json();
    expect(readNumber(listAfterClaim, "total")).toBe(0);

    const repeatWhilePending = await handle(
      req("POST", "/api/v1/playback/offers", {
        cookie: source.cookie,
        csrf: source.csrf,
        proof: source.proof,
      }),
    );
    expect(repeatWhilePending.status).toBe(409);
    expect(readString(await repeatWhilePending.json(), "code")).toBe("handoff_in_progress");

    // Winner replay returns same requestId and expiresAt
    const replay1 = await handle(
      req("POST", `/api/v1/playback/offers/${offerId}/request`, {
        cookie: dest1.cookie,
        csrf: dest1.csrf,
        proof: dest1.proof,
        body: { controlVersion: 1 },
      }),
    );
    expect(replay1.status).toBe(200);
    const replay1Json: unknown = await replay1.json();
    expect(readString(replay1Json, "requestId")).toBe(requestId);
    expect(readString(replay1Json, "expiresAt")).toBe(pendingExpiresAt);

    // Nonparticipant same-account player cannot read pending (404) or confirm (403)
    const dest2Read = await handle(
      req("GET", `/api/v1/playback/offers/${offerId}`, {
        cookie: dest2.cookie,
        proof: dest2.proof,
      }),
    );
    expect(dest2Read.status).toBe(404);

    const dest2Confirm = await handle(
      req("PUT", `/api/v1/playback/offers/${offerId}/confirmation`, {
        cookie: dest2.cookie,
        csrf: dest2.csrf,
        proof: dest2.proof,
        body: {
          requestId,
          controlVersion: 1,
          snapshot: { trackIds: [TRACK_A], currentIndex: 0, positionMs: 1000, wasPlaying: true },
        },
      }),
    );
    expect(dest2Confirm.status).toBe(403);
    expect(readString(await dest2Confirm.json(), "code")).toBe("playback_player_forbidden");
  });

  test("7-9. snapshot validation, duplicate trackIds grant, and lost-response idempotent replays", async () => {
    const source = await registerPlayer(ownerSession1, "Source");
    const dest = await registerPlayer(ownerSession2, "Destination");

    const offerId = readString(
      await (
        await handle(
          req("POST", "/api/v1/playback/offers", {
            cookie: source.cookie,
            csrf: source.csrf,
            proof: source.proof,
          }),
        )
      ).json(),
      "offerId",
    );
    const requestId = readString(
      await (
        await handle(
          req("POST", `/api/v1/playback/offers/${offerId}/request`, {
            cookie: dest.cookie,
            csrf: dest.csrf,
            proof: dest.proof,
            body: { controlVersion: 1 },
          }),
        )
      ).json(),
      "requestId",
    );

    // Wrong version -> 409; wrong requestId -> 409
    expect(
      (
        await handle(
          req("PUT", `/api/v1/playback/offers/${offerId}/confirmation`, {
            cookie: source.cookie,
            csrf: source.csrf,
            proof: source.proof,
            body: {
              requestId,
              controlVersion: 2,
              snapshot: { trackIds: [TRACK_A], currentIndex: 0, positionMs: 0, wasPlaying: true },
            },
          }),
        )
      ).status,
    ).toBe(409);

    // Invalid snapshots -> 422 invalid_playback_snapshot (out-of-bounds index, position > duration, missing track)
    for (const badSnapshot of [
      { trackIds: [TRACK_A], currentIndex: 2, positionMs: 0, wasPlaying: true },
      { trackIds: [TRACK_A], currentIndex: 0, positionMs: 999_999, wasPlaying: true },
      { trackIds: [TRACK_MISSING], currentIndex: 0, positionMs: 0, wasPlaying: true },
    ]) {
      const badRes = await handle(
        req("PUT", `/api/v1/playback/offers/${offerId}/confirmation`, {
          cookie: source.cookie,
          csrf: source.csrf,
          proof: source.proof,
          body: { requestId, controlVersion: 1, snapshot: badSnapshot },
        }),
      );
      expect(badRes.status).toBe(422);
      expect(readString(await badRes.json(), "code")).toBe("invalid_playback_snapshot");
    }

    // Valid grant with duplicate trackIds and currentIndex pointing to 2nd occurrence
    const snapshot = {
      trackIds: [TRACK_A, TRACK_B, TRACK_A],
      currentIndex: 2,
      positionMs: 42_000,
      wasPlaying: true,
    };
    const confirmRes = await handle(
      req("PUT", `/api/v1/playback/offers/${offerId}/confirmation`, {
        cookie: source.cookie,
        csrf: source.csrf,
        proof: source.proof,
        body: { requestId, controlVersion: 1, snapshot },
      }),
    );
    expect(confirmRes.status).toBe(200);
    const granted = await confirmRes.json();
    expect(granted).toEqual({
      state: "granted",
      offerId,
      sourcePlayerId: source.playerId,
      destinationPlayerId: dest.playerId,
      destinationName: "Destination",
      requestId,
      controlVersion: 2,
      snapshot,
    });

    // Lost-response replay of request and identical confirmation -> 200 granted, unchanged version
    const replayReq = await handle(
      req("POST", `/api/v1/playback/offers/${offerId}/request`, {
        cookie: dest.cookie,
        csrf: dest.csrf,
        proof: dest.proof,
        body: { controlVersion: 1 },
      }),
    );
    expect(replayReq.status).toBe(200);
    expect(await replayReq.json()).toEqual(granted);

    const replayConfirm = await handle(
      req("PUT", `/api/v1/playback/offers/${offerId}/confirmation`, {
        cookie: source.cookie,
        csrf: source.csrf,
        proof: source.proof,
        body: { requestId, controlVersion: 1, snapshot },
      }),
    );
    expect(replayConfirm.status).toBe(200);
    expect(await replayConfirm.json()).toEqual(granted);

    // Replay confirmation with different position -> 409 handoff_conflict
    const mismatchConfirm = await handle(
      req("PUT", `/api/v1/playback/offers/${offerId}/confirmation`, {
        cookie: source.cookie,
        csrf: source.csrf,
        proof: source.proof,
        body: {
          requestId,
          controlVersion: 1,
          snapshot: { ...snapshot, positionMs: 43_000 },
        },
      }),
    );
    expect(mismatchConfirm.status).toBe(409);
    expect(readString(await mismatchConfirm.json(), "code")).toBe("handoff_conflict");
  });

  test("10-11. deterministic expiration and session revocation (source & destination)", async () => {
    const source = await registerPlayer(ownerSession1, "Source");
    const dest = await registerPlayer(ownerSession2, "Destination");

    // Expiration at deadline
    const offerId = readString(
      await (
        await handle(
          req("POST", "/api/v1/playback/offers", {
            cookie: source.cookie,
            csrf: source.csrf,
            proof: source.proof,
          }),
        )
      ).json(),
      "offerId",
    );
    const requestId = readString(
      await (
        await handle(
          req("POST", `/api/v1/playback/offers/${offerId}/request`, {
            cookie: dest.cookie,
            csrf: dest.csrf,
            proof: dest.proof,
            body: { controlVersion: 1 },
          }),
        )
      ).json(),
      "requestId",
    );

    // Push expires_at to past deterministically
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE playback_offers SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ${offerId}`;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );
    // Keep within 24h retention: set to 1 second ago
    const oneSecondAgo = new Date(Date.now() - 1000).toISOString();
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE playback_offers SET expires_at = ${oneSecondAgo} WHERE id = ${offerId}`;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );

    const readExpired = await handle(
      req("GET", `/api/v1/playback/offers/${offerId}`, { cookie: dest.cookie, proof: dest.proof }),
    );
    expect(readExpired.status).toBe(200);
    const expiredBody: unknown = await readExpired.json();
    expect(readString(expiredBody, "state")).toBe("expired");
    expect(
      typeof expiredBody === "object" && expiredBody !== null && "snapshot" in expiredBody,
    ).toBe(false);

    const confirmExpired = await handle(
      req("PUT", `/api/v1/playback/offers/${offerId}/confirmation`, {
        cookie: source.cookie,
        csrf: source.csrf,
        proof: source.proof,
        body: {
          requestId,
          controlVersion: 1,
          snapshot: { trackIds: [TRACK_A], currentIndex: 0, positionMs: 0, wasPlaying: false },
        },
      }),
    );
    expect(confirmExpired.status).toBe(409);
    expect(readString(await confirmExpired.json(), "code")).toBe("handoff_expired");

    // Revoke source session before request -> disappears from list, request -> 409 handoff_source_unavailable
    const offer2 = readString(
      await (
        await handle(
          req("POST", "/api/v1/playback/offers", {
            cookie: source.cookie,
            csrf: source.csrf,
            proof: source.proof,
          }),
        )
      ).json(),
      "offerId",
    );
    const logoutSource = await handle(
      req("POST", "/api/v1/auth/logout", { cookie: source.cookie, csrf: source.csrf }),
    );
    expect(logoutSource.status).toBe(204);

    const listAfterLogout: unknown = await (
      await handle(
        req("GET", "/api/v1/playback/offers", { cookie: dest.cookie, proof: dest.proof }),
      )
    ).json();
    expect(readNumber(listAfterLogout, "total")).toBe(0);

    const reqRevokedSource = await handle(
      req("POST", `/api/v1/playback/offers/${offer2}/request`, {
        cookie: dest.cookie,
        csrf: dest.csrf,
        proof: dest.proof,
        body: { controlVersion: 1 },
      }),
    );
    expect(reqRevokedSource.status).toBe(409);
    expect(readString(await reqRevokedSource.json(), "code")).toBe("handoff_source_unavailable");

    // Second offer: revoke destination session after claim, before confirmation -> 409 handoff_destination_unavailable
    const source2 = await registerPlayer(ownerSession3, "Source 2");
    const offer3 = readString(
      await (
        await handle(
          req("POST", "/api/v1/playback/offers", {
            cookie: source2.cookie,
            csrf: source2.csrf,
            proof: source2.proof,
          }),
        )
      ).json(),
      "offerId",
    );
    const reqId3 = readString(
      await (
        await handle(
          req("POST", `/api/v1/playback/offers/${offer3}/request`, {
            cookie: dest.cookie,
            csrf: dest.csrf,
            proof: dest.proof,
            body: { controlVersion: 1 },
          }),
        )
      ).json(),
      "requestId",
    );
    await handle(req("POST", "/api/v1/auth/logout", { cookie: dest.cookie, csrf: dest.csrf }));

    const confirmRevokedDest = await handle(
      req("PUT", `/api/v1/playback/offers/${offer3}/confirmation`, {
        cookie: source2.cookie,
        csrf: source2.csrf,
        proof: source2.proof,
        body: {
          requestId: reqId3,
          controlVersion: 1,
          snapshot: { trackIds: [TRACK_A], currentIndex: 0, positionMs: 0, wasPlaying: true },
        },
      }),
    );
    expect(confirmRevokedDest.status).toBe(409);
    expect(readString(await confirmRevokedDest.json(), "code")).toBe(
      "handoff_destination_unavailable",
    );
  });

  test("12. SSE presence stream (header-only proof), remote command & logout revocation", async () => {
    const source = await registerPlayer(ownerSession1, "Source");
    const dest = await registerPlayer(ownerSession2, "Destination");

    // Proof in query string without header must be rejected (proof is never part of a URL)
    const queryProofRes = await handle(
      req("GET", `/api/v1/playback/events?proof=${encodeURIComponent(dest.proof)}`, {
        cookie: dest.cookie,
      }),
    );
    expect(queryProofRes.status).toBe(403);

    const sseRes = await handle(
      req("GET", "/api/v1/playback/events", {
        cookie: dest.cookie,
        proof: dest.proof,
      }),
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseRes.body?.getReader();
    if (reader === undefined) {
      throw new Error("Expected readable SSE body stream");
    }
    const decoder = new TextDecoder();

    // Initial connected comment
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain(": connected");

    // Source publishes offer -> destination receives offer.updated
    const offerId = readString(
      await (
        await handle(
          req("POST", "/api/v1/playback/offers", {
            cookie: source.cookie,
            csrf: source.csrf,
            proof: source.proof,
          }),
        )
      ).json(),
      "offerId",
    );
    const offerEvent = decoder.decode((await reader.read()).value);
    expect(offerEvent).toContain("event: offer.updated");
    expect(offerEvent).toContain(offerId);

    // Claim & confirm
    const requestId = readString(
      await (
        await handle(
          req("POST", `/api/v1/playback/offers/${offerId}/request`, {
            cookie: dest.cookie,
            csrf: dest.csrf,
            proof: dest.proof,
            body: { controlVersion: 1 },
          }),
        )
      ).json(),
      "requestId",
    );
    await reader.read(); // pending event

    await handle(
      req("PUT", `/api/v1/playback/offers/${offerId}/confirmation`, {
        cookie: source.cookie,
        csrf: source.csrf,
        proof: source.proof,
        body: {
          requestId,
          controlVersion: 1,
          snapshot: {
            trackIds: [TRACK_A, TRACK_B],
            currentIndex: 0,
            positionMs: 5000,
            wasPlaying: true,
          },
        },
      }),
    );
    const grantedEvent = decoder.decode((await reader.read()).value);
    expect(grantedEvent).toContain('"state":"granted"');

    // Source sends remote command -> 202 & destination receives remote.command over SSE
    const cmdRes = await handle(
      req("POST", `/api/v1/playback/offers/${offerId}/command`, {
        cookie: source.cookie,
        csrf: source.csrf,
        proof: source.proof,
        body: { action: "pause" },
      }),
    );
    expect(cmdRes.status).toBe(202);
    expect(await cmdRes.json()).toEqual({ accepted: true, offerId, action: "pause" });

    const cmdEvent = decoder.decode((await reader.read()).value);
    expect(cmdEvent).toContain("event: remote.command");
    expect(cmdEvent).toContain('"action":"pause"');

    // Revoking destination session closes its active SSE stream immediately
    await handle(req("POST", "/api/v1/auth/logout", { cookie: dest.cookie, csrf: dest.csrf }));
    const closed = await reader.read();
    expect(closed.done).toBe(true);
  });
});
