import { describe, expect, test } from "vitest";
import type { components } from "../../api-client/src/generated.ts";
import { validateResponse } from "./contract.ts";

type Schemas = components["schemas"];

const offerId = "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9c";
const sourcePlayerId = "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9d";
const destinationPlayerId = "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9e";
const requestId = "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9f";
const trackId = "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8ba0";
const expiresAt = "2026-12-03T20:15:30Z";

const offered = {
  state: "offered",
  offerId,
  sourcePlayerId,
  sourceName: "Source",
  controlVersion: 1,
  expiresAt,
} satisfies Schemas["PlaybackOffered"];

const pending = {
  state: "pending",
  offerId,
  sourcePlayerId,
  destinationPlayerId,
  destinationName: "Destination",
  requestId,
  controlVersion: 1,
  expiresAt,
} satisfies Schemas["PlaybackPending"];

const granted = {
  state: "granted",
  offerId,
  sourcePlayerId,
  destinationPlayerId,
  destinationName: "Destination",
  requestId,
  controlVersion: 2,
  snapshot: { trackIds: [trackId, trackId], currentIndex: 1, positionMs: 1250, wasPlaying: true },
} satisfies Schemas["PlaybackGranted"];

const expired = {
  state: "expired",
  offerId,
  controlVersion: 1,
  expiresAt,
} satisfies Schemas["PlaybackExpired"];

const candidates: ReadonlyArray<Schemas["PlaybackHandoff"]> = [offered, pending, granted, expired];

describe("P4 handoff response contract", () => {
  test.each(candidates)("accepts $state as a handoff read result", (expected) => {
    expect(
      validateResponse({ operationId: "getPlaybackHandoff", status: 200 }, expected).kind,
    ).toBe("valid");
  });

  test("discovery does not list pending offers or emit a proof", () => {
    const page = { items: [offered], total: 1, limit: 50, offset: 0 };
    expect(validateResponse({ operationId: "listPlaybackOffers", status: 200 }, page).kind).toBe(
      "valid",
    );
    expect(
      validateResponse(
        { operationId: "listPlaybackOffers", status: 200 },
        { ...page, items: [pending] },
      ).kind,
    ).toBe("invalid");
    expect(
      validateResponse(
        { operationId: "getPlaybackHandoff", status: 200 },
        { ...pending, proof: "secret" },
      ).kind,
    ).toBe("invalid");
  });

  test("a transfer never answers an expired handoff, and the player list carries no proof", () => {
    const transfer = { operationId: "startPlaybackTransfer", status: 200 };
    expect(validateResponse(transfer, offered).kind).toBe("valid");
    expect(validateResponse(transfer, pending).kind).toBe("valid");
    expect(validateResponse(transfer, granted).kind).toBe("valid");
    expect(validateResponse(transfer, expired).kind).toBe("invalid");

    const players = { operationId: "listPlaybackPlayers", status: 200 };
    const online = { playerId: sourcePlayerId, name: "Source", trackTitle: null, playing: false };
    expect(validateResponse(players, { items: [online] }).kind).toBe("valid");
    expect(validateResponse(players, { items: [{ ...online, proof: "secret" }] }).kind).toBe(
      "invalid",
    );
  });

  test("only a granted response includes playable data and confirmation accepts only a grant", () => {
    expect(
      validateResponse({ operationId: "confirmPlaybackHandoff", status: 200 }, granted).kind,
    ).toBe("valid");
    expect(
      validateResponse({ operationId: "confirmPlaybackHandoff", status: 200 }, pending).kind,
    ).toBe("invalid");
    expect(
      validateResponse(
        { operationId: "getPlaybackHandoff", status: 200 },
        { ...expired, snapshot: granted.snapshot },
      ).kind,
    ).toBe("invalid");
    expect(
      validateResponse({ operationId: "requestPlaybackHandoff", status: 200 }, offered).kind,
    ).toBe("invalid");
  });

  test.each([
    { ...granted.snapshot, trackIds: [] },
    { ...granted.snapshot, trackIds: Array.from({ length: 201 }, () => trackId) },
    { ...granted.snapshot, positionMs: -1 },
    { ...granted.snapshot, positionMs: 0.5 },
    { ...granted.snapshot, currentIndex: 200 },
    { ...granted.snapshot, url: "/stream/track" },
  ])("rejects snapshots outside the wire shape %#", (snapshot) => {
    expect(
      validateResponse(
        { operationId: "confirmPlaybackHandoff", status: 200 },
        { ...granted, snapshot },
      ).kind,
    ).toBe("invalid");
  });
});
