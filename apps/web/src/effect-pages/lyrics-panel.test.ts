import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { LyricsPanel, activeLyricIndex } from "./lyrics-panel.ts";

test("activeLyricIndex picks the latest timestamp at or before positionSeconds", () => {
  const lines = [
    { timeMs: 5000, text: "A" },
    { timeMs: 12000, text: "B" },
    { timeMs: 25000, text: "C" },
  ];
  expect(activeLyricIndex(lines, 2)).toBe(-1);
  expect(activeLyricIndex(lines, 5)).toBe(0);
  expect(activeLyricIndex(lines, 18.5)).toBe(1);
  expect(activeLyricIndex(lines, 40)).toBe(2);
});

test("lyrics panel highlights the active synced line and shows attribution", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LyricsPanel, {
          trackId: "00000000-0000-7000-8000-000000000201",
          title: "Nuit Blanche",
          positionSeconds: 14,
        });
        s.loaded("lyrics", {
          trackId: "00000000-0000-7000-8000-000000000201",
          source: "lrclib",
          synced: true,
          lines: [
            { timeMs: 5000, text: "Première ligne" },
            { timeMs: 12000, text: "Refrain" },
            { timeMs: 30000, text: "Fin" },
          ],
          plain: "Première ligne\nRefrain\nFin",
          attribution: "LRCLIB (lrclib.net)",
        });
        s.expect(Locator.text("Première ligne")).toExist();
        s.expect(Locator.text("Refrain")).toExist();
        s.expect(Locator.attr("aria-current", "true")).toHaveCount(1);
        s.expect(Locator.text("Source : LRCLIB (lrclib.net)")).toExist();
      }),
    ),
  );
});
