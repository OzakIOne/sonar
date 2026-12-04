import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { HistoryPage } from "./history.ts";
import { Track } from "./schemas.ts";

const track: typeof Track.Type = {
  id: "t1",
  title: "Nuit Blanche",
  albumId: "a1",
  albumTitle: "NB",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  trackNo: 1,
  discNo: null,
  durationMs: 183000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/x",
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  version: null,
  tags: [],
};

const now = new Date(2026, 11, 4, 20, 0, 0);

const page = (options: {
  readonly entries: ReadonlyArray<{ playId: string; playedAt: string; track: typeof Track.Type }>;
  readonly total: number;
}) => ({
  entries: options.entries,
  total: options.total,
  fetched: options.entries.length,
  nextOffset: options.entries.length,
  fetchedAt: now.getTime(),
});

test("history renders plays grouped under today and yesterday", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(HistoryPage, {});
        s.loaded("plays", [
          page({
            total: 2,
            entries: [
              {
                playId: "p1",
                playedAt: new Date(2026, 11, 4, 18).toISOString(),
                track,
              },
              {
                playId: "p2",
                playedAt: new Date(2026, 11, 3, 9).toISOString(),
                track: { ...track, id: "t2", title: "Hier soir" },
              },
            ],
          }),
        ])
          .expect(HtmlLocator.role("heading", { name: "Aujourd'hui" }))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Hier" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Charger plus" }))
          .toBeAbsent();
      }),
    ),
  );
});

test("history shows an empty state and loads more pages on demand", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const empty = yield* HtmlScene.make(HistoryPage, {});
        empty
          .loaded("plays", [page({ total: 0, entries: [] })])
          .expect(Locator.text("Aucune écoute pour l'instant"))
          .toExist();

        const s = yield* Story.make(HistoryPage, {});
        s.loaded("plays", [
          page({
            total: 120,
            entries: [{ playId: "p1", playedAt: now.toISOString(), track }],
          }),
        ]);
        s.send({ _tag: "ClickedLoadMore" });
        expect(s.loadingMore).toStrictEqual(["plays"]);
        s.loadedMore(
          "plays",
          page({ total: 120, entries: [{ playId: "p2", playedAt: now.toISOString(), track }] }),
        );
        expect(s.loadingMore).toStrictEqual([]);
      }),
    ),
  );
});
