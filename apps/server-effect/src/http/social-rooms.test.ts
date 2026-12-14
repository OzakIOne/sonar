import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { validateResponse } from "../../../../packages/conformance/src/contract.ts";
import {
  MISSING_TRACK,
  UNKNOWN_TRACK,
  request,
  startSocialHarness,
  trackId,
  type Actor,
  type SocialHarness,
} from "./social-test-helpers.ts";
import { asRecord, asStrictRecordArray, readJsonObject } from "./test-helpers.ts";

let harness: SocialHarness;

beforeEach(async () => {
  harness = await startSocialHarness();
});

afterEach(async () => {
  await harness.dispose();
});

const send = async (input: Request): Promise<Response> => {
  const response = await harness.handle(input);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return response;
};

const expectNotFound = async (response: Response) => {
  expect(response.status).toBe(404);
  const problem = await readJsonObject(response);
  expect(problem["code"]).toBe("not_found");
  expect(
    validateResponse({
      operationId: "getRoom",
      status: 404,
      body: problem,
      contentType: "application/problem+json",
    }).kind,
  ).toBe("valid");
};

const createRoom = async (recipientUsername = "guest") => {
  const response = await send(
    request("POST", "/api/v1/rooms", { actor: harness.host, body: { recipientUsername } }),
  );
  expect(response.status).toBe(201);
  const body = await readJsonObject(response);
  expect(validateResponse({ operationId: "createRoom", status: 201, body }).kind).toBe("valid");
  return { roomId: String(body["roomId"]), invitationId: String(body["invitationId"]) };
};

const openRoom = async () => {
  const room = await createRoom();
  const accepted = await send(
    request("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
      actor: harness.guest,
    }),
  );
  expect(accepted.status).toBe(200);
  return room;
};

const readRoom = async (roomId: string, actor: Actor) => {
  const response = await send(request("GET", `/api/v1/rooms/${roomId}`, { actor }));
  expect(response.status).toBe(200);
  const body = await readJsonObject(response);
  expect(validateResponse({ operationId: "getRoom", status: 200, body }).kind).toBe("valid");
  const queue = asStrictRecordArray(body["queue"]).map((entry) => ({
    entryId: String(entry["entryId"]),
    trackId: String(entry["trackId"]),
  }));
  return { body, version: Number(body["queueVersion"]), queue };
};

const edit = (
  roomId: string,
  actor: Actor,
  body: unknown,
  key: string = randomUUID(),
): Promise<Response> =>
  send(
    request("PATCH", `/api/v1/rooms/${roomId}`, {
      actor,
      body,
      headers: { "idempotency-key": key },
    }),
  );

const append = async (roomId: string, actor: Actor, track: string) => {
  const current = await readRoom(roomId, actor);
  const response = await edit(roomId, actor, {
    expectedVersion: current.version,
    edit: { kind: "append", trackId: track },
  });
  expect(response.status).toBe(204);
};

const listRooms = async (actor: Actor) => {
  const response = await send(request("GET", "/api/v1/rooms", { actor }));
  expect(response.status).toBe(200);
  const body = await readJsonObject(response);
  expect(validateResponse({ operationId: "listMyRooms", status: 200, body }).kind).toBe("valid");
  return { total: Number(body["total"]), items: asStrictRecordArray(body["items"]) };
};

const expectProblem = async (response: Response, status: number, code: string) => {
  expect(response.status).toBe(status);
  const problem = await readJsonObject(response);
  expect(problem["code"]).toBe(code);
  return problem;
};

