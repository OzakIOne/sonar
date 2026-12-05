import { expect, test } from "vitest";
import {
  appendEdit,
  claimEdit,
  intentionToRetry,
  moveEdit,
  removeEdit,
  roomFailureKind,
} from "./room-queue.ts";

const queue = [
  { entryId: "e1", trackId: "t1" },
  { entryId: "e2", trackId: "t2" },
  { entryId: "e3", trackId: "t1" },
];

test("moving up anchors the entry before its previous occurrence", () => {
  expect(moveEdit({ queue, entryId: "e3", direction: "up" })).toEqual({
    kind: "move",
    entryId: "e3",
    beforeEntryId: "e2",
  });
  expect(moveEdit({ queue, entryId: "e1", direction: "up" })).toBeNull();
});

test("moving down anchors after the next entry or at the end", () => {
  expect(moveEdit({ queue, entryId: "e1", direction: "down" })).toEqual({
    kind: "move",
    entryId: "e1",
    beforeEntryId: "e3",
  });
  expect(moveEdit({ queue, entryId: "e2", direction: "down" })).toEqual({
    kind: "move",
    entryId: "e2",
    beforeEntryId: null,
  });
  expect(moveEdit({ queue, entryId: "e3", direction: "down" })).toBeNull();
  expect(moveEdit({ queue, entryId: "missing", direction: "down" })).toBeNull();
});

test("edits name entries, never indices, so repeated tracks stay distinct", () => {
  expect(removeEdit("e3")).toEqual({ kind: "remove", entryId: "e3" });
  expect(claimEdit("e1")).toEqual({ kind: "claim", entryId: "e1" });
  expect(appendEdit("t1")).toEqual({ kind: "append", trackId: "t1" });
});

test("problem codes map to the conflict the user sees", () => {
  expect(roomFailureKind({ status: 409, code: "room_queue_stale" })).toBe("stale");
  expect(roomFailureKind({ status: 409, code: "idempotency_key_reused" })).toBe("keyReused");
  expect(roomFailureKind({ status: 409, code: "room_queue_full" })).toBe("full");
  expect(roomFailureKind({ status: 409, code: "room_queue_version_exhausted" })).toBe("exhausted");
  expect(roomFailureKind({ status: 422, code: "room_track_unavailable" })).toBe("unavailable");
  expect(roomFailureKind({ status: 422, code: "room_queue_entry_invalid" })).toBe("invalidEntry");
  expect(roomFailureKind({ status: 403, code: "forbidden" })).toBe("forbidden");
  expect(roomFailureKind({ status: 404, code: "not_found" })).toBe("lostAccess");
  expect(roomFailureKind({ status: 401, code: "unauthorized" })).toBe("lostAccess");
  expect(roomFailureKind({ status: 0, code: "unexpected" })).toBe("transient");
  expect(roomFailureKind({ status: 503, code: "unavailable" })).toBe("transient");
  expect(roomFailureKind({ status: 400, code: "invalid_request" })).toBe("failed");
});

test("only a lost response retries the same intention with the same key", () => {
  const intention = { key: "k1", expectedVersion: 4, edit: removeEdit("e2") };
  expect(intentionToRetry({ intention, kind: "transient" })).toBe(intention);
  expect(intentionToRetry({ intention, kind: "stale" })).toBeNull();
  expect(intentionToRetry({ intention, kind: "keyReused" })).toBeNull();
});
