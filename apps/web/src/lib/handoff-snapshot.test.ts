import { expect, test } from "vitest";
import { fitSnapshot } from "./handoff-snapshot.ts";

const snapshotAt = (input: { readonly length: number; readonly currentIndex: number }) => ({
  trackIds: Array.from({ length: input.length }, (_, index) => `track-${index}`),
  currentIndex: input.currentIndex,
  positionMs: 1250,
  wasPlaying: true,
});

test("a queue the server accepts is sent whole", () => {
  const snapshot = snapshotAt({ length: 200, currentIndex: 199 });
  expect(fitSnapshot(snapshot)).toBe(snapshot);
});

test.each([0, 10, 250, 499])("a long queue keeps the playing track %i in 200 tracks", (index) => {
  const fitted = fitSnapshot(snapshotAt({ length: 500, currentIndex: index }));
  expect(fitted.trackIds).toHaveLength(200);
  expect(fitted.trackIds[fitted.currentIndex]).toBe(`track-${index}`);
});
