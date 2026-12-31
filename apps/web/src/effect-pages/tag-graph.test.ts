// @vitest-environment happy-dom
import type { TagGraph, Track } from "@sonar/api-client";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import * as player from "../lib/player.ts";
import { toastsLayer } from "../lib/toast.ts";
import { TagsPage } from "./tags.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const rapTag = {
  id: "00000000-0000-7000-8000-000000000001",
  facet: "genre" as const,
  slug: "rap",
  name: "Rap",
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: [],
  aliases: [],
  createdAt: "2026-01-01T00:00:00Z",
};

const rapFrTag = {
  id: "00000000-0000-7000-8000-000000000002",
  facet: "genre" as const,
  slug: "rap-fr",
  name: "Rap FR",
  color: "#7c9cff",
  hidden: false,
  valueType: "enum" as const,
  parents: [rapTag.id],
  aliases: [],
  createdAt: "2026-01-01T00:00:00Z",
};

const nuitTag = {
  id: "00000000-0000-7000-8000-000000000003",
  facet: "contexte" as const,
  slug: "nuit",
  name: "Nuit",
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: [],
  aliases: [],
  createdAt: "2026-01-01T00:00:00Z",
};

const sampleGraph: TagGraph = {
  nodes: [
    {
      id: rapTag.id,
      facet: "genre",
      slug: "rap",
      name: "Rap",
      color: null,
      hidden: false,
      trackCount: 4,
    },
    {
      id: rapFrTag.id,
      facet: "genre",
      slug: "rap-fr",
      name: "Rap FR",
      color: "#7c9cff",
      hidden: false,
      trackCount: 2,
    },
    {
      id: nuitTag.id,
      facet: "contexte",
      slug: "nuit",
      name: "Nuit",
      color: null,
      hidden: false,
      trackCount: 3,
    },
  ],
  parentEdges: [{ childId: rapFrTag.id, parentId: rapTag.id }],
  cooccurrenceEdges: [{ sourceId: rapFrTag.id, targetId: nuitTag.id, weight: 2 }],
};

const sampleTracks: ReadonlyArray<Track> = [
  {
    id: "00000000-0000-7000-8000-000000000101",
    title: "Megatron",
    albumId: "00000000-0000-7000-8000-000000000201",
    albumTitle: "Trinity",
    coverId: null,
    artists: [{ id: "00000000-0000-7000-8000-000000000301", name: "Laylow", role: "primary" }],
    trackNo: 1,
    discNo: 1,
    durationMs: 210000,
    addedAt: "2026-01-01T00:00:00Z",
    releaseDate: null,
    isrc: null,
    mbid: null,
    path: "/music/megatron.flac",
    format: "flac",
    bitRate: null,
    sampleRate: null,
    channels: null,
    sizeBytes: 1000,
    explicit: false,
    favorite: false,
    playCount: 0,
    lastPlayedAt: null,
    tags: [
      { tag: rapFrTag, value: null, source: "manual", inherited: false, via: null },
      { tag: nuitTag, value: null, source: "manual", inherited: false, via: null },
    ],
    version: null,
  },
];

const stubTagApis = () => {
  vi.spyOn(api.tags, "list").mockResolvedValue({
    items: [rapTag, rapFrTag, nuitTag],
    total: 3,
    limit: 100,
    offset: 0,
  });
  vi.spyOn(api.tags, "facets").mockResolvedValue({
    items: [
      { name: "genre", valueType: "enum", multiValued: true, tagCount: 2 },
      { name: "contexte", valueType: "enum", multiValued: true, tagCount: 1 },
    ],
    total: 2,
    limit: 50,
    offset: 0,
  });
  vi.spyOn(api.tags, "graph").mockResolvedValue(sampleGraph);
  vi.spyOn(api.tags, "tracks").mockResolvedValue({
    items: [...sampleTracks],
    total: sampleTracks.length,
    limit: 30,
    offset: 0,
  });
};

test("tags graph: toggles from list to graph, focuses a tag with artists/tracks, plays a track, and edits in list", async () => {
  stubTagApis();
  const playSpy = vi.spyOn(player, "playQueue").mockImplementation(() => undefined);

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagsPage({}), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.click(role("button", { name: "Graphe" }));
        yield* scene.expect(role("group", { name: "Graphe des relations de tags" })).toBeVisible;
        const svgBefore = scene.root.querySelector("svg.tag-graph-canvas");
        expect(scene.root.querySelectorAll('[data-node-kind="tag"]')).toHaveLength(3);

        yield* scene.click(role("button", { name: "Explorer le tag Rap FR" }));
        expect(scene.root.querySelector("svg.tag-graph-canvas")).toBe(svgBefore);
        yield* scene.expect(role("button", { name: "Vue globale" })).toBeVisible;
        yield* scene.expect(
          role("button", { name: "Ouvrir l'artiste Laylow" }).in(role("complementary")),
        ).toBeVisible;
        yield* scene.expect(role("button", { name: "Lire Megatron" }).in(role("complementary")))
          .toBeVisible;
        expect(scene.root.querySelectorAll('[data-node-kind="artist"]')).toHaveLength(1);
        expect(scene.root.querySelectorAll('[data-node-kind="track"]')).toHaveLength(1);

        yield* scene.click(role("button", { name: "Écouter" }));
        expect(playSpy).toHaveBeenCalledWith({ tracks: sampleTracks, start: 0 });

        yield* scene.click(role("button", { name: "Modifier le tag" }));
        yield* scene.expect(text("Modifier « Rap FR »")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tags graph: opens directly in graph focus mode and returns to global view", async () => {
  stubTagApis();

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagsPage({ view: "graph", tag: rapFrTag.id }), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(role("button", { name: "Vue globale" })).toBeVisible;
        yield* scene.click(role("button", { name: "Vue globale" }));
        yield* scene.expect(role("button", { name: "Vue globale" })).toBeAbsent;
        yield* scene.expect(
          text("Clique sur un tag pour explorer ses relations, ses artistes et ses pistes."),
        ).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tags graph: unknown focus tag id falls back cleanly to global view without querying tracks", async () => {
  stubTagApis();
  const tracksSpy = vi.spyOn(api.tags, "tracks");

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(
          TagsPage({ view: "graph", tag: "00000000-0000-7000-8000-000000000999" }),
          { layers: [QueryClient.layer, toastsLayer] },
        );

        yield* scene.expect(role("group", { name: "Graphe des relations de tags" })).toBeVisible;
        yield* scene.expect(role("button", { name: "Vue globale" })).toBeAbsent;
        expect(tracksSpy).not.toHaveBeenCalled();
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
