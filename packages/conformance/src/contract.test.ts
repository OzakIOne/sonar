import { describe, expect, test, vi } from "vitest";
import { validateResponse } from "./contract.ts";

const validUuid = "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9c";

const offeredBase = {
  state: "offered",
  offerId: validUuid,
  sourcePlayerId: "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9d",
  sourceName: "Source",
  controlVersion: 1,
  expiresAt: "2026-12-03T20:15:30Z",
};

describe("contract format validation", () => {
  test("accepts valid RFC 3339 timestamps without Ajv unknown-format warnings", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(
        validateResponse(
          { operationId: "createPlaybackOffer", status: 201 },
          {
            ...offeredBase,
            expiresAt: "2026-12-03T20:15:30Z",
          },
        ),
      ).toEqual({ kind: "valid" });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  test("rejects malformed date-time values", () => {
    for (const invalid of [
      "not-a-timestamp",
      "2026-12-03",
      "2026-02-30T10:00:00Z",
      "2026-12-03T25:00:00Z",
    ]) {
      const result = validateResponse(
        { operationId: "createPlaybackOffer", status: 201 },
        {
          ...offeredBase,
          expiresAt: invalid,
        },
      );
      expect(result.kind).toBe("invalid");
    }
  });

  test("rejects malformed uuid values", () => {
    const result = validateResponse(
      { operationId: "createPlaybackOffer", status: 201 },
      {
        ...offeredBase,
        offerId: "not-a-uuid",
      },
    );
    expect(result.kind).toBe("invalid");
  });

  test("validates uri-reference on problem+json responses", () => {
    expect(
      validateResponse(
        {
          operationId: "createPlaybackOffer",
          status: 401,
          contentType: "application/problem+json",
        },
        {
          type: "https://sonar.local/problems/unauthenticated",
          title: "Unauthenticated",
          status: 401,
          detail: "Authentication required",
          instance: "",
          code: "unauthenticated",
        },
      ),
    ).toEqual({ kind: "valid" });

    expect(
      validateResponse(
        {
          operationId: "createPlaybackOffer",
          status: 401,
          contentType: "application/problem+json",
        },
        {
          type: "not a valid uri reference",
          title: "Unauthenticated",
          status: 401,
          detail: "Authentication required",
          instance: "/api/v1/playback/offers",
          code: "unauthenticated",
        },
      ).kind,
    ).toBe("invalid");
  });
});
