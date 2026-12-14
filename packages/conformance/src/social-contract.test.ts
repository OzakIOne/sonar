import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, expectTypeOf, test } from "vitest";
import type { components, operations } from "../../api-client/src/generated.ts";
import { loadContract, validateResponse } from "./contract.ts";

type Schemas = components["schemas"];

const id = (suffix: number): string =>
  `018bcfe5-8f4a-7c3e-9b2a-${suffix.toString(16).padStart(12, "0")}`;

const room = {
  roomId: id(1),
  host: { id: id(2), displayName: "Host" },
  guest: null,
  queueVersion: 1,
  queue: [{ entryId: id(3), trackId: id(4) }],
} satisfies Schemas["Room"];

const ready = {
  state: "ready",
  basis: "favorites",
  scorePercent: 45,
  trackIds: Array.from({ length: 5 }, (_, index) => id(index)),
} satisfies Schemas["TasteBlendReady"];

const insufficient = {
  state: "insufficient_signal",
  basis: "favorites",
} satisfies Schemas["TasteBlendInsufficientSignal"];

const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema(loadContract(), "contract");
const validateQueueBody = ajv.compile({
  $ref: "contract#/paths/~1api~1v1~1rooms~1{roomId}/patch/requestBody/content/application~1json/schema",
});

test("queue request selects one edit by entry ID and requires a version", () => {
  expectTypeOf<operations["mutateRoomQueue"]["parameters"]["header"]>().toEqualTypeOf<{
    "X-Sonar-CSRF": string;
    "Idempotency-Key": string;
  }>();
  const edits: ReadonlyArray<Schemas["RoomQueueMutation"]["edit"]> = [
    { kind: "append", trackId: id(4) },
    { kind: "move", entryId: id(3), beforeEntryId: null },
    { kind: "move", entryId: id(3), beforeEntryId: id(5) },
    { kind: "remove", entryId: id(3) },
    { kind: "claim", entryId: id(3) },
  ];
  for (const edit of edits) expect(validateQueueBody({ expectedVersion: 1, edit })).toBe(true);
  for (const request of [
    { edit: edits[0] },
    { expectedVersion: 0, edit: edits[0] },
    { expectedVersion: 9007199254740992, edit: edits[0] },
    { expectedVersion: 1, edit: { kind: "move", entryId: id(3) } },
    { expectedVersion: 1, edit: { kind: "remove", index: 0 } },
    { expectedVersion: 1, edit: { kind: "remove", entryId: id(3), trackId: id(4) } },
    { expectedVersion: 1, edit: { kind: "play", entryId: id(3) } },
    { expectedVersion: 1, edit: { kind: "claim" } },
    { expectedVersion: 1, edit: { kind: "claim", entryId: id(3), beforeEntryId: null } },
  ]) {
    expect(validateQueueBody(request)).toBe(false);
  }
});

test("room snapshot permits repeat tracks, limits queue size, and contains no player state", () => {
  const queue = Array.from({ length: 200 }, (_, index) => ({
    entryId: id(10 + index),
    trackId: id(4),
  }));
  expect(
    validateResponse({ operationId: "getRoom", status: 200, body: { ...room, queue } }).kind,
  ).toBe("valid");
  const guest = { id: id(6), displayName: "Guest" };
  expect(
    validateResponse({ operationId: "getRoom", status: 200, body: { ...room, guest } }).kind,
  ).toBe("valid");
  expect(
    validateResponse({
      operationId: "getRoom",
      status: 200,
      body: { ...room, queue: [...queue, ...room.queue] },
    }).kind,
  ).toBe("invalid");
  expect(
    validateResponse({
      operationId: "getRoom",
      status: 200,
      body: { ...room, playback: "playing" },
    }).kind,
  ).toBe("invalid");
});

test.each<["getRoomInvitation" | "getTasteBlendInvitation"]>([
  ["getRoomInvitation"],
  ["getTasteBlendInvitation"],
])("%s discloses only the inviter and acceptance deadline", (operationId) => {
  const invitation = { inviter: room.host, expiresAt: "2026-12-04T11:00:00Z" };
  expect(validateResponse({ operationId, status: 200, body: invitation }).kind).toBe("valid");
  expect(
    validateResponse({ operationId, status: 200, body: { ...invitation, recipientId: id(5) } })
      .kind,
  ).toBe("invalid");
  expect(
    validateResponse({ operationId, status: 200, body: { ...invitation, roomId: room.roomId } })
      .kind,
  ).toBe("invalid");
});

