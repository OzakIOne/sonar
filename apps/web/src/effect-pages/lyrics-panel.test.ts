// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { LyricsPanel, activeLyricIndex } from "./lyrics-panel.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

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
  vi.spyOn(api.library, "lyrics").mockResolvedValue({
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

  let closed = false;

  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(
        LyricsPanel({
          trackId: "00000000-0000-7000-8000-000000000201",
          title: "Nuit Blanche",
          positionSeconds: 14,
          onClose: () => {
            closed = true;
          },
        }),
        { layers: [QueryClient.layer] },
      );

      yield* scene.expect(text("Première ligne")).toBeVisible;
      yield* scene.expect(text("Refrain")).toBeVisible;
      yield* scene.expect(text("Source : LRCLIB (lrclib.net)")).toBeVisible;
      expect(scene.root.querySelectorAll('[aria-current="true"]').length).toBe(1);

      yield* scene.click(role("button", { name: "Fermer" }));
      expect(closed).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
