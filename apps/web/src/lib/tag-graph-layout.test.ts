import type { TagGraph, Track } from "@sonar/api-client";
import { describe, expect, test } from "vitest";
import {
  artistNodeKey,
  buildFocusScene,
  buildGlobalScene,
  computeBounds,
  focusArtistsOf,
  tagNodeKey,
  trackNodeKey,
} from "./tag-graph-layout.ts";

const sampleGraph: TagGraph = {
  nodes: [
    {
      id: "t-rap",
      facet: "genre",
      slug: "rap",
      name: "Rap",
      color: null,
      hidden: false,
      trackCount: 12,
    },
    {
      id: "t-rap-fr",
      facet: "genre",
      slug: "rap-fr",
      name: "Rap FR",
      color: "#7c9cff",
      hidden: false,
      trackCount: 8,
    },
    {
      id: "t-nuit",
      facet: "contexte",
      slug: "nuit",
      name: "Nuit",
      color: null,
      hidden: false,
      trackCount: 15,
    },
    {
      id: "t-chill",
      facet: "mood",
      slug: "chill",
      name: "Chill",
      color: null,
      hidden: false,
      trackCount: 2,
    },
  ],
  parentEdges: [{ childId: "t-rap-fr", parentId: "t-rap" }],
  cooccurrenceEdges: [
    { sourceId: "t-nuit", targetId: "t-rap-fr", weight: 5 },
    { sourceId: "t-chill", targetId: "t-nuit", weight: 1 },
  ],
};

const makeTrack = (input: {
  readonly id: string;
  readonly title: string;
  readonly artistId: string;
  readonly artistName: string;
  readonly tagIds: ReadonlyArray<string>;
}): Track => ({
  id: input.id,
  title: input.title,
  albumId: "alb-1",
  albumTitle: "Album",
  coverId: null,
  artists: [{ id: input.artistId, name: input.artistName, role: "primary" }],
  trackNo: 1,
  discNo: 1,
  durationMs: 180000,
  addedAt: "2026-01-01T00:00:00Z",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/music/t.flac",
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1000,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: input.tagIds.map((tagId) => ({
    tag: {
      id: tagId,
      facet: "genre",
      slug: tagId,
      name: tagId,
      color: null,
      hidden: false,
      valueType: "enum",
      parents: [],
      aliases: [],
      createdAt: "2026-01-01T00:00:00Z",
    },
    value: null,
    source: "manual",
    inherited: false,
    via: null,
  })),
  version: null,
});

describe("tag-graph-layout", () => {
  test("builds deterministic global scene with parent and cooccurrence filtering", () => {
    const first = buildGlobalScene({
      graph: sampleGraph,
      facetFilter: null,
      searchQuery: "",
      showParents: true,
      showCooccurrences: true,
      minCooccurrence: 2,
    });
    const second = buildGlobalScene({
      graph: sampleGraph,
      facetFilter: null,
      searchQuery: "",
      showParents: true,
      showCooccurrences: true,
      minCooccurrence: 2,
    });

    expect(first).toEqual(second);
    expect(first.mode).toBe("global");
    expect(first.nodes).toHaveLength(4);
    expect(first.edges.map((edge) => edge.id)).toEqual([
      "parent:t-rap-fr:t-rap",
      "cooc:t-nuit:t-rap-fr",
    ]);

    const onlyGenre = buildGlobalScene({
      graph: sampleGraph,
      facetFilter: "genre",
      searchQuery: "",
      showParents: true,
      showCooccurrences: true,
      minCooccurrence: 1,
    });
    expect(onlyGenre.nodes.map((node) => node.entityId)).toEqual(["t-rap", "t-rap-fr"]);
    expect(onlyGenre.edges.map((edge) => edge.kind)).toEqual(["parent"]);
  });

  test("builds focus scene pinning the focused tag and linking neighbor tags, artists and tracks", () => {
    const tracks = [
      makeTrack({
        id: "tr-1",
        title: "Megatron",
        artistId: "ar-1",
        artistName: "Laylow",
        tagIds: ["t-rap-fr", "t-nuit"],
      }),
      makeTrack({
        id: "tr-2",
        title: "Trinityville",
        artistId: "ar-1",
        artistName: "Laylow",
        tagIds: ["t-rap-fr"],
      }),
    ];

    const scene = buildFocusScene({
      graph: sampleGraph,
      focusTagId: "t-rap-fr",
      tracks,
      showParents: true,
      showCooccurrences: true,
      showArtists: true,
      showTracks: true,
      minCooccurrence: 1,
    });

    expect(scene.mode).toBe("focus");
    const focused = scene.nodes.find((node) => node.id === tagNodeKey("t-rap-fr"));
    expect(focused).toMatchObject({ focused: true, x: 0, y: 0 });
    expect(scene.nodes.map((node) => node.id)).toContain(tagNodeKey("t-rap"));
    expect(scene.nodes.map((node) => node.id)).toContain(tagNodeKey("t-nuit"));
    expect(scene.nodes.map((node) => node.id)).not.toContain(tagNodeKey("t-chill"));
    expect(scene.nodes.map((node) => node.id)).toContain(artistNodeKey("ar-1"));
    expect(scene.nodes.map((node) => node.id)).toContain(trackNodeKey("tr-1"));
    expect(scene.edges.some((edge) => edge.id === "track-tag:tr-1:t-nuit")).toBe(true);
    expect(scene.edges.some((edge) => edge.id === "artist-tag:ar-1:t-nuit")).toBe(true);
    expect(scene.edges.some((edge) => edge.id === "artist-track:ar-1:tr-1")).toBe(true);

    const bounds = computeBounds(scene.nodes);
    expect(bounds.width).toBeGreaterThanOrEqual(240);
    expect(bounds.height).toBeGreaterThanOrEqual(200);
  });

  test("ranks and caps focus artists by track count", () => {
    const tracks = [
      makeTrack({ id: "1", title: "A", artistId: "a1", artistName: "Beta", tagIds: [] }),
      makeTrack({ id: "2", title: "B", artistId: "a2", artistName: "Alpha", tagIds: [] }),
      makeTrack({ id: "3", title: "C", artistId: "a2", artistName: "Alpha", tagIds: [] }),
    ];
    expect(focusArtistsOf(tracks)).toEqual([
      { id: "a2", name: "Alpha", trackCount: 2 },
      { id: "a1", name: "Beta", trackCount: 1 },
    ]);
  });
});