test("room recovery returns only relevant IDs and never includes a pending recipient's room ID", () => {
  const hosted = { kind: "hosted", roomId: id(1), invitationId: null };
  const guest = { kind: "guest", roomId: id(2), invitationId: id(3) };
  const pending = {
    kind: "pending_invitation",
    invitationId: id(4),
    inviter: room.host,
    expiresAt: "2026-12-04T11:00:00Z",
  };
  const page = { items: [hosted, guest, pending], total: 3, limit: 50, offset: 0 };
  expect(validateResponse({ operationId: "listMyRooms", status: 200, body: page }).kind).toBe(
    "valid",
  );
  for (const record of [
    { ...pending, roomId: id(1) },
    { ...hosted, queue: room.queue },
  ]) {
    expect(
      validateResponse({
        operationId: "listMyRooms",
        status: 200,
        body: { ...page, items: [record] },
      }).kind,
    ).toBe("invalid");
  }
});

test("taste recovery separates own sent, received and active records without exposing result data", () => {
  const expiresAt = "2026-12-04T11:00:00Z";
  const sent = { kind: "pending_sent", blendId: id(7), expiresAt };
  const received = { kind: "pending_received", blendId: id(8), expiresAt, inviter: room.host };
  const active = { kind: "active", blendId: id(9), peer: room.host };
  const page = { items: [sent, received, active], total: 3, limit: 50, offset: 0 };
  expect(validateResponse({ operationId: "listMyTasteBlends", status: 200, body: page }).kind).toBe(
    "valid",
  );
  for (const record of [
    { ...sent, recipientId: id(1) },
    { ...active, trackIds: ready.trackIds },
  ]) {
    expect(
      validateResponse({
        operationId: "listMyTasteBlends",
        status: 200,
        body: { ...page, items: [record] },
      }).kind,
    ).toBe("invalid");
  }
});

test("creation responses do not reveal whether an invitation has a bound recipient", () => {
  const expiresAt = "2026-12-04T11:00:00Z";
  const createdRoom = { roomId: id(1), invitationId: id(7), expiresAt };
  const createdBlend = { blendId: id(8), expiresAt };
  expect(validateResponse({ operationId: "createRoom", status: 201, body: createdRoom }).kind).toBe(
    "valid",
  );
  expect(
    validateResponse({ operationId: "inviteTasteBlend", status: 201, body: createdBlend }).kind,
  ).toBe("valid");
  expect(
    validateResponse({
      operationId: "createRoom",
      status: 201,
      body: { ...createdRoom, recipientId: id(6) },
    }).kind,
  ).toBe("invalid");
  expect(
    validateResponse({
      operationId: "inviteTasteBlend",
      status: 201,
      body: { ...createdBlend, bound: false },
    }).kind,
  ).toBe("invalid");
});

test("taste result bounds a deduplicated selection and rejects raw or attributed favorites", () => {
  expect(
    validateResponse({ operationId: "getTasteBlendResult", status: 200, body: ready }).kind,
  ).toBe("valid");
  expect(
    validateResponse({ operationId: "getTasteBlendResult", status: 200, body: insufficient }).kind,
  ).toBe("valid");
  for (const result of [
    { ...insufficient, scorePercent: 0 },
    { ...insufficient, trackIds: ready.trackIds },
    { ...ready, scorePercent: 45.5 },
    { ...ready, trackIds: [...ready.trackIds, id(0)] },
    { ...ready, trackIds: [id(0)] },
    { ...ready, trackIds: Array.from({ length: 7 }, (_, index) => id(index)) },
    { ...ready, favoritesByAccount: [ready.trackIds] },
  ]) {
    expect(
      validateResponse({ operationId: "getTasteBlendResult", status: 200, body: result }).kind,
    ).toBe("invalid");
  }
});

test("room queue conflict distinguishes stale writes from key reuse without a private snapshot", () => {
  const problem = {
    type: "about:blank",
    title: "Conflict",
    status: 409,
    detail: "Queue edit not applied.",
    instance: "/api/v1/rooms",
  };
  const check = (code: string) =>
    validateResponse({
      operationId: "mutateRoomQueue",
      status: 409,
      body: { ...problem, code },
      contentType: "application/problem+json",
    }).kind;
  expect(check("room_queue_stale")).toBe("valid");
  expect(check("idempotency_key_reused")).toBe("valid");
  expect(check("not_found")).toBe("invalid");
  expect(
    validateResponse({
      operationId: "mutateRoomQueue",
      status: 409,
      body: { ...problem, code: "room_queue_stale", room },
      contentType: "application/problem+json",
    }).kind,
  ).toBe("invalid");
});
