// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Outlet, Route, Router } from "sigil/router";
import { Scene, role, text } from "sigil/test";
import { afterEach, beforeEach, expect, test } from "vitest";
import { rootRoute } from "../app-route.ts";
import { clearQueue, enqueue, playQueue, player, togglePlay } from "../lib/player.ts";
import { toastsLayer } from "../lib/toast.ts";
import type { Track } from "./schemas.ts";
import { CollectionActions, TrackList } from "./track-list.ts";

const testRouterLayer = Router.layer({
  root: rootRoute,
  pages: [Route.page(rootRoute, () => Outlet())],
});

const makeTag = (id: string, name: string, facet: "genre" | "mood" | "contexte" = "genre") => ({
  id,
  facet,
  slug: id,
  name,
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: [],
  aliases: [],
  createdAt: "",
});

const trackOne: typeof Track.Type = {
  id: "tr1",
  title: "Pluie",
  albumId: "al1",
  albumTitle: "Late Night Drive",
  coverId: null,
  artists: [{ id: "ar1", name: "The Midnight" }],
  trackNo: 1,
  discNo: 1,
  durationMs: 183000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/pluie.flac",
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1024,
  explicit: false,
  favorite: false,
  playCount: 4,
  lastPlayedAt: null,
  version: "original",
  tags: [
    { tag: makeTag("tg1", "Chill"), value: null, source: "manual", inherited: false, via: null },
    {
      tag: makeTag("tg2", "Nuit", "contexte"),
      value: null,
      source: "manual",
      inherited: false,
      via: null,
    },
    { tag: makeTag("tg3", "Extra"), value: null, source: "manual", inherited: false, via: null },
  ],
};

const trackLive: typeof Track.Type = {
  ...trackOne,
  id: "tr2",
  title: "Sunset",
  durationMs: 245000,
  version: "live",
  tags: [],
};

const trackThird: typeof Track.Type = {
  ...trackOne,
  id: "tr3",
  title: "Vampires",
  durationMs: 210000,
  tags: [],
};

beforeEach(() => {
  clearQueue();
});

afterEach(() => {
  clearQueue();
});

test("track list renders max 2 tag chips with title, hides original version, formats duration, and shows equalizer", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(
        TrackList({
          tracks: [trackOne, trackLive],
          label: "Morceaux",
          showAlbum: true,
        }),
        { layers: [QueryClient.layer, toastsLayer, testRouterLayer] },
      );

      yield* scene.expect(text("Pluie")).toBeVisible;
      yield* scene.expect(text("3:03")).toBeVisible;
      yield* scene.expect(text("4:05")).toBeVisible;
      yield* scene.expect(text("Chill")).toHaveAttribute("title", "Chill");
      yield* scene.expect(text("Nuit")).toHaveAttribute("title", "Nuit");
      yield* scene.expect(text("Extra")).toBeAbsent;
      yield* scene.expect(text("original")).toBeAbsent;
      yield* scene.expect(text("live")).toBeVisible;
      expect(scene.root.querySelectorAll('a[href="/artists/ar1"]').length).toBe(2);
      expect(scene.root.querySelectorAll('a[href="/albums/al1"]').length).toBe(2);

      yield* scene.run(
        Effect.sync(() => {
          playQueue({ tracks: [trackOne, trackLive], start: 0 });
        }),
      );
      expect(scene.root.querySelector(".eq")?.getAttribute("data-playing")).toBe("true");
      expect(scene.root.querySelectorAll('[aria-current="true"]').length).toBe(1);

      yield* scene.run(
        Effect.sync(() => {
          togglePlay();
        }),
      );
      expect(scene.root.querySelector(".eq")?.getAttribute("data-playing")).toBe("false");
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("track list omits orphan separator, encodes hrefs, and plays on title click", async () => {
  const orphanArtist: typeof Track.Type = {
    ...trackLive,
    id: "tr-no-artist",
    title: "Solo Album",
    albumId: "al/1?x",
    albumTitle: "No Artist Album",
    artists: [],
  };
  const orphanAlbum: typeof Track.Type = {
    ...trackLive,
    id: "tr-no-album",
    title: "Solo Artist",
    albumId: "al2",
    albumTitle: "",
    artists: [{ id: "ar/1?y", name: "Artist Only" }],
  };

  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(
        TrackList({
          tracks: [orphanArtist, orphanAlbum],
          label: "Morceaux",
          showAlbum: true,
        }),
        { layers: [QueryClient.layer, toastsLayer, testRouterLayer] },
      );

      expect(scene.root.querySelector('a[href="/albums/al%2F1%3Fx"]')).not.toBeNull();
      expect(scene.root.querySelector('a[href="/artists/ar%2F1%3Fy"]')).not.toBeNull();
      yield* scene.expect(text(" — ")).toBeAbsent;

      yield* scene.click(text("Solo Album"));
      expect(player.current()?.id).toBe("tr-no-artist");
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("track list menu dispatches play next and enqueue", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(
        TrackList({
          tracks: [trackOne, trackLive],
          label: "Morceaux",
          showAlbum: true,
        }),
        { layers: [QueryClient.layer, toastsLayer, testRouterLayer] },
      );

      yield* scene.click(role("button", { name: "Plus d'actions pour Pluie" }));
      yield* scene.click(role("menuitem", { name: "Lire ensuite" }));
      expect(player.state().queue.map((item) => item.id)).toEqual(["tr1"]);

      yield* scene.click(role("button", { name: "Plus d'actions pour Sunset" }));
      yield* scene.click(role("menuitem", { name: "Ajouter à la file" }));
      expect(player.state().queue.map((item) => item.id)).toEqual(["tr1", "tr2"]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("track list menu stays open when the click lands on the trigger icon", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(
        TrackList({ tracks: [trackOne], label: "Morceaux", showAlbum: true }),
        { layers: [QueryClient.layer, toastsLayer, testRouterLayer] },
      );

      const icon = scene.root.querySelector(".track-more svg");
      expect(icon).not.toBeNull();
      icon?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      yield* scene.expect(role("menuitem", { name: "Lire ensuite" })).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("collection actions play next preserves [A, B, C] order on empty queue and inserts after current when non-empty", async () => {
  const queueIds = () =>
    player
      .state()
      .order.map((index) => player.state().queue[index]?.id)
      .filter((id): id is string => id !== undefined);

  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(
        CollectionActions({
          tracks: [trackOne, trackLive, trackThird],
        }),
        { layers: [toastsLayer] },
      );

      yield* scene.click(role("button", { name: "Plus d'actions" }));
      yield* scene.click(role("menuitem", { name: "Lire ensuite" }));
      expect(queueIds()).toEqual(["tr1", "tr2", "tr3"]);

      clearQueue();
      enqueue({ ...trackOne, id: "current" });
      yield* scene.click(role("button", { name: "Plus d'actions" }));
      yield* scene.click(role("menuitem", { name: "Lire ensuite" }));
      expect(queueIds()).toEqual(["current", "tr1", "tr2", "tr3"]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
