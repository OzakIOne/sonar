// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Outlet, Route, Router } from "sigil/router";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { HistoryPage } from "./history.ts";
import type { Track } from "./schemas.ts";

const testRouterLayer = Router.layer({
  root: rootRoute,
  pages: [Route.page(rootRoute, () => Outlet())],
});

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

afterEach(() => {
  vi.restoreAllMocks();
});

test("history renders plays grouped under today and yesterday", async () => {
  vi.restoreAllMocks();
  const now = new Date(2026, 11, 4, 20, 0, 0);
  vi.spyOn(api.scrobbles, "list").mockResolvedValue({
    items: [
      {
        id: "p1",
        userId: "u1",
        trackId: "t1",
        playedAt: new Date(2026, 11, 4, 18).toISOString(),
        durationPlayedMs: 183000,
        source: "api",
        scrobbled: true,
      },
      {
        id: "p2",
        userId: "u1",
        trackId: "t2",
        playedAt: new Date(2026, 11, 3, 9).toISOString(),
        durationPlayedMs: 183000,
        source: "api",
        scrobbled: true,
      },
    ],
    total: 2,
    limit: 50,
    offset: 0,
  });
  vi.spyOn(api.library, "track").mockImplementation(async (id: string) =>
    id === "t2" ? { ...track, id: "t2", title: "Hier soir" } : track,
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(now.getTime());
      const scene = yield* Scene.make(HistoryPage(), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      yield* scene.expect(role("heading", { name: "Aujourd'hui" })).toBeVisible;
      yield* scene.expect(role("heading", { name: "Hier" })).toBeVisible;
      yield* scene.expect(role("button", { name: "Charger plus" })).toBeAbsent;

      yield* scene.click(role("checkbox", { name: "Sélectionner Nuit Blanche" }));
      yield* scene.click(role("checkbox", { name: "Sélectionner Hier soir" }));
      yield* scene.expect(role("region", { name: "2 pistes sélectionnées" })).toBeVisible;
      expect(scene.root.querySelectorAll(".bulk-bar")).toHaveLength(1);
      yield* scene.click(role("button", { name: "Désélectionner" }));
      yield* scene.expect(role("region", { name: "2 pistes sélectionnées" })).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("history shows an empty state and loads more pages on demand", async () => {
  vi.spyOn(api.scrobbles, "list").mockResolvedValue({
    items: [],
    total: 0,
    limit: 50,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const empty = yield* Scene.make(HistoryPage(), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });
      yield* empty.expect(text("Aucune écoute pour l'instant")).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );

  vi.restoreAllMocks();
  const now = new Date(2026, 11, 4, 20, 0, 0);
  const listSpy = vi
    .spyOn(api.scrobbles, "list")
    .mockResolvedValueOnce({
      items: [
        {
          id: "p1",
          userId: "u1",
          trackId: "t1",
          playedAt: now.toISOString(),
          durationPlayedMs: 183000,
          source: "api",
          scrobbled: true,
        },
      ],
      total: 120,
      limit: 50,
      offset: 0,
    })
    .mockResolvedValueOnce({
      items: [
        {
          id: "p2",
          userId: "u1",
          trackId: "t2",
          playedAt: now.toISOString(),
          durationPlayedMs: 183000,
          source: "api",
          scrobbled: true,
        },
      ],
      total: 120,
      limit: 50,
      offset: 1,
    });
  vi.spyOn(api.library, "track").mockImplementation(async (id: string) =>
    id === "t2" ? { ...track, id: "t2", title: "Deuxième" } : track,
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(now.getTime());
      const scene = yield* Scene.make(HistoryPage(), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      yield* scene.expect(text("Nuit Blanche")).toBeVisible;
      yield* scene.click(role("button", { name: "Charger plus" }));
      yield* scene.expect(text("Deuxième")).toBeVisible;
      expect(listSpy).toHaveBeenCalledTimes(2);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
