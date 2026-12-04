import { expect, test } from "vitest";
import { buildRecap, recapRange, recapYearOf } from "./recap.ts";

const genre = (name: string, hidden = false) => ({ tag: { facet: "genre", name, hidden } });

const tracks = new Map([
  [
    "t1",
    {
      id: "t1",
      title: "Matin (Live)",
      artists: [{ name: "Fauve" }],
      tags: [genre("Électro"), { tag: { facet: "mood", name: "Calme", hidden: false } }],
    },
  ],
  [
    "t2",
    {
      id: "t2",
      title: "Train",
      artists: [{ name: "Odezenne" }, { name: "Fauve" }],
      tags: [genre("Rap FR"), genre("Électro"), genre("Caché", true)],
    },
  ],
  ["t3", { id: "t3", title: "Avant", artists: [{ name: "Odezenne" }], tags: [] }],
]);

const play = (trackId: string, month: number, minutes: number) => ({
  trackId,
  playedAt: new Date(2026, month, 10, 12).toISOString(),
  durationPlayedMs: minutes * 60_000,
});

test("buildRecap ranks tracks, artists, genre and month from the plays", () => {
  const recap = buildRecap({
    year: 2026,
    tracks,
    plays: [
      play("t1", 2, 3),
      play("t1", 2, 3),
      play("t2", 2, 4),
      play("t2", 5, 4),
      play("t3", 5, 1),
      play("gone", 7, 2),
    ],
  });

  expect(recap).toStrictEqual({
    year: 2026,
    minutes: 17,
    plays: 6,
    distinctTracks: 4,
    topTracks: [
      { trackId: "t2", title: "Train", artists: "Odezenne, Fauve", plays: 2 },
      { trackId: "t1", title: "Matin (Live)", artists: "Fauve", plays: 2 },
      { trackId: "t3", title: "Avant", artists: "Odezenne", plays: 1 },
    ],
    topArtists: [
      { name: "Fauve", plays: 4 },
      { name: "Odezenne", plays: 3 },
    ],
    topGenre: "Électro",
    peakMonth: 2,
  });
});

test("buildRecap breaks ties by name and the earliest month", () => {
  const recap = buildRecap({
    year: 2026,
    tracks,
    plays: [play("t3", 4, 2), play("t1", 1, 2)],
  });

  expect(recap.topTracks.map((entry) => entry.title)).toStrictEqual(["Avant", "Matin (Live)"]);
  expect(recap.topArtists.map((entry) => entry.name)).toStrictEqual(["Fauve", "Odezenne"]);
  expect(recap.peakMonth).toBe(1);
});

test("buildRecap returns an empty recap for a year without plays", () => {
  expect(buildRecap({ year: 2025, tracks, plays: [] })).toStrictEqual({
    year: 2025,
    minutes: 0,
    plays: 0,
    distinctTracks: 0,
    topTracks: [],
    topArtists: [],
    topGenre: null,
    peakMonth: null,
  });
});

test("recapYearOf falls back to the current year for missing or out-of-range values", () => {
  const now = new Date(2026, 11, 4);
  expect(recapYearOf({ requested: "2024", now })).toBe(2024);
  expect(recapYearOf({ requested: undefined, now })).toBe(2026);
  expect(recapYearOf({ requested: "2027", now })).toBe(2026);
  expect(recapYearOf({ requested: "1999", now })).toBe(2026);
  expect(recapYearOf({ requested: "2025.5", now })).toBe(2026);
  expect(recapYearOf({ requested: " 2024 ", now })).toBe(2026);
  expect(recapYearOf({ requested: "0x7E8", now })).toBe(2026);
});

test("recapRange covers the local year with an inclusive end", () => {
  const range = recapRange(2026);
  expect(new Date(range.from).getTime()).toBe(new Date(2026, 0, 1).getTime());
  expect(new Date(range.to).getTime()).toBe(new Date(2027, 0, 1).getTime() - 1);
});
