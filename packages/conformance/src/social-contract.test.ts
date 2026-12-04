import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, expectTypeOf, test } from "vitest";
import { parse } from "yaml";
import type { components, operations } from "./p5-openapi/generated.ts";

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

const draftUrl = new URL("../../../docs/spec/contract/p5-openapi.draft.yaml", import.meta.url);
const readYaml = (url: URL): unknown => parse(readFileSync(url, "utf8"));
const isYamlObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const yamlEntries = (value: unknown) => {
  if (!isYamlObject(value)) throw new Error("Expected an OpenAPI object");
  return Object.entries(value);
};
const draft = Object.fromEntries(yamlEntries(readYaml(draftUrl)));
const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema(draft, "draft");
const validateQueueBody = ajv.compile({
  $ref: "draft#/paths/~1api~1v1~1rooms~1{roomId}/patch/requestBody/content/application~1json/schema",
});

const responseLocations = {
  listMyRooms: "/rooms/get",
  createRoom: "/rooms/post",
  getRoom: "/rooms~1{roomId}/get",
  getRoomInvitation: "/room-invitations~1{invitationId}/get",
  mutateRoomQueue: "/rooms~1{roomId}/patch",
  listMyTasteBlends: "/taste-blends/get",
  inviteTasteBlend: "/taste-blends/post",
  getTasteBlendInvitation: "/taste-blends~1{blendId}/get",
  getTasteBlendResult: "/taste-blends~1{blendId}~1result/get",
} satisfies Partial<Record<keyof operations, string>>;

const validateResponse = (
  operationId: keyof typeof responseLocations,
  status: number,
  body: unknown,
  contentType = "application/json",
) => {
  const location = responseLocations[operationId].replace(/^\//, "~1");
  const content = contentType.replace("/", "~1");
  const validate = ajv.compile({
    $ref: `draft#/paths/~1api~1v1${location}/responses/${status}/content/${content}/schema`,
  });
  return { kind: validate(body) ? "valid" : "invalid" };
};

test("P5 paths are absent from the served contract and reused components match it", () => {
  const stable = Object.fromEntries(yamlEntries(readYaml(new URL("openapi.yaml", draftUrl))));
  const stablePaths = Object.fromEntries(yamlEntries(stable["paths"]));
  for (const [path] of yamlEntries(draft["paths"])) {
    expect(stablePaths[path], path).toBeUndefined();
  }
  const stableComponents = Object.fromEntries(yamlEntries(stable["components"]));
  for (const [kind, components] of yamlEntries(draft["components"])) {
    const stableGroup = Object.fromEntries(yamlEntries(stableComponents[kind] ?? {}));
    for (const [name, component] of yamlEntries(components)) {
      if (Object.hasOwn(stableGroup, name)) {
        expect(component, `${kind}/${name}`).toEqual(stableGroup[name]);
      }
    }
  }
  expect(draft["security"]).toEqual(stable["security"]);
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
  ]) {
    expect(validateQueueBody(request)).toBe(false);
  }
});

test("room snapshot permits repeat tracks, limits queue size, and contains no player state", () => {
  const queue = Array.from({ length: 200 }, (_, index) => ({
    entryId: id(10 + index),
    trackId: id(4),
  }));
  expect(validateResponse("getRoom", 200, { ...room, queue }).kind).toBe("valid");
  const guest = { id: id(6), displayName: "Guest" };
  expect(validateResponse("getRoom", 200, { ...room, guest }).kind).toBe("valid");
  expect(validateResponse("getRoom", 200, { ...room, queue: [...queue, ...room.queue] }).kind).toBe(
    "invalid",
  );
  expect(validateResponse("getRoom", 200, { ...room, playback: "playing" }).kind).toBe("invalid");
});

test.each<["getRoomInvitation" | "getTasteBlendInvitation"]>([
  ["getRoomInvitation"],
  ["getTasteBlendInvitation"],
])("%s discloses only the inviter and acceptance deadline", (operationId) => {
  const invitation = { inviter: room.host, expiresAt: "2026-12-04T11:00:00Z" };
  expect(validateResponse(operationId, 200, invitation).kind).toBe("valid");
  expect(validateResponse(operationId, 200, { ...invitation, recipientId: id(5) }).kind).toBe(
    "invalid",
  );
  expect(validateResponse(operationId, 200, { ...invitation, roomId: room.roomId }).kind).toBe(
    "invalid",
  );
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
  expect(validateResponse("listMyRooms", 200, page).kind).toBe("valid");
  for (const record of [
    { ...pending, roomId: id(1) },
    { ...hosted, queue: room.queue },
  ]) {
    expect(validateResponse("listMyRooms", 200, { ...page, items: [record] }).kind).toBe("invalid");
  }
});

test("taste recovery separates own sent, received and active records without exposing result data", () => {
  const expiresAt = "2026-12-04T11:00:00Z";
  const sent = { kind: "pending_sent", blendId: id(7), expiresAt };
  const received = { kind: "pending_received", blendId: id(8), expiresAt, inviter: room.host };
  const active = { kind: "active", blendId: id(9), peer: room.host };
  const page = { items: [sent, received, active], total: 3, limit: 50, offset: 0 };
  expect(validateResponse("listMyTasteBlends", 200, page).kind).toBe("valid");
  for (const record of [
    { ...sent, recipientId: id(1) },
    { ...active, trackIds: ready.trackIds },
  ]) {
    expect(validateResponse("listMyTasteBlends", 200, { ...page, items: [record] }).kind).toBe(
      "invalid",
    );
  }
});

test("creation responses do not reveal whether an invitation has a bound recipient", () => {
  const expiresAt = "2026-12-04T11:00:00Z";
  const createdRoom = { roomId: id(1), invitationId: id(7), expiresAt };
  const createdBlend = { blendId: id(8), expiresAt };
  expect(validateResponse("createRoom", 201, createdRoom).kind).toBe("valid");
  expect(validateResponse("inviteTasteBlend", 201, createdBlend).kind).toBe("valid");
  expect(validateResponse("createRoom", 201, { ...createdRoom, recipientId: id(6) }).kind).toBe(
    "invalid",
  );
  expect(validateResponse("inviteTasteBlend", 201, { ...createdBlend, bound: false }).kind).toBe(
    "invalid",
  );
});

test("taste result bounds a deduplicated selection and rejects raw or attributed favorites", () => {
  expect(validateResponse("getTasteBlendResult", 200, ready).kind).toBe("valid");
  expect(validateResponse("getTasteBlendResult", 200, insufficient).kind).toBe("valid");
  for (const result of [
    { ...insufficient, scorePercent: 0 },
    { ...insufficient, trackIds: ready.trackIds },
    { ...ready, scorePercent: 45.5 },
    { ...ready, trackIds: [...ready.trackIds, id(0)] },
    { ...ready, trackIds: [id(0)] },
    { ...ready, trackIds: Array.from({ length: 7 }, (_, index) => id(index)) },
    { ...ready, favoritesByAccount: [ready.trackIds] },
  ]) {
    expect(validateResponse("getTasteBlendResult", 200, result).kind).toBe("invalid");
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
    validateResponse("mutateRoomQueue", 409, { ...problem, code }, "application/problem+json").kind;
  expect(check("room_queue_stale")).toBe("valid");
  expect(check("idempotency_key_reused")).toBe("valid");
  expect(check("not_found")).toBe("invalid");
  expect(
    validateResponse(
      "mutateRoomQueue",
      409,
      { ...problem, code: "room_queue_stale", room },
      "application/problem+json",
    ).kind,
  ).toBe("invalid");
});
