import { Predicate } from "effect";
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
  Predicate.isObject(value) ? Object.fromEntries(Object.entries(value)) : {};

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
  const call = async (options: {
    readonly method: string;
    readonly path: string;
    readonly actor?: Actor;
    readonly body?: unknown;
    readonly csrf?: boolean;
    readonly key?: string;
  }): Promise<Reply> => {
    const headers: Record<string, string> = {};
    if (options.actor !== undefined) headers["cookie"] = options.actor.cookie;
    if (options.actor !== undefined && options.csrf !== false && options.method !== "GET") {
      headers["x-sonar-csrf"] = options.actor.csrf;
    }
    if (options.key !== undefined) headers["idempotency-key"] = options.key;
    const init: RequestInit = { method: options.method, headers };
    if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    const response = await fetch(`${input.baseUrl}${options.path}`, init);
    const text = await response.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, headers: response.headers, json, text };
  };

  const expectSchema = ({
    operationId,
    reply,
    contentType = "application/json",
  }: {
    readonly operationId: string;
    readonly reply: Reply;
    readonly contentType?: string;
  }) => {
    const validation = validateResponse({
      operationId,
      status: reply.status,
      body: reply.json,
      contentType,
    });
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

  const expectStatus = ({
    reply,
    status,
    label,
    code,
  }: {
    readonly reply: Reply;
    readonly status: number;
    readonly label: string;
    readonly code?: string;
  }) => {
    expectPrivate(reply);
    assert(reply.status === status, `${label} answered ${reply.status}`);
    if (code !== undefined) {
      const actual = asRecord(reply.json)["code"];
      assert(actual === code, `${label} code=${String(actual)}`);
    }
  };

  const expectNotFound = ({
    reply,
    label,
    operationId,
  }: {
    readonly reply: Reply;
    readonly label: string;
    readonly operationId: string;
  }) => {
    expectStatus({ reply, status: 404, label, code: "not_found" });
    expectSchema({ operationId, reply, contentType: "application/problem+json" });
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
      const created = await call({
        method: "POST",
        path: "/api/v1/users",
        actor: owner,
        body: member,
      });
      assert(created.status === 201, `member ${member.username} answered ${created.status}`);
    }
    actors.host = await login(input.owner.username, input.owner.password);
    actors.guest = await login("p5-guest", MEMBER_PASSWORD);
    actors.third = await login("p5-third", MEMBER_PASSWORD);
    const tracks = await call({
      method: "GET",
      path: "/api/v1/tracks?limit=200",
      actor: actors.host,
    });
    for (const item of asArray(asRecord(tracks.json)["items"])) {
      trackIds.push(String(asRecord(item)["id"]));
    }
    trackIds.sort(lexical);
    assert(trackIds.length >= 10, `need 10 tracks, found ${trackIds.length}`);
  });

  const createRoom = async (recipientUsername: string) => {
    const reply = await call({
      method: "POST",
      path: "/api/v1/rooms",
      actor: required(actors.host),
      body: { recipientUsername },
    });
    expectStatus({ reply, status: 201, label: "create room" });
    expectSchema({ operationId: "createRoom", reply });
    const body = asRecord(reply.json);
    return { roomId: String(body["roomId"]), invitationId: String(body["invitationId"]) };
  };

  const readRoom = async (roomId: string, actor: Actor) => {
    const reply = await call({ method: "GET", path: `/api/v1/rooms/${roomId}`, actor });
    expectStatus({ reply, status: 200, label: "read room" });
    expectSchema({ operationId: "getRoom", reply });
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

  const edit = ({
    roomId,
    actor,
    body,
    key = randomUUID(),
  }: {
    readonly roomId: string;
    readonly actor: Actor;
    readonly body: unknown;
    readonly key?: string;
  }) => call({ method: "PATCH", path: `/api/v1/rooms/${roomId}`, actor, body, key });

  const appendTrack = async ({
    roomId,
    actor,
    track,
  }: {
    readonly roomId: string;
    readonly actor: Actor;
    readonly track: string;
  }) => {
    const current = await readRoom(roomId, actor);
    const reply = await edit({
      roomId,
      actor,
      body: {
        expectedVersion: current.version,
        edit: { kind: "append", trackId: track },
      },
    });
    expectStatus({ reply, status: 204, label: "append" });
  };

  const openRoom = async () => {
    const room = await createRoom("p5-guest");
    const accepted = await call({
      method: "PUT",
      path: `/api/v1/room-invitations/${room.invitationId}/acceptance`,
      actor: required(actors.guest),
    });
    expectStatus({ reply: accepted, status: 200, label: "accept" });
    expectSchema({ operationId: "acceptRoomInvitation", reply: accepted });
    return room;
  };

  const track = (index: number): string => trackIds[index] ?? "";

  await input.check("social: create, private preview, accept and one shared queue", async () => {
    const guest = required(actors.guest);
    const host = required(actors.host);
    const room = await createRoom("p5-guest");
    const preview = await call({
      method: "GET",
      path: `/api/v1/room-invitations/${room.invitationId}`,
      actor: guest,
    });
    expectStatus({ reply: preview, status: 200, label: "preview" });
    expectSchema({ operationId: "getRoomInvitation", reply: preview });
    assert(!preview.text.includes(room.roomId), "preview leaks the room ID");
    expectNotFound({
      reply: await call({ method: "GET", path: `/api/v1/rooms/${room.roomId}`, actor: guest }),
      label: "guest read before acceptance",
      operationId: "getRoom",
    });
    const accepted = await call({
      method: "PUT",
      path: `/api/v1/room-invitations/${room.invitationId}/acceptance`,
      actor: guest,
    });
    expectStatus({ reply: accepted, status: 200, label: "accept" });
    assert(asRecord(accepted.json)["roomId"] === room.roomId, "accept returned another room");
    await appendTrack({ roomId: room.roomId, actor: guest, track: track(0) });
    const hostView = await readRoom(room.roomId, host);
    const guestView = await readRoom(room.roomId, guest);
    assert(JSON.stringify(hostView.body) === JSON.stringify(guestView.body), "views diverge");
    assert(asRecord(hostView.body["guest"])["id"] === guest.userId, "guest missing from snapshot");
  });

  await input.check("social: third, anonymous and CSRF-less callers are refused", async () => {
    const third = required(actors.third);
    const guest = required(actors.guest);
    const room = await openRoom();
    expectNotFound({
      reply: await call({
        method: "GET",
        path: `/api/v1/room-invitations/${room.invitationId}`,
        actor: third,
      }),
      label: "third preview",
      operationId: "getRoomInvitation",
    });
    expectNotFound({
      reply: await call({
        method: "PUT",
        path: `/api/v1/room-invitations/${room.invitationId}/acceptance`,
        actor: third,
      }),
      label: "third accept",
      operationId: "acceptRoomInvitation",
    });
    expectNotFound({
      reply: await call({ method: "GET", path: `/api/v1/rooms/${room.roomId}`, actor: third }),
      label: "third read",
      operationId: "getRoom",
    });
    expectNotFound({
      reply: await edit({
        roomId: room.roomId,
        actor: third,
        body: {
          expectedVersion: 1,
          edit: { kind: "append", trackId: track(0) },
        },
      }),
      label: "third edit",
      operationId: "mutateRoomQueue",
    });
    expectStatus({
      reply: await call({ method: "GET", path: `/api/v1/rooms/${room.roomId}` }),
      status: 401,
      label: "anonymous read",
    });
    const noCsrf = await call({
      method: "PATCH",
      path: `/api/v1/rooms/${room.roomId}`,
      actor: guest,
      csrf: false,
      key: randomUUID(),
      body: { expectedVersion: 1, edit: { kind: "append", trackId: track(0) } },
    });
    expectStatus({ reply: noCsrf, status: 403, label: "edit without CSRF", code: "csrf_missing" });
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
      const preview = await call({
        method: "GET",
        path: `/api/v1/room-invitations/${room.invitationId}`,
        actor: required(actors.host),
      });
      previews.add(JSON.stringify({ ...asRecord(preview.json), expiresAt: "-" }));
    }
    assert(shapes.size === 1 && previews.size === 1, "creation discloses the recipient lookup");
  });

  await input.check("social: the recipient username matches without regard to case", async () => {
    const room = await createRoom("P5-Guest");
    const accepted = await call({
      method: "PUT",
      path: `/api/v1/room-invitations/${room.invitationId}/acceptance`,
      actor: required(actors.guest),
    });
    expectStatus({ reply: accepted, status: 200, label: "accept a differently cased invitation" });
    expectSchema({ operationId: "acceptRoomInvitation", reply: accepted });
    assert(asRecord(accepted.json)["roomId"] === room.roomId, "accept returned another room");
  });

  await input.check("social: rooms are recovered from a fresh session", async () => {
    const room = await openRoom();
    const freshGuest = await login("p5-guest", MEMBER_PASSWORD);
    const guestList = await call({ method: "GET", path: "/api/v1/rooms", actor: freshGuest });
    expectStatus({ reply: guestList, status: 200, label: "guest list" });
    expectSchema({ operationId: "listMyRooms", reply: guestList });
    assert(
      asArray(asRecord(guestList.json)["items"]).some(
        (item) => asRecord(item)["kind"] === "guest" && asRecord(item)["roomId"] === room.roomId,
      ),
      "guest cannot recover the room",
    );
    const freshHost = await login(input.owner.username, input.owner.password);
    const hostList = await call({ method: "GET", path: "/api/v1/rooms", actor: freshHost });
    expectSchema({ operationId: "listMyRooms", reply: hostList });
    assert(
      asArray(asRecord(hostList.json)["items"]).some(
        (item) =>
          asRecord(item)["roomId"] === room.roomId &&
          asRecord(item)["invitationId"] === room.invitationId,
      ),
      "host cannot recover the room",
    );
    const thirdList = await call({
      method: "GET",
      path: "/api/v1/rooms",
      actor: required(actors.third),
    });
    assert(asRecord(thirdList.json)["total"] === 0, "third sees rooms");
  });

  await input.check("social: two occurrences of one track stay distinct", async () => {
    const host = required(actors.host);
    const room = await openRoom();
    await appendTrack({ roomId: room.roomId, actor: host, track: track(1) });
    await appendTrack({ roomId: room.roomId, actor: required(actors.guest), track: track(1) });
    const before = await readRoom(room.roomId, host);
    const [first, second] = before.queue;
    assert(first !== undefined && second !== undefined, "two entries expected");
    assert(first.entryId !== second.entryId, "entry IDs collide");
    const moved = await edit({
      roomId: room.roomId,
      actor: host,
      body: {
        expectedVersion: before.version,
        edit: { kind: "move", entryId: second.entryId, beforeEntryId: first.entryId },
      },
    });
    expectStatus({ reply: moved, status: 204, label: "move" });
    const removed = await edit({
      roomId: room.roomId,
      actor: host,
      body: {
        expectedVersion: before.version + 1,
        edit: { kind: "remove", entryId: second.entryId },
      },
    });
    expectStatus({ reply: removed, status: 204, label: "remove" });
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
      edit({
        roomId: room.roomId,
        actor: host,
        body: { expectedVersion: 1, edit: { kind: "append", trackId: track(2) } },
      }),
      edit({
        roomId: room.roomId,
        actor: guest,
        body: { expectedVersion: 1, edit: { kind: "append", trackId: track(3) } },
      }),
    ]);
    const statuses = replies.map((reply) => reply.status).sort((left, right) => left - right);
    assert(JSON.stringify(statuses) === "[204,409]", `statuses=${JSON.stringify(statuses)}`);
    const loser = replies.find((reply) => reply.status === 409);
    assert(asRecord(loser?.json)["code"] === "room_queue_stale", "loser is not room_queue_stale");
    if (loser !== undefined)
      expectSchema({
        operationId: "mutateRoomQueue",
        reply: loser,
        contentType: "application/problem+json",
      });
    const current = await readRoom(room.roomId, guest);
    assert(current.version === 2 && current.queue.length === 1, "both writes applied");
    expectStatus({
      reply: await edit({
        roomId: room.roomId,
        actor: guest,
        body: {
          expectedVersion: current.version,
          edit: { kind: "append", trackId: track(3) },
        },
      }),
      status: 204,
      label: "retry",
    });
  });

  await input.check(
    "social: a replayed edit does not duplicate and a reused key fails",
    async () => {
      const guest = required(actors.guest);
      const room = await openRoom();
      const key = randomUUID();
      const body = { expectedVersion: 1, edit: { kind: "append", trackId: track(4) } };
      expectStatus({
        reply: await edit({ roomId: room.roomId, actor: guest, body, key }),
        status: 204,
        label: "first",
      });
      await appendTrack({ roomId: room.roomId, actor: required(actors.host), track: track(5) });
      expectStatus({
        reply: await edit({ roomId: room.roomId, actor: guest, body, key }),
        status: 204,
        label: "replay",
      });
      const state = await readRoom(room.roomId, guest);
      assert(state.version === 3 && state.queue.length === 2, "replay wrote twice");
      const reused = await edit({
        roomId: room.roomId,
        actor: guest,
        body: { expectedVersion: 3, edit: { kind: "append", trackId: track(6) } },
        key,
      });
      expectStatus({
        reply: reused,
        status: 409,
        label: "reused key",
        code: "idempotency_key_reused",
      });
      expectSchema({
        operationId: "mutateRoomQueue",
        reply: reused,
        contentType: "application/problem+json",
      });
    },
  );

  await input.check("social: invalid edits and a full queue change nothing", async () => {
    const host = required(actors.host);
    const room = await openRoom();
    for (let index = 0; index < 200; index += 1) {
      expectStatus({
        reply: await edit({
          roomId: room.roomId,
          actor: host,
          body: {
            expectedVersion: index + 1,
            edit: { kind: "append", trackId: track(index % 10) },
          },
        }),
        status: 204,
        label: "fill",
      });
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
      const reply = await edit({
        roomId: room.roomId,
        actor: host,
        body: { expectedVersion: full.version, edit: badEdit },
      });
      expectStatus({ reply, status, label: code, code });
      expectSchema({
        operationId: "mutateRoomQueue",
        reply,
        contentType: "application/problem+json",
      });
    }
    const afterRemoval = await edit({
      roomId: room.roomId,
      actor: host,
      body: {
        expectedVersion: full.version,
        edit: { kind: "remove", entryId: full.queue[0]?.entryId },
      },
    });
    expectStatus({ reply: afterRemoval, status: 204, label: "remove from full" });
    const unknownTrack = await edit({
      roomId: room.roomId,
      actor: host,
      body: {
        expectedVersion: full.version + 1,
        edit: { kind: "append", trackId: "00000000-0000-7000-8000-00000000f00d" },
      },
    });
    expectStatus({
      reply: unknownTrack,
      status: 422,
      label: "unknown track",
      code: "room_track_unavailable",
    });
    const after = await readRoom(room.roomId, host);
    assert(after.version === full.version + 1 && after.queue.length === 199, "refusal wrote");
  });

  await input.check("social: only the host claims the next entry", async () => {
    const host = required(actors.host);
    const guest = required(actors.guest);
    const room = await openRoom();
    await appendTrack({ roomId: room.roomId, actor: guest, track: track(7) });
    await appendTrack({ roomId: room.roomId, actor: guest, track: track(8) });
    const before = await readRoom(room.roomId, host);
    const claim = ({
      actor,
      entryId,
      expectedVersion,
    }: {
      readonly actor: Actor;
      readonly entryId: string | undefined;
      readonly expectedVersion: number;
    }) =>
      edit({
        roomId: room.roomId,
        actor,
        body: { expectedVersion, edit: { kind: "claim", entryId } },
      });
    expectStatus({
      reply: await claim({
        actor: guest,
        entryId: before.queue[0]?.entryId,
        expectedVersion: before.version,
      }),
      status: 403,
      label: "guest claim",
      code: "forbidden",
    });
    expectStatus({
      reply: await claim({
        actor: host,
        entryId: before.queue[1]?.entryId,
        expectedVersion: before.version,
      }),
      status: 422,
      label: "claim second",
      code: "room_queue_entry_invalid",
    });
    expectStatus({
      reply: await claim({
        actor: host,
        entryId: before.queue[0]?.entryId,
        expectedVersion: before.version - 1,
      }),
      status: 409,
      label: "stale claim",
      code: "room_queue_stale",
    });
    expectStatus({
      reply: await claim({
        actor: host,
        entryId: before.queue[0]?.entryId,
        expectedVersion: before.version,
      }),
      status: 204,
      label: "claim",
    });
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
    expectStatus({
      reply: await edit({ roomId: removedRoom.roomId, actor: guest, body, key }),
      status: 204,
      label: "guest edit",
    });
    await readRoom(removedRoom.roomId, guest);
    expectStatus({
      reply: await call({
        method: "DELETE",
        path: `/api/v1/room-invitations/${removedRoom.invitationId}`,
        actor: host,
      }),
      status: 204,
      label: "remove guest",
    });
    expectNotFound({
      reply: await call({
        method: "GET",
        path: `/api/v1/rooms/${removedRoom.roomId}`,
        actor: guest,
      }),
      label: "removed guest read",
      operationId: "getRoom",
    });
    expectNotFound({
      reply: await edit({ roomId: removedRoom.roomId, actor: guest, body, key }),
      label: "removed guest replay",
      operationId: "mutateRoomQueue",
    });
    const leftRoom = await openRoom();
    expectStatus({
      reply: await call({
        method: "DELETE",
        path: `/api/v1/room-invitations/${leftRoom.invitationId}`,
        actor: guest,
      }),
      status: 204,
      label: "leave",
    });
    expectNotFound({
      reply: await call({ method: "GET", path: `/api/v1/rooms/${leftRoom.roomId}`, actor: guest }),
      label: "departed guest read",
      operationId: "getRoom",
    });
    const closedRoom = await openRoom();
    expectStatus({
      reply: await call({
        method: "DELETE",
        path: `/api/v1/rooms/${closedRoom.roomId}`,
        actor: host,
      }),
      status: 204,
      label: "close",
    });
    for (const actor of [host, guest]) {
      expectNotFound({
        reply: await call({ method: "GET", path: `/api/v1/rooms/${closedRoom.roomId}`, actor }),
        label: "closed room read",
        operationId: "getRoom",
      });
    }
  });

  const favorites = async (actor: Actor, indexes: ReadonlyArray<number>) => {
    for (const id of trackIds) {
      const reply = await call({
        method: indexes.includes(trackIds.indexOf(id)) ? "PUT" : "DELETE",
        path: `/api/v1/tracks/${id}/favorite`,
        actor,
      });
      assert(reply.status === 204, `favorite answered ${reply.status}`);
    }
  };

  const invite = async (from: Actor, recipientUsername: string) => {
    const reply = await call({
      method: "POST",
      path: "/api/v1/taste-blends",
      actor: from,
      body: { recipientUsername },
    });
    expectStatus({ reply, status: 201, label: "invite blend" });
    expectSchema({ operationId: "inviteTasteBlend", reply });
    return String(asRecord(reply.json)["blendId"]);
  };

  const accept = (actor: Actor, blendId: string) =>
    call({ method: "PUT", path: `/api/v1/taste-blends/${blendId}/acceptance`, actor });

  const result = (actor: Actor, blendId: string) =>
    call({ method: "GET", path: `/api/v1/taste-blends/${blendId}/result`, actor });

  await input.check(
    "social: taste consents are separate from rooms and from each other",
    async () => {
      const guest = required(actors.guest);
      const third = required(actors.third);
      await openRoom();
      const before = await call({ method: "GET", path: "/api/v1/taste-blends", actor: guest });
      expectSchema({ operationId: "listMyTasteBlends", reply: before });
      const blendId = await invite(guest, "p5-third");
      for (const actor of [guest, third, required(actors.host)]) {
        expectNotFound({
          reply: await result(actor, blendId),
          label: "result before second consent",
          operationId: "getTasteBlendResult",
        });
      }
      expectNotFound({
        reply: await accept(required(actors.host), blendId),
        label: "host accepts",
        operationId: "acceptTasteBlend",
      });
      expectNotFound({
        reply: await accept(guest, blendId),
        label: "inviter accepts",
        operationId: "acceptTasteBlend",
      });
      expectStatus({
        reply: await accept(third, blendId),
        status: 204,
        label: "recipient accepts",
      });
      expectStatus({
        reply: await result(third, blendId),
        status: 200,
        label: "result after consents",
      });
      expectNotFound({
        reply: await result(required(actors.host), blendId),
        label: "host reads result",
        operationId: "getTasteBlendResult",
      });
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
      expectStatus({ reply: await accept(third, forward), status: 204, label: "accept forward" });
      const backward = await invite(third, "p5-guest");
      expectStatus({ reply: await accept(guest, backward), status: 204, label: "accept backward" });
      for (const [actor, blendId] of [
        [guest, forward],
        [third, backward],
      ] as const) {
        const reply = await result(actor, blendId);
        expectStatus({ reply, status: 200, label: "result" });
        expectSchema({ operationId: "getTasteBlendResult", reply });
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
    expectStatus({ reply: await accept(third, blendId), status: 204, label: "accept" });
    const freshGuest = await login("p5-guest", MEMBER_PASSWORD);
    const listed = await call({ method: "GET", path: "/api/v1/taste-blends", actor: freshGuest });
    expectSchema({ operationId: "listMyTasteBlends", reply: listed });
    assert(
      asArray(asRecord(listed.json)["items"]).some(
        (item) => asRecord(item)["kind"] === "active" && asRecord(item)["blendId"] === blendId,
      ),
      "fresh session cannot recover the blend",
    );
    expectStatus({
      reply: await call({
        method: "DELETE",
        path: `/api/v1/taste-blends/${blendId}`,
        actor: freshGuest,
      }),
      status: 204,
      label: "revoke",
    });
    expectNotFound({
      reply: await result(third, blendId),
      label: "result after revocation",
      operationId: "getTasteBlendResult",
    });
    expectNotFound({
      reply: await call({
        method: "DELETE",
        path: `/api/v1/taste-blends/${blendId}`,
        actor: third,
      }),
      label: "repeat revocation",
      operationId: "revokeTasteBlend",
    });
  });
};
