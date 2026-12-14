import { expect, test } from "vitest";
import { validateResponse } from "./contract.ts";

const validateMix = (body: unknown): string =>
  validateResponse({ operationId: "getWeeklyMix", status: 200 }, body).kind;

const weekStart = "2026-11-30T00:00:00Z";
const track = {
  id: "00000000-0000-7000-8000-000000000100",
  title: "Synthetic track",
  artistNames: ["Synthetic artist"],
  coverId: null,
  durationMs: 135000,
};

test("weekly mix contract accepts ready and distinguishable empty results", () => {
  expect(validateMix({ state: "ready", weekStart, items: [track] })).toBe("valid");
  for (const reason of ["insufficient_signal", "no_candidate"]) {
    expect(validateMix({ state: "empty", weekStart, reason })).toBe("valid");
  }
});

test("weekly mix contract rejects oversized or private response fields", () => {
  for (const body of [
    { state: "ready", weekStart, items: [] },
    { state: "ready", weekStart, items: Array.from({ length: 31 }, () => track) },
    { state: "ready", weekStart, items: [{ ...track, path: "/synthetic/private" }] },
    { state: "ready", weekStart, items: [{ ...track, lastPlayedAt: weekStart }] },
    { state: "ready", weekStart, items: [track], userId: track.id },
    { state: "empty", weekStart, reason: "no_candidate", items: [] },
  ]) {
    expect(validateMix(body)).toBe("invalid");
  }
});
