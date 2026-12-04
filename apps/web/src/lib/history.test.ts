import { expect, test } from "vitest";
import { groupHistoryByDay } from "./history.ts";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0, 0).toISOString();

const entry = (playId: string, trackId: string, playedAt: string) => ({
  playId,
  playedAt,
  track: { id: trackId },
});

const now = new Date(2026, 11, 4, 20, 0, 0);

test("groups plays by local day with today and yesterday labels", () => {
  const days = groupHistoryByDay({
    now,
    entries: [
      entry("p1", "a", at(4, 18)),
      entry("p2", "b", at(4, 9)),
      entry("p3", "c", at(3, 23)),
      entry("p4", "d", at(1, 12)),
    ],
  });
  expect(days.map((day) => day.key)).toEqual(["2026-12-04", "2026-12-03", "2026-12-01"]);
  expect(days.map((day) => day.label.kind)).toEqual(["today", "yesterday", "date"]);
  expect(days.map((day) => day.tracks.map((track) => track.id))).toEqual([
    ["a", "b"],
    ["c"],
    ["d"],
  ]);
});

test("keeps one row per track and day, at its latest play", () => {
  const days = groupHistoryByDay({
    now,
    entries: [
      entry("p1", "a", at(4, 18)),
      entry("p2", "b", at(4, 17)),
      entry("p3", "a", at(4, 9)),
      entry("p4", "a", at(3, 9)),
    ],
  });
  expect(days.map((day) => day.tracks.map((track) => track.id))).toEqual([["a", "b"], ["a"]]);
});

test("skips plays with an unreadable timestamp", () => {
  expect(groupHistoryByDay({ now, entries: [entry("p1", "a", "not a date")] })).toEqual([]);
});

test("yesterday crosses month boundaries", () => {
  const days = groupHistoryByDay({
    now: new Date(2026, 11, 1, 8, 0, 0),
    entries: [entry("p1", "a", new Date(2026, 10, 30, 22, 0, 0).toISOString())],
  });
  expect(days[0]?.label.kind).toBe("yesterday");
});