describe("P5 room HTTP contract with host, guest and third account", () => {
  test("create and accept: the recipient previews privately, then both read one queue", async () => {
    const room = await createRoom();
    const preview = await send(
      request("GET", `/api/v1/room-invitations/${room.invitationId}`, { actor: harness.guest }),
    );
    expect(preview.status).toBe(200);
    const previewBody = await readJsonObject(preview);
    expect(
      validateResponse({ operationId: "getRoomInvitation", status: 200, body: previewBody }).kind,
    ).toBe("valid");
    expect(asRecord(previewBody["inviter"])).toEqual({
      id: harness.host.userId,
      displayName: "Hôte",
    });
    expect(JSON.stringify(previewBody)).not.toContain(room.roomId);
    await expectNotFound(
      await send(request("GET", `/api/v1/rooms/${room.roomId}`, { actor: harness.guest })),
    );
    const beforeAccept = await readRoom(room.roomId, harness.host);
    expect(beforeAccept.body["guest"]).toBeNull();
    expect(beforeAccept.version).toBe(1);

    const accepted = await send(
      request("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
        actor: harness.guest,
      }),
    );
    expect(accepted.status).toBe(200);
    const joined = await readJsonObject(accepted);
    expect(
      validateResponse({ operationId: "acceptRoomInvitation", status: 200, body: joined }).kind,
    ).toBe("valid");
    expect(joined).toEqual({ roomId: room.roomId });
    const again = await send(
      request("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
        actor: harness.guest,
      }),
    );
    expect(await readJsonObject(again)).toEqual({ roomId: room.roomId });

    await append(room.roomId, harness.guest, trackId(1));
    const hostView = await readRoom(room.roomId, harness.host);
    const guestView = await readRoom(room.roomId, harness.guest);
    expect(hostView.body).toEqual(guestView.body);
    expect(asRecord(hostView.body["guest"])).toEqual({
      id: harness.guest.userId,
      displayName: "Invité",
    });
    expect(hostView.queue.map((entry) => entry.trackId)).toEqual([trackId(1)]);
    await expectNotFound(
      await send(
        request("GET", `/api/v1/room-invitations/${room.invitationId}`, { actor: harness.guest }),
      ),
    );
  });

  test("protect the invitation: third, anonymous and CSRF-less callers get nothing", async () => {
    const room = await createRoom();
    const thirdPreview = await send(
      request("GET", `/api/v1/room-invitations/${room.invitationId}`, { actor: harness.third }),
    );
    await expectNotFound(thirdPreview);
    await expectNotFound(
      await send(
        request("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
          actor: harness.third,
        }),
      ),
    );
    await expectNotFound(
      await send(
        request("DELETE", `/api/v1/room-invitations/${room.invitationId}`, {
          actor: harness.third,
        }),
      ),
    );
    await send(
      request("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
        actor: harness.guest,
      }),
    );
    await expectNotFound(
      await send(request("GET", `/api/v1/rooms/${room.roomId}`, { actor: harness.third })),
    );
    await expectNotFound(
      await edit(room.roomId, harness.third, {
        expectedVersion: 1,
        edit: { kind: "append", trackId: trackId(1) },
      }),
    );
    await expectNotFound(
      await send(request("DELETE", `/api/v1/rooms/${room.roomId}`, { actor: harness.third })),
    );
    await expectNotFound(
      await send(request("DELETE", `/api/v1/rooms/${room.roomId}`, { actor: harness.guest })),
    );
    await expectProblem(
      await send(request("GET", `/api/v1/rooms/${room.roomId}`)),
      401,
      "unauthenticated",
    );
    await expectProblem(await send(request("GET", "/api/v1/rooms")), 401, "unauthenticated");
    for (const csrf of [false, "forged-token"] as const) {
      const response = await send(
        request("PATCH", `/api/v1/rooms/${room.roomId}`, {
          actor: harness.guest,
          csrf,
          body: { expectedVersion: 1, edit: { kind: "append", trackId: trackId(1) } },
          headers: { "idempotency-key": randomUUID() },
        }),
      );
      await expectProblem(response, 403, "csrf_missing");
    }
    await expectProblem(
      await send(
        request("POST", "/api/v1/rooms", {
          actor: harness.host,
          csrf: false,
          body: { recipientUsername: "guest" },
        }),
      ),
      403,
      "csrf_missing",
    );
    expect((await readRoom(room.roomId, harness.host)).version).toBe(1);
    await expectNotFound(
      await send(request("GET", "/api/v1/rooms/not-a-uuid", { actor: harness.host })),
    );
  });

  test("recover rooms from a fresh session without local identifiers", async () => {
    const pending = await createRoom();
    const pendingList = await listRooms(await harness.login("guest"));
    expect(pendingList.items).toEqual([
      {
        kind: "pending_invitation",
        invitationId: pending.invitationId,
        inviter: { id: harness.host.userId, displayName: "Hôte" },
        expiresAt: expect.any(String),
      },
    ]);
    const room = await openRoom();
    const hostList = await listRooms(await harness.login("host"));
    expect(hostList.total).toBe(2);
    expect(hostList.items).toEqual(
      expect.arrayContaining([
        { kind: "hosted", roomId: room.roomId, invitationId: room.invitationId },
        { kind: "hosted", roomId: pending.roomId, invitationId: pending.invitationId },
      ]),
    );
    const guestList = await listRooms(await harness.login("guest"));
    expect(guestList.items).toContainEqual({
      kind: "guest",
      roomId: room.roomId,
      invitationId: room.invitationId,
    });
    const page = await send(
      request("GET", "/api/v1/rooms?limit=1&offset=1", { actor: harness.host }),
    );
    const pageBody = await readJsonObject(page);
    expect(pageBody["total"]).toBe(2);
    expect(asStrictRecordArray(pageBody["items"])).toHaveLength(1);
    await expectProblem(
      await send(request("GET", "/api/v1/rooms?limit=500", { actor: harness.host })),
      422,
      "invalid_limit",
    );
    expect(await listRooms(await harness.login("third"))).toEqual({ total: 0, items: [] });
  });

  test("protect the directory: known, unknown and self recipients look identical to the host", async () => {
    const shapes: Array<ReadonlyArray<string>> = [];
    const previews: Array<Record<string, unknown>> = [];
    for (const recipientUsername of ["guest", "nobody-here", "host", "GUEST", "HOST"]) {
      const response = await send(
        request("POST", "/api/v1/rooms", { actor: harness.host, body: { recipientUsername } }),
      );
      expect(response.status).toBe(201);
      const body = await readJsonObject(response);
      shapes.push(Object.keys(body).sort());
      const preview = await send(
        request("GET", `/api/v1/room-invitations/${String(body["invitationId"])}`, {
          actor: harness.host,
        }),
      );
      const previewBody = await readJsonObject(preview);
      previews.push({ ...previewBody, expiresAt: "normalized" });
    }
    expect(new Set(shapes.map((shape) => shape.join(","))).size).toBe(1);
    expect(new Set(previews.map((preview) => JSON.stringify(preview))).size).toBe(1);
    expect(JSON.stringify(previews)).not.toContain(harness.guest.userId);
    const guestList = await listRooms(harness.guest);
    expect(guestList.total).toBe(2);
    await expectProblem(
      await send(
        request("POST", "/api/v1/rooms", { actor: harness.host, body: { recipientUsername: "" } }),
      ),
      400,
      "invalid_request",
    );
  });

  test("a recipient typed with another case is bound and can accept", async () => {
    const room = await createRoom("GuEsT");
    const accepted = await send(
      request("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
        actor: harness.guest,
      }),
    );
    expect(accepted.status).toBe(200);
    expect((await readRoom(room.roomId, harness.guest)).body["roomId"]).toBe(room.roomId);
  });

  test("distinguish occurrences of the same track by entry ID", async () => {
    const room = await openRoom();
    await append(room.roomId, harness.host, trackId(1));
    await append(room.roomId, harness.guest, trackId(1));
    await append(room.roomId, harness.guest, trackId(2));
    const before = await readRoom(room.roomId, harness.host);
    expect(before.queue.map((entry) => entry.trackId)).toEqual([
      trackId(1),
      trackId(1),
      trackId(2),
    ]);
    const [first, second, third] = before.queue;
    expect(first?.entryId).not.toBe(second?.entryId);
    expect(
      (
        await edit(room.roomId, harness.guest, {
          expectedVersion: before.version,
          edit: { kind: "move", entryId: second?.entryId, beforeEntryId: first?.entryId },
        })
      ).status,
    ).toBe(204);
    const moved = await readRoom(room.roomId, harness.guest);
    expect(moved.queue).toEqual([second, first, third]);
    expect(
      (
        await edit(room.roomId, harness.host, {
          expectedVersion: moved.version,
          edit: { kind: "remove", entryId: second?.entryId },
        })
      ).status,
    ).toBe(204);
    const removed = await readRoom(room.roomId, harness.host);
    expect(removed.queue).toEqual([first, third]);
    expect(
      (
        await edit(room.roomId, harness.host, {
          expectedVersion: removed.version,
          edit: { kind: "move", entryId: first?.entryId, beforeEntryId: null },
        })
      ).status,
    ).toBe(204);
    const last = await readRoom(room.roomId, harness.host);
    expect(last.queue).toEqual([third, first]);
    expect(last.version).toBe(removed.version + 1);
  });

  test("two writes on one version: exactly one wins, the other reloads and retries", async () => {
    const room = await openRoom();
    const responses = await Promise.all([
      edit(room.roomId, harness.host, {
        expectedVersion: 1,
        edit: { kind: "append", trackId: trackId(1) },
      }),
      edit(room.roomId, harness.guest, {
        expectedVersion: 1,
        edit: { kind: "append", trackId: trackId(2) },
      }),
    ]);
    const statuses = responses
      .map((response) => response.status)
      .sort((left, right) => left - right);
    expect(statuses).toEqual([204, 409]);
    const loser = responses.find((response) => response.status === 409);
    const problem = await readJsonObject(loser ?? new Response("{}"));
    expect(problem["code"]).toBe("room_queue_stale");
    expect(
      validateResponse({
        operationId: "mutateRoomQueue",
        status: 409,
        body: problem,
        contentType: "application/problem+json",
      }).kind,
    ).toBe("valid");
    const current = await readRoom(room.roomId, harness.guest);
    expect(current.version).toBe(2);
    expect(current.queue).toHaveLength(1);
    const retried = await edit(room.roomId, harness.guest, {
      expectedVersion: current.version,
      edit: { kind: "append", trackId: trackId(2) },
    });
    expect(retried.status).toBe(204);
    const converged = await readRoom(room.roomId, harness.host);
    expect(converged.body).toEqual((await readRoom(room.roomId, harness.guest)).body);
    expect(converged.queue).toHaveLength(2);
  });

  test("replay without duplicate, and reject a reused key with another body", async () => {
    const room = await openRoom();
    const key = randomUUID();
    const body = { expectedVersion: 1, edit: { kind: "append", trackId: trackId(3) } };
    const concurrent = await Promise.all([
      edit(room.roomId, harness.guest, body, key),
      edit(room.roomId, harness.guest, body, key),
    ]);
    expect(concurrent.map((response) => response.status)).toEqual([204, 204]);
    await append(room.roomId, harness.host, trackId(4));
    const replay = await edit(room.roomId, harness.guest, body, key);
    expect(replay.status).toBe(204);
    expect(await replay.text()).toBe("");
    const state = await readRoom(room.roomId, harness.host);
    expect(state.version).toBe(3);
    expect(state.queue.map((entry) => entry.trackId)).toEqual([trackId(3), trackId(4)]);
    const reused = await edit(
      room.roomId,
      harness.guest,
      { expectedVersion: 3, edit: { kind: "append", trackId: trackId(5) } },
      key,
    );
    const problem = await expectProblem(reused, 409, "idempotency_key_reused");
    expect(
      validateResponse({
        operationId: "mutateRoomQueue",
        status: 409,
        body: problem,
        contentType: "application/problem+json",
      }).kind,
    ).toBe("valid");
    const otherAccount = await edit(room.roomId, harness.host, body, key);
    await expectProblem(otherAccount, 409, "room_queue_stale");
    expect((await readRoom(room.roomId, harness.host)).queue).toHaveLength(2);
  });

  test("a refused edit does not reserve its key", async () => {
    const room = await openRoom();
    const key = randomUUID();
    await expectProblem(
      await edit(
        room.roomId,
        harness.guest,
        { expectedVersion: 5, edit: { kind: "append", trackId: trackId(1) } },
        key,
      ),
      409,
      "room_queue_stale",
    );
    const accepted = await edit(
      room.roomId,
      harness.guest,
      { expectedVersion: 1, edit: { kind: "append", trackId: trackId(1) } },
      key,
    );
    expect(accepted.status).toBe(204);
    expect((await readRoom(room.roomId, harness.host)).version).toBe(2);
  });

  test("an exhausted version refuses the edit", async () => {
    const room = await openRoom();
    await harness.execute(
      `UPDATE social_rooms SET queue_version = ${Number.MAX_SAFE_INTEGER} WHERE id = '${room.roomId}'`,
    );
    const problem = await expectProblem(
      await edit(room.roomId, harness.host, {
        expectedVersion: Number.MAX_SAFE_INTEGER,
        edit: { kind: "append", trackId: trackId(1) },
      }),
      409,
      "room_queue_version_exhausted",
    );
    expect(
      validateResponse({
        operationId: "mutateRoomQueue",
        status: 409,
        body: problem,
        contentType: "application/problem+json",
      }).kind,
    ).toBe("valid");
    expect((await readRoom(room.roomId, harness.host)).queue).toEqual([]);
  });

  test("a storage failure answers a private problem without data", async () => {
    const room = await openRoom();
    await harness.execute("DROP TABLE social_room_queue_entries");
    const response = await send(
      request("GET", `/api/v1/rooms/${room.roomId}`, { actor: harness.host }),
    );
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/problem+json");
    expect((await readJsonObject(response))["code"]).toBe("internal_error");
  });

  test("refuse invalid edits and keep version and order intact", async () => {
    const room = await openRoom();
    await append(room.roomId, harness.host, trackId(1));
    const before = await readRoom(room.roomId, harness.host);
    const entry = before.queue[0]?.entryId;
    const rejected: ReadonlyArray<readonly [unknown, number, string]> = [
      [{ kind: "append", trackId: UNKNOWN_TRACK }, 422, "room_track_unavailable"],
      [{ kind: "append", trackId: MISSING_TRACK }, 422, "room_track_unavailable"],
      [
        { kind: "move", entryId: entry, beforeEntryId: trackId(7) },
        422,
        "room_queue_entry_invalid",
      ],
      [{ kind: "move", entryId: entry, beforeEntryId: entry }, 422, "room_queue_entry_invalid"],
      [{ kind: "remove", entryId: trackId(8) }, 422, "room_queue_entry_invalid"],
      [{ kind: "remove", index: 0 }, 400, "invalid_request"],
      [{ kind: "play", entryId: entry }, 400, "invalid_request"],
    ];
    for (const [badEdit, status, code] of rejected) {
      const problem = await expectProblem(
        await edit(room.roomId, harness.guest, { expectedVersion: before.version, edit: badEdit }),
        status,
        code,
      );
      if (status === 422) {
        expect(
          validateResponse({
            operationId: "mutateRoomQueue",
            status: 422,
            body: problem,
            contentType: "application/problem+json",
          }).kind,
        ).toBe("valid");
      }
    }
    await expectProblem(
      await send(
        request("PATCH", `/api/v1/rooms/${room.roomId}`, {
          actor: harness.guest,
          body: { expectedVersion: before.version, edit: { kind: "append", trackId: trackId(2) } },
          headers: { "idempotency-key": "not-a-uuid" },
        }),
      ),
      400,
      "invalid_request",
    );
    await expectProblem(
      await send(
        request("PATCH", `/api/v1/rooms/${room.roomId}`, {
          actor: harness.guest,
          rawBody: "{",
          headers: { "idempotency-key": randomUUID() },
        }),
      ),
      400,
      "invalid_request",
    );
    expect(await readRoom(room.roomId, harness.host)).toEqual(before);
  });

  test("bound the queue at 200 entries", async () => {
    const room = await openRoom();
    for (let index = 0; index < 200; index += 1) {
      const response = await edit(room.roomId, harness.host, {
        expectedVersion: index + 1,
        edit: { kind: "append", trackId: trackId(index % 20) },
      });
      expect(response.status).toBe(204);
    }
    const full = await readRoom(room.roomId, harness.guest);
    expect(full.queue).toHaveLength(200);
    const problem = await expectProblem(
      await edit(room.roomId, harness.guest, {
        expectedVersion: full.version,
        edit: { kind: "append", trackId: trackId(1) },
      }),
      409,
      "room_queue_full",
    );
    expect(
      validateResponse({
        operationId: "mutateRoomQueue",
        status: 409,
        body: problem,
        contentType: "application/problem+json",
      }).kind,
    ).toBe("valid");
    expect(await readRoom(room.roomId, harness.guest)).toEqual(full);
  });

  test("only the host claims the next entry with a versioned edit", async () => {
    const room = await openRoom();
    await append(room.roomId, harness.guest, trackId(1));
    await append(room.roomId, harness.guest, trackId(2));
    const before = await readRoom(room.roomId, harness.host);
    const [first, second] = before.queue;
    await expectProblem(
      await edit(room.roomId, harness.guest, {
        expectedVersion: before.version,
        edit: { kind: "claim", entryId: first?.entryId },
      }),
      403,
      "forbidden",
    );
    await expectProblem(
      await edit(room.roomId, harness.host, {
        expectedVersion: before.version,
        edit: { kind: "claim", entryId: second?.entryId },
      }),
      422,
      "room_queue_entry_invalid",
    );
    await expectProblem(
      await edit(room.roomId, harness.host, {
        expectedVersion: before.version - 1,
        edit: { kind: "claim", entryId: first?.entryId },
      }),
      409,
      "room_queue_stale",
    );
    expect(
      (
        await edit(room.roomId, harness.host, {
          expectedVersion: before.version,
          edit: { kind: "claim", entryId: first?.entryId },
        })
      ).status,
    ).toBe(204);
    const after = await readRoom(room.roomId, harness.guest);
    expect(after.queue).toEqual([second]);
    expect(after.version).toBe(before.version + 1);
  });

  test("removing the guest mid-read withdraws reads and replays immediately", async () => {
    const room = await openRoom();
    const key = randomUUID();
    const body = { expectedVersion: 1, edit: { kind: "append", trackId: trackId(1) } };
    expect((await edit(room.roomId, harness.guest, body, key)).status).toBe(204);
    expect((await readRoom(room.roomId, harness.guest)).queue).toHaveLength(1);
    const removed = await send(
      request("DELETE", `/api/v1/room-invitations/${room.invitationId}`, { actor: harness.host }),
    );
    expect(removed.status).toBe(204);
    await expectNotFound(
      await send(request("GET", `/api/v1/rooms/${room.roomId}`, { actor: harness.guest })),
    );
    await expectNotFound(await edit(room.roomId, harness.guest, body, key));
    await expectNotFound(
      await send(
        request("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
          actor: harness.guest,
        }),
      ),
    );
    await expectNotFound(
      await send(
        request("DELETE", `/api/v1/room-invitations/${room.invitationId}`, { actor: harness.host }),
      ),
    );
    const hostView = await readRoom(room.roomId, harness.host);
    expect(hostView.body["guest"]).toBeNull();
    expect(hostView.queue).toHaveLength(1);
    expect(await listRooms(harness.guest)).toEqual({ total: 0, items: [] });
    expect((await listRooms(harness.host)).items).toEqual([
      { kind: "hosted", roomId: room.roomId, invitationId: null },
    ]);
  });

  test("a guest leaves, a pending invitation is cancelled, and closing ends the room for both", async () => {
    const room = await openRoom();
    expect(
      (
        await send(
          request("DELETE", `/api/v1/room-invitations/${room.invitationId}`, {
            actor: harness.guest,
          }),
        )
      ).status,
    ).toBe(204);
    await expectNotFound(
      await send(request("GET", `/api/v1/rooms/${room.roomId}`, { actor: harness.guest })),
    );
    expect((await readRoom(room.roomId, harness.host)).body["guest"]).toBeNull();

    const pending = await createRoom();
    const previewBefore = await readJsonObject(
      await send(
        request("GET", `/api/v1/room-invitations/${pending.invitationId}`, { actor: harness.host }),
      ),
    );
    await expectNotFound(
      await send(
        request("DELETE", `/api/v1/room-invitations/${pending.invitationId}`, {
          actor: harness.guest,
        }),
      ),
    );
    const previewAfter = await readJsonObject(
      await send(
        request("GET", `/api/v1/room-invitations/${pending.invitationId}`, { actor: harness.host }),
      ),
    );
    expect(previewAfter).toEqual(previewBefore);
    expect(
      (
        await send(
          request("DELETE", `/api/v1/room-invitations/${pending.invitationId}`, {
            actor: harness.host,
          }),
        )
      ).status,
    ).toBe(204);
    await expectNotFound(
      await send(
        request("PUT", `/api/v1/room-invitations/${pending.invitationId}/acceptance`, {
          actor: harness.guest,
        }),
      ),
    );

    const shared = await openRoom();
    expect(
      (await send(request("DELETE", `/api/v1/rooms/${shared.roomId}`, { actor: harness.host })))
        .status,
    ).toBe(204);
    for (const actor of [harness.host, harness.guest]) {
      await expectNotFound(await send(request("GET", `/api/v1/rooms/${shared.roomId}`, { actor })));
    }
    await expectNotFound(
      await send(request("DELETE", `/api/v1/rooms/${shared.roomId}`, { actor: harness.host })),
    );
    await expectNotFound(
      await edit(shared.roomId, harness.host, {
        expectedVersion: 1,
        edit: { kind: "append", trackId: trackId(1) },
      }),
    );
    expect((await listRooms(harness.guest)).items).toEqual([]);
  });

  test("a room does not touch playlists or favorites of either account", async () => {
    const room = await openRoom();
    await append(room.roomId, harness.guest, trackId(1));
    for (const actor of [harness.host, harness.guest]) {
      const playlists = await harness.handle(request("GET", "/api/v1/playlists", { actor }));
      expect((await readJsonObject(playlists))["total"]).toBe(0);
      const track = await harness.handle(request("GET", `/api/v1/tracks/${trackId(1)}`, { actor }));
      expect((await readJsonObject(track))["favorite"]).toBe(false);
    }
  });
});
