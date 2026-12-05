import { randomUUID } from "node:crypto";
import { validateResponse } from "./contract.ts";

interface Actor {
  readonly cookie: string;
  readonly csrf: string;
  readonly userId: string;
}

interface Reply {
  readonly status: number;
  readonly headers: Headers;
  readonly json: unknown;
  readonly text: string;
}

export interface SocialSuiteInput {
  readonly baseUrl: string;
  readonly owner: { readonly username: string; readonly password: string };
  readonly check: (name: string, run: () => Promise<void>) => Promise<void>;
}

const MEMBER_PASSWORD = "conformance-member-password";
const MEMBERS = [
  { username: "p5-guest", password: MEMBER_PASSWORD, displayName: "P5 Guest" },
  { username: "p5-third", password: MEMBER_PASSWORD, displayName: "P5 Third" },
];

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

const asArray = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Error(message);
};

const lexical = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

export const runSocialChecks = async (input: SocialSuiteInput): Promise<void> => {
  const call = async (
    method: string,
    path: string,
    options: {
      readonly actor?: Actor;
      readonly body?: unknown;
      readonly csrf?: boolean;
      readonly key?: string;
    } = {},
  ): Promise<Reply> => {
    const headers: Record<string, string> = {};
    if (options.actor !== undefined) headers["cookie"] = options.actor.cookie;
    if (options.actor !== undefined && options.csrf !== false && method !== "GET") {
      headers["x-sonar-csrf"] = options.actor.csrf;
    }
    if (options.key !== undefined) headers["idempotency-key"] = options.key;
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    const response = await fetch(`${input.baseUrl}${path}`, init);
    const text = await response.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, headers: response.headers, json, text };
  };

  const expectSchema = (operationId: string, reply: Reply, contentType = "application/json") => {
    const validation = validateResponse(operationId, reply.status, reply.json, contentType);
    if (validation.kind === "missing_schema") throw new Error(validation.message);
    if (validation.kind === "invalid") {
      throw new Error(`${operationId} ${reply.status} schema: ${validation.errors.join("; ")}`);
    }
  };

  const expectPrivate = (reply: Reply) => {
    assert(
      reply.headers.get("cache-control") === "private, no-store",
      `cache-control=${String(reply.headers.get("cache-control"))}`,
    );
  };

  const expectStatus = (reply: Reply, status: number, label: string, code?: string) => {
    expectPrivate(reply);
    assert(reply.status === status, `${label} answered ${reply.status}`);
    if (code !== undefined) {
      const actual = asRecord(reply.json)["code"];
      assert(actual === code, `${label} code=${String(actual)}`);
    }
  };

  const expectNotFound = (reply: Reply, label: string, operationId: string) => {
    expectStatus(reply, 404, label, "not_found");
    expectSchema(operationId, reply, "application/problem+json");
  };

  const login = async (username: string, password: string): Promise<Actor> => {
    const response = await fetch(`${input.baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    assert(response.status === 200, `login ${username} answered ${response.status}`);
    const body = asRecord(await response.json());
    const session = response.headers
      .getSetCookie()
      .find((value) => value.startsWith("sonar_session="));
    return {
      cookie: session?.split(";")[0] ?? "",
      csrf: String(body["csrfToken"]),
      userId: String(asRecord(body["user"])["id"]),
    };
  };

  const actors: { host?: Actor; guest?: Actor; third?: Actor } = {};
  const required = (actor: Actor | undefined): Actor => {
    assert(actor !== undefined, "P5 accounts are not provisioned");
    return actor;
  };
  const trackIds: Array<string> = [];

  await input.check("social: fixture provisions two member accounts", async () => {
    const owner = await login(input.owner.username, input.owner.password);
    for (const member of MEMBERS) {
      const created = await call("POST", "/api/v1/users", { actor: owner, body: member });
      assert(created.status === 201, `member ${member.username} answered ${created.status}`);
    }
    actors.host = await login(input.owner.username, input.owner.password);
    actors.guest = await login("p5-guest", MEMBER_PASSWORD);
    actors.third = await login("p5-third", MEMBER_PASSWORD);
    const tracks = await call("GET", "/api/v1/tracks?limit=200", { actor: actors.host });
    for (const item of asArray(asRecord(tracks.json)["items"])) {
      trackIds.push(String(asRecord(item)["id"]));
    }
    trackIds.sort(lexical);
    assert(trackIds.length >= 10, `need 10 tracks, found ${trackIds.length}`);
  });

  const createRoom = async (recipientUsername: string) => {
    const reply = await call("POST", "/api/v1/rooms", {
      actor: required(actors.host),
      body: { recipientUsername },
    });
    expectStatus(reply, 201, "create room");
    expectSchema("createRoom", reply);
    const body = asRecord(reply.json);
    return { roomId: String(body["roomId"]), invitationId: String(body["invitationId"]) };
  };

  const readRoom = async (roomId: string, actor: Actor) => {
    const reply = await call("GET", `/api/v1/rooms/${roomId}`, { actor });
    expectStatus(reply, 200, "read room");
    expectSchema("getRoom", reply);
    const body = asRecord(reply.json);
    return {
      body,
      version: Number(body["queueVersion"]),
      queue: asArray(body["queue"]).map((entry) => ({
        entryId: String(asRecord(entry)["entryId"]),
        trackId: String(asRecord(entry)["trackId"]),
      })),
    };
  };

  const edit = (roomId: string, actor: Actor, body: unknown, key: string = randomUUID()) =>
    call("PATCH", `/api/v1/rooms/${roomId}`, { actor, body, key });

  const appendTrack = async (roomId: string, actor: Actor, track: string) => {
    const current = await readRoom(roomId, actor);
    const reply = await edit(roomId, actor, {
      expectedVersion: current.version,
      edit: { kind: "append", trackId: track },
    });
    expectStatus(reply, 204, "append");
  };

  const openRoom = async () => {
    const room = await createRoom("p5-guest");
    const accepted = await call("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
      actor: required(actors.guest),
    });
    expectStatus(accepted, 200, "accept");
    expectSchema("acceptRoomInvitation", accepted);
    return room;
  };

  const track = (index: number): string => trackIds[index] ?? "";

  await input.check("social: create, private preview, accept and one shared queue", async () => {
    const guest = required(actors.guest);
    const host = required(actors.host);
    const room = await createRoom("p5-guest");
    const preview = await call("GET", `/api/v1/room-invitations/${room.invitationId}`, {
      actor: guest,
    });
    expectStatus(preview, 200, "preview");
    expectSchema("getRoomInvitation", preview);
    assert(!preview.text.includes(room.roomId), "preview leaks the room ID");
    expectNotFound(
      await call("GET", `/api/v1/rooms/${room.roomId}`, { actor: guest }),
      "guest read before acceptance",
      "getRoom",
    );
    const accepted = await call("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
      actor: guest,
    });
    expectStatus(accepted, 200, "accept");
    assert(asRecord(accepted.json)["roomId"] === room.roomId, "accept returned another room");
    await appendTrack(room.roomId, guest, track(0));
    const hostView = await readRoom(room.roomId, host);
    const guestView = await readRoom(room.roomId, guest);
    assert(JSON.stringify(hostView.body) === JSON.stringify(guestView.body), "views diverge");
    assert(asRecord(hostView.body["guest"])["id"] === guest.userId, "guest missing from snapshot");
  });

  await input.check("social: third, anonymous and CSRF-less callers are refused", async () => {
    const third = required(actors.third);
    const guest = required(actors.guest);
    const room = await openRoom();
    expectNotFound(
      await call("GET", `/api/v1/room-invitations/${room.invitationId}`, { actor: third }),
      "third preview",
      "getRoomInvitation",
    );
    expectNotFound(
      await call("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
        actor: third,
      }),
      "third accept",
      "acceptRoomInvitation",
    );
    expectNotFound(
      await call("GET", `/api/v1/rooms/${room.roomId}`, { actor: third }),
      "third read",
      "getRoom",
    );
    expectNotFound(
      await edit(room.roomId, third, {
        expectedVersion: 1,
        edit: { kind: "append", trackId: track(0) },
      }),
      "third edit",
      "mutateRoomQueue",
    );
    expectStatus(await call("GET", `/api/v1/rooms/${room.roomId}`), 401, "anonymous read");
    const noCsrf = await call("PATCH", `/api/v1/rooms/${room.roomId}`, {
      actor: guest,
      csrf: false,
      key: randomUUID(),
      body: { expectedVersion: 1, edit: { kind: "append", trackId: track(0) } },
    });
    expectStatus(noCsrf, 403, "edit without CSRF", "csrf_missing");
    assert((await readRoom(room.roomId, guest)).version === 1, "a refused edit changed the room");
  });

  await input.check("social: known, unknown and self recipients get the same answer", async () => {
    const shapes = new Set<string>();
    const previews = new Set<string>();
    for (const recipient of [
      "p5-guest",
      "nobody-at-all",
      input.owner.username,
      input.owner.username.toUpperCase(),
    ]) {
      const room = await createRoom(recipient);
      shapes.add(JSON.stringify(Object.keys(room).sort()));
      const preview = await call("GET", `/api/v1/room-invitations/${room.invitationId}`, {
        actor: required(actors.host),
      });
      previews.add(JSON.stringify({ ...asRecord(preview.json), expiresAt: "-" }));
    }
    assert(shapes.size === 1 && previews.size === 1, "creation discloses the recipient lookup");
  });

  await input.check("social: the recipient username matches without regard to case", async () => {
    const room = await createRoom("P5-Guest");
    const accepted = await call("PUT", `/api/v1/room-invitations/${room.invitationId}/acceptance`, {
      actor: required(actors.guest),
    });
    expectStatus(accepted, 200, "accept a differently cased invitation");
    expectSchema("acceptRoomInvitation", accepted);
    assert(asRecord(accepted.json)["roomId"] === room.roomId, "accept returned another room");
  });

  await input.check("social: rooms are recovered from a fresh session", async () => {
    const room = await openRoom();
    const freshGuest = await login("p5-guest", MEMBER_PASSWORD);
    const guestList = await call("GET", "/api/v1/rooms", { actor: freshGuest });
    expectStatus(guestList, 200, "guest list");
    expectSchema("listMyRooms", guestList);
    assert(
      asArray(asRecord(guestList.json)["items"]).some(
        (item) => asRecord(item)["kind"] === "guest" && asRecord(item)["roomId"] === room.roomId,
      ),
      "guest cannot recover the room",
    );
    const freshHost = await login(input.owner.username, input.owner.password);
    const hostList = await call("GET", "/api/v1/rooms", { actor: freshHost });
    expectSchema("listMyRooms", hostList);
    assert(
      asArray(asRecord(hostList.json)["items"]).some(
        (item) =>
          asRecord(item)["roomId"] === room.roomId &&
          asRecord(item)["invitationId"] === room.invitationId,
      ),
      "host cannot recover the room",
    );
    const thirdList = await call("GET", "/api/v1/rooms", { actor: required(actors.third) });
    assert(asRecord(thirdList.json)["total"] === 0, "third sees rooms");
  });

  await input.check("social: two occurrences of one track stay distinct", async () => {
    const host = required(actors.host);
    const room = await openRoom();
    await appendTrack(room.roomId, host, track(1));
    await appendTrack(room.roomId, required(actors.guest), track(1));
    const before = await readRoom(room.roomId, host);
    const [first, second] = before.queue;
    assert(first !== undefined && second !== undefined, "two entries expected");
    assert(first.entryId !== second.entryId, "entry IDs collide");
    const moved = await edit(room.roomId, host, {
      expectedVersion: before.version,
      edit: { kind: "move", entryId: second.entryId, beforeEntryId: first.entryId },
    });
    expectStatus(moved, 204, "move");
    const removed = await edit(room.roomId, host, {
      expectedVersion: before.version + 1,
      edit: { kind: "remove", entryId: second.entryId },
    });
    expectStatus(removed, 204, "remove");
    const after = await readRoom(room.roomId, host);
    assert(
      JSON.stringify(after.queue) === JSON.stringify([first]),
      "the other occurrence moved or vanished",
    );
  });

  await input.check("social: one of two concurrent writes wins, the other retries", async () => {
    const host = required(actors.host);
    const guest = required(actors.guest);
    const room = await openRoom();
    const replies = await Promise.all([
      edit(room.roomId, host, { expectedVersion: 1, edit: { kind: "append", trackId: track(2) } }),
      edit(room.roomId, guest, { expectedVersion: 1, edit: { kind: "append", trackId: track(3) } }),
    ]);
    const statuses = replies.map((reply) => reply.status).sort((left, right) => left - right);
    assert(JSON.stringify(statuses) === "[204,409]", `statuses=${JSON.stringify(statuses)}`);
    const loser = replies.find((reply) => reply.status === 409);
    assert(asRecord(loser?.json)["code"] === "room_queue_stale", "loser is not room_queue_stale");
    if (loser !== undefined) expectSchema("mutateRoomQueue", loser, "application/problem+json");
    const current = await readRoom(room.roomId, guest);
    assert(current.version === 2 && current.queue.length === 1, "both writes applied");
    expectStatus(
      await edit(room.roomId, guest, {
        expectedVersion: current.version,
        edit: { kind: "append", trackId: track(3) },
      }),
      204,
      "retry",
    );
  });

  await input.check(
    "social: a replayed edit does not duplicate and a reused key fails",
    async () => {
      const guest = required(actors.guest);
      const room = await openRoom();
      const key = randomUUID();
      const body = { expectedVersion: 1, edit: { kind: "append", trackId: track(4) } };
      expectStatus(await edit(room.roomId, guest, body, key), 204, "first");
      await appendTrack(room.roomId, required(actors.host), track(5));
      expectStatus(await edit(room.roomId, guest, body, key), 204, "replay");
      const state = await readRoom(room.roomId, guest);
      assert(state.version === 3 && state.queue.length === 2, "replay wrote twice");
      const reused = await edit(
        room.roomId,
        guest,
        { expectedVersion: 3, edit: { kind: "append", trackId: track(6) } },
        key,
      );
      expectStatus(reused, 409, "reused key", "idempotency_key_reused");
      expectSchema("mutateRoomQueue", reused, "application/problem+json");
    },
  );

  await input.check("social: invalid edits and a full queue change nothing", async () => {
    const host = required(actors.host);
    const room = await openRoom();
    for (let index = 0; index < 200; index += 1) {
      expectStatus(
        await edit(room.roomId, host, {
          expectedVersion: index + 1,
          edit: { kind: "append", trackId: track(index % 10) },
        }),
        204,
        "fill",
      );
    }
    const full = await readRoom(room.roomId, host);
    const refusals: ReadonlyArray<readonly [unknown, number, string]> = [
      [{ kind: "append", trackId: track(0) }, 409, "room_queue_full"],
      [
        { kind: "remove", entryId: "00000000-0000-7000-8000-00000000dead" },
        422,
        "room_queue_entry_invalid",
      ],
      [
        {
          kind: "move",
          entryId: full.queue[0]?.entryId,
          beforeEntryId: "00000000-0000-7000-8000-00000000beef",
        },
        422,
        "room_queue_entry_invalid",
      ],
    ];
    for (const [badEdit, status, code] of refusals) {
      const reply = await edit(room.roomId, host, { expectedVersion: full.version, edit: badEdit });
      expectStatus(reply, status, code, code);
      expectSchema("mutateRoomQueue", reply, "application/problem+json");
    }
    const afterRemoval = await edit(room.roomId, host, {
      expectedVersion: full.version,
      edit: { kind: "remove", entryId: full.queue[0]?.entryId },
    });
    expectStatus(afterRemoval, 204, "remove from full");
    const unknownTrack = await edit(room.roomId, host, {
      expectedVersion: full.version + 1,
      edit: { kind: "append", trackId: "00000000-0000-7000-8000-00000000f00d" },
    });
    expectStatus(unknownTrack, 422, "unknown track", "room_track_unavailable");
    const after = await readRoom(room.roomId, host);
    assert(after.version === full.version + 1 && after.queue.length === 199, "refusal wrote");
  });

  await input.check("social: only the host claims the next entry", async () => {
    const host = required(actors.host);
    const guest = required(actors.guest);
    const room = await openRoom();
    await appendTrack(room.roomId, guest, track(7));
    await appendTrack(room.roomId, guest, track(8));
    const before = await readRoom(room.roomId, host);
    const claim = (actor: Actor, entryId: string | undefined, expectedVersion: number) =>
      edit(room.roomId, actor, { expectedVersion, edit: { kind: "claim", entryId } });
    expectStatus(
      await claim(guest, before.queue[0]?.entryId, before.version),
      403,
      "guest claim",
      "forbidden",
    );
    expectStatus(
      await claim(host, before.queue[1]?.entryId, before.version),
      422,
      "claim second",
      "room_queue_entry_invalid",
    );
    expectStatus(
      await claim(host, before.queue[0]?.entryId, before.version - 1),
      409,
      "stale claim",
      "room_queue_stale",
    );
    expectStatus(await claim(host, before.queue[0]?.entryId, before.version), 204, "claim");
    const after = await readRoom(room.roomId, guest);
    assert(
      JSON.stringify(after.queue) === JSON.stringify([before.queue[1]]),
      "claim removed the wrong entry",
    );
  });

  await input.check("social: removal, departure and closure withdraw access at once", async () => {
    const host = required(actors.host);
    const guest = required(actors.guest);
    const removedRoom = await openRoom();
    const key = randomUUID();
    const body = { expectedVersion: 1, edit: { kind: "append", trackId: track(0) } };
    expectStatus(await edit(removedRoom.roomId, guest, body, key), 204, "guest edit");
    await readRoom(removedRoom.roomId, guest);
    expectStatus(
      await call("DELETE", `/api/v1/room-invitations/${removedRoom.invitationId}`, { actor: host }),
      204,
      "remove guest",
    );
    expectNotFound(
      await call("GET", `/api/v1/rooms/${removedRoom.roomId}`, { actor: guest }),
      "removed guest read",
      "getRoom",
    );
    expectNotFound(
      await edit(removedRoom.roomId, guest, body, key),
      "removed guest replay",
      "mutateRoomQueue",
    );
    const leftRoom = await openRoom();
    expectStatus(
      await call("DELETE", `/api/v1/room-invitations/${leftRoom.invitationId}`, { actor: guest }),
      204,
      "leave",
    );
    expectNotFound(
      await call("GET", `/api/v1/rooms/${leftRoom.roomId}`, { actor: guest }),
      "departed guest read",
      "getRoom",
    );
    const closedRoom = await openRoom();
    expectStatus(
      await call("DELETE", `/api/v1/rooms/${closedRoom.roomId}`, { actor: host }),
      204,
      "close",
    );
    for (const actor of [host, guest]) {
      expectNotFound(
        await call("GET", `/api/v1/rooms/${closedRoom.roomId}`, { actor }),
        "closed room read",
        "getRoom",
      );
    }
  });

  const favorites = async (actor: Actor, indexes: ReadonlyArray<number>) => {
    for (const id of trackIds) {
      const reply = await call(
        indexes.includes(trackIds.indexOf(id)) ? "PUT" : "DELETE",
        `/api/v1/tracks/${id}/favorite`,
        { actor },
      );
      assert(reply.status === 204, `favorite answered ${reply.status}`);
    }
  };

  const invite = async (from: Actor, recipientUsername: string) => {
    const reply = await call("POST", "/api/v1/taste-blends", {
      actor: from,
      body: { recipientUsername },
    });
    expectStatus(reply, 201, "invite blend");
    expectSchema("inviteTasteBlend", reply);
    return String(asRecord(reply.json)["blendId"]);
  };

  const accept = (actor: Actor, blendId: string) =>
    call("PUT", `/api/v1/taste-blends/${blendId}/acceptance`, { actor });

  const result = (actor: Actor, blendId: string) =>
    call("GET", `/api/v1/taste-blends/${blendId}/result`, { actor });

  await input.check(
    "social: taste consents are separate from rooms and from each other",
    async () => {
      const guest = required(actors.guest);
      const third = required(actors.third);
      await openRoom();
      const before = await call("GET", "/api/v1/taste-blends", { actor: guest });
      expectSchema("listMyTasteBlends", before);
      const blendId = await invite(guest, "p5-third");
      for (const actor of [guest, third, required(actors.host)]) {
        expectNotFound(
          await result(actor, blendId),
          "result before second consent",
          "getTasteBlendResult",
        );
      }
      expectNotFound(
        await accept(required(actors.host), blendId),
        "host accepts",
        "acceptTasteBlend",
      );
      expectNotFound(await accept(guest, blendId), "inviter accepts", "acceptTasteBlend");
      expectStatus(await accept(third, blendId), 204, "recipient accepts");
      expectStatus(await result(third, blendId), 200, "result after consents");
      expectNotFound(
        await result(required(actors.host), blendId),
        "host reads result",
        "getTasteBlendResult",
      );
    },
  );

  await input.check("social: taste vectors give the documented score and selection", async () => {
    const guest = required(actors.guest);
    const third = required(actors.third);
    const vectors = [
      { first: [0, 1, 2, 3], second: [0, 1, 2, 3, 4], score: undefined, selection: [] },
      { first: [0, 1, 2, 3, 4], second: [5, 6, 7, 8, 9], score: 0, selection: [0, 1, 5, 6] },
      { first: [0, 1, 2, 3, 4], second: [0, 1, 2, 3, 4], score: 100, selection: [0, 1] },
      {
        first: [0, 1, 2, 3, 4],
        second: [0, 2, 3, 5, 6, 7],
        score: 38,
        selection: [0, 1, 2, 4, 5, 6],
      },
    ];
    for (const vector of vectors) {
      await favorites(guest, vector.first);
      await favorites(third, vector.second);
      const forward = await invite(guest, "p5-third");
      expectStatus(await accept(third, forward), 204, "accept forward");
      const backward = await invite(third, "p5-guest");
      expectStatus(await accept(guest, backward), 204, "accept backward");
      for (const [actor, blendId] of [
        [guest, forward],
        [third, backward],
      ] as const) {
        const reply = await result(actor, blendId);
        expectStatus(reply, 200, "result");
        expectSchema("getTasteBlendResult", reply);
        const body = asRecord(reply.json);
        if (vector.score === undefined) {
          assert(
            JSON.stringify(body) ===
              JSON.stringify({ state: "insufficient_signal", basis: "favorites" }),
            `insufficient signal expected, got ${reply.text}`,
          );
          continue;
        }
        assert(body["scorePercent"] === vector.score, `score=${String(body["scorePercent"])}`);
        assert(
          JSON.stringify(body["trackIds"]) === JSON.stringify(vector.selection.map(track)),
          `selection=${JSON.stringify(body["trackIds"])}`,
        );
      }
    }
    await favorites(guest, []);
    await favorites(third, []);
  });

  await input.check("social: either account recovers and revokes its consent", async () => {
    const third = required(actors.third);
    const blendId = await invite(required(actors.guest), "p5-third");
    expectStatus(await accept(third, blendId), 204, "accept");
    const freshGuest = await login("p5-guest", MEMBER_PASSWORD);
    const listed = await call("GET", "/api/v1/taste-blends", { actor: freshGuest });
    expectSchema("listMyTasteBlends", listed);
    assert(
      asArray(asRecord(listed.json)["items"]).some(
        (item) => asRecord(item)["kind"] === "active" && asRecord(item)["blendId"] === blendId,
      ),
      "fresh session cannot recover the blend",
    );
    expectStatus(
      await call("DELETE", `/api/v1/taste-blends/${blendId}`, { actor: freshGuest }),
      204,
      "revoke",
    );
    expectNotFound(await result(third, blendId), "result after revocation", "getTasteBlendResult");
    expectNotFound(
      await call("DELETE", `/api/v1/taste-blends/${blendId}`, { actor: third }),
      "repeat revocation",
      "revokeTasteBlend",
    );
  });
};
