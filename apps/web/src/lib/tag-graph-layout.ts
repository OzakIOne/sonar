import type { TagGraph, TagGraphNode, Track } from "@sonar/api-client";
import { matchesSearchText } from "./text-filter.ts";

export type GraphNodeKind = "tag" | "artist" | "track";
export type GraphEdgeKind = "parent" | "cooccurrence" | "artist-tag" | "track-tag" | "artist-track";

export interface PositionedGraphNode {
  readonly id: string;
  readonly entityId: string;
  readonly kind: GraphNodeKind;
  readonly label: string;
  readonly subtitle: string | null;
  readonly facet: string | null;
  readonly color: string;
  readonly radius: number;
  readonly trackCount: number;
  readonly focused: boolean;
  readonly x: number;
  readonly y: number;
}

export interface GraphEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: GraphEdgeKind;
  readonly weight: number;
}

export interface GraphScene {
  readonly mode: "global" | "focus";
  readonly focusTagId: string | null;
  readonly nodes: ReadonlyArray<PositionedGraphNode>;
  readonly edges: ReadonlyArray<GraphEdge>;
  readonly maxCooccurrenceWeight: number;
}

export interface FocusArtistItem {
  readonly id: string;
  readonly name: string;
  readonly trackCount: number;
}

export interface GraphBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
}

const MAX_FOCUS_ARTISTS = 20;
const MAX_FOCUS_TRACKS = 30;

const FACET_COLORS: Readonly<Record<string, string>> = {
  genre: "#7c9cff",
  mood: "#c084fc",
  contexte: "#5fd39a",
  energie: "#e8b45c",
  langue: "#38bdf8",
  epoque: "#ff7a7a",
  version: "#f59e0b",
  bpm: "#2dd4bf",
  custom: "#a78bfa",
};

export const ARTIST_NODE_COLOR = "#f472b6";
export const TRACK_NODE_COLOR = "#94a3b8";

export const facetColor = (facet: string): string => FACET_COLORS[facet] ?? "#7c9cff";

export const tagNodeColor = (tag: Pick<TagGraphNode, "color" | "facet">): string =>
  tag.color ?? facetColor(tag.facet);

export const tagNodeKey = (id: string): string => `tag:${id}`;
export const artistNodeKey = (id: string): string => `artist:${id}`;
export const trackNodeKey = (id: string): string => `track:${id}`;

const hashString = (input: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const facetAnchor = (facet: string): { readonly x: number; readonly y: number } => {
  const facets = Object.keys(FACET_COLORS);
  const idx = facets.indexOf(facet);
  const angle = ((idx === -1 ? 0 : idx) / facets.length) * Math.PI * 2 - Math.PI / 2;
  const dist = 120;
  return { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist };
};

const tagRadius = (trackCount: number, focused: boolean): number => {
  const base = 9 + Math.min(13, Math.sqrt(Math.max(0, trackCount)) * 2.2);
  return focused ? Math.max(15, base + 2) : base;
};

interface SimNode {
  readonly id: string;
  readonly entityId: string;
  readonly kind: GraphNodeKind;
  readonly label: string;
  readonly subtitle: string | null;
  readonly facet: string | null;
  readonly color: string;
  readonly radius: number;
  readonly trackCount: number;
  readonly focused: boolean;
  readonly pinned: boolean;
  readonly anchorX: number;
  readonly anchorY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

const relaxLayout = (input: {
  readonly nodes: ReadonlyArray<SimNode>;
  readonly edges: ReadonlyArray<GraphEdge>;
  readonly iterations: number;
  readonly repulsion: number;
  readonly anchorStrength: number;
}): ReadonlyArray<PositionedGraphNode> => {
  const nodes = input.nodes;
  const byId = new Map<string, SimNode>();
  for (const node of nodes) byId.set(node.id, node);

  const count = nodes.length;
  for (let step = 0; step < input.iterations; step += 1) {
    const cooling = 1 - step / (input.iterations + 12);

    for (let i = 0; i < count; i += 1) {
      const a = nodes[i];
      if (a === undefined) continue;
      for (let j = i + 1; j < count; j += 1) {
        const b = nodes[j];
        if (b === undefined) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) {
          dx = 1;
          dy = 0;
        }
        const distSq = dx * dx + dy * dy + 0.01;
        const dist = Math.sqrt(distSq);
        const minDist = a.radius + b.radius + 36;
        let force = input.repulsion / distSq;
        if (dist < minDist) {
          force += (minDist - dist) * 0.45;
        }
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (!a.pinned) {
          a.vx -= fx;
          a.vy -= fy;
        }
        if (!b.pinned) {
          b.vx += fx;
          b.vy += fy;
        }
      }
    }

    for (const edge of input.edges) {
      const source = byId.get(edge.source);
      const target = byId.get(edge.target);
      if (source === undefined || target === undefined) continue;
      const dx = target.x - source.x;
      const dy = target.y - source.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const ideal =
        edge.kind === "parent"
          ? 110
          : edge.kind === "cooccurrence"
            ? Math.max(95, 165 - Math.min(60, edge.weight * 3))
            : edge.kind === "artist-tag"
              ? 135
              : edge.kind === "artist-track"
                ? 85
                : 185;
      const strength = edge.kind === "parent" ? 0.08 : edge.kind === "cooccurrence" ? 0.045 : 0.06;
      const pull = (dist - ideal) * strength;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      if (!source.pinned) {
        source.vx += fx;
        source.vy += fy;
      }
      if (!target.pinned) {
        target.vx -= fx;
        target.vy -= fy;
      }
    }

    for (const node of nodes) {
      if (node.pinned) continue;
      node.vx += (node.anchorX - node.x) * input.anchorStrength;
      node.vy += (node.anchorY - node.y) * input.anchorStrength;
      const maxSpeed = 28 * cooling + 1.5;
      const speed = Math.sqrt(node.vx * node.vx + node.vy * node.vy);
      if (speed > maxSpeed) {
        node.vx = (node.vx / speed) * maxSpeed;
        node.vy = (node.vy / speed) * maxSpeed;
      }
      node.x += node.vx;
      node.y += node.vy;
      node.vx *= 0.72;
      node.vy *= 0.72;
    }
  }

  return nodes.map((node) => ({
    id: node.id,
    entityId: node.entityId,
    kind: node.kind,
    label: node.label,
    subtitle: node.subtitle,
    facet: node.facet,
    color: node.color,
    radius: node.radius,
    trackCount: node.trackCount,
    focused: node.focused,
    x: Math.round(node.x * 10) / 10,
    y: Math.round(node.y * 10) / 10,
  }));
};

export const buildGlobalScene = (input: {
  readonly graph: TagGraph;
  readonly facetFilter: string | null;
  readonly searchQuery: string;
  readonly showParents: boolean;
  readonly showCooccurrences: boolean;
  readonly minCooccurrence: number;
}): GraphScene => {
  const visibleTags = input.graph.nodes.filter((tag) => {
    if (input.facetFilter !== null && tag.facet !== input.facetFilter) return false;
    return matchesSearchText(`${tag.name} ${tag.slug} ${tag.facet}`, input.searchQuery);
  });
  const visibleIds = new Set(visibleTags.map((tag) => tag.id));

  const edges: Array<GraphEdge> = [];
  if (input.showParents) {
    for (const edge of input.graph.parentEdges) {
      if (visibleIds.has(edge.childId) && visibleIds.has(edge.parentId)) {
        edges.push({
          id: `parent:${edge.childId}:${edge.parentId}`,
          source: tagNodeKey(edge.childId),
          target: tagNodeKey(edge.parentId),
          kind: "parent",
          weight: 1,
        });
      }
    }
  }

  let maxWeight = 1;
  if (input.showCooccurrences) {
    for (const edge of input.graph.cooccurrenceEdges) {
      if (
        edge.weight >= input.minCooccurrence &&
        visibleIds.has(edge.sourceId) &&
        visibleIds.has(edge.targetId)
      ) {
        if (edge.weight > maxWeight) maxWeight = edge.weight;
        edges.push({
          id: `cooc:${edge.sourceId}:${edge.targetId}`,
          source: tagNodeKey(edge.sourceId),
          target: tagNodeKey(edge.targetId),
          kind: "cooccurrence",
          weight: edge.weight,
        });
      }
    }
  }

  const simNodes: Array<SimNode> = visibleTags.map((tag, index) => {
    const anchor = facetAnchor(tag.facet);
    const seed = hashString(tag.id);
    const angle = ((seed % 360) / 360) * Math.PI * 2;
    const spread = 45 + ((index * 29) % 130);
    return {
      id: tagNodeKey(tag.id),
      entityId: tag.id,
      kind: "tag",
      label: tag.name,
      subtitle: tag.facet,
      facet: tag.facet,
      color: tagNodeColor(tag),
      radius: tagRadius(tag.trackCount, false),
      trackCount: tag.trackCount,
      focused: false,
      pinned: false,
      anchorX: anchor.x * 0.55,
      anchorY: anchor.y * 0.55,
      x: anchor.x + Math.cos(angle) * spread,
      y: anchor.y + Math.sin(angle) * spread,
      vx: 0,
      vy: 0,
    };
  });

  const nodes = relaxLayout({
    nodes: simNodes,
    edges,
    iterations: Math.min(110, Math.max(45, 130 - simNodes.length)),
    repulsion: 5200,
    anchorStrength: 0.025,
  });

  return {
    mode: "global",
    focusTagId: null,
    nodes,
    edges,
    maxCooccurrenceWeight: maxWeight,
  };
};

export const focusArtistsOf = (tracks: ReadonlyArray<Track>): ReadonlyArray<FocusArtistItem> => {
  const counts = new Map<string, { readonly name: string; count: number }>();
  for (const track of tracks) {
    for (const artist of track.artists) {
      const current = counts.get(artist.id);
      if (current === undefined) {
        counts.set(artist.id, { name: artist.name, count: 1 });
      } else {
        current.count += 1;
      }
    }
  }
  return [...counts.entries()]
    .map(([id, info]) => ({ id, name: info.name, trackCount: info.count }))
    .sort((a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name))
    .slice(0, MAX_FOCUS_ARTISTS);
};

export const buildFocusScene = (input: {
  readonly graph: TagGraph;
  readonly focusTagId: string;
  readonly tracks: ReadonlyArray<Track>;
  readonly showParents: boolean;
  readonly showCooccurrences: boolean;
  readonly showArtists: boolean;
  readonly showTracks: boolean;
  readonly minCooccurrence: number;
}): GraphScene => {
  const tagById = new Map<string, TagGraphNode>();
  for (const node of input.graph.nodes) tagById.set(node.id, node);

  const focusTag = tagById.get(input.focusTagId);
  if (focusTag === undefined) {
    return buildGlobalScene({
      graph: input.graph,
      facetFilter: null,
      searchQuery: "",
      showParents: input.showParents,
      showCooccurrences: input.showCooccurrences,
      minCooccurrence: input.minCooccurrence,
    });
  }

  const neighborTagIds = new Set<string>([focusTag.id]);
  const edges: Array<GraphEdge> = [];

  if (input.showParents) {
    for (const edge of input.graph.parentEdges) {
      if (edge.childId === focusTag.id && tagById.has(edge.parentId)) {
        neighborTagIds.add(edge.parentId);
      } else if (edge.parentId === focusTag.id && tagById.has(edge.childId)) {
        neighborTagIds.add(edge.childId);
      }
    }
    for (const edge of input.graph.parentEdges) {
      if (neighborTagIds.has(edge.childId) && neighborTagIds.has(edge.parentId)) {
        edges.push({
          id: `parent:${edge.childId}:${edge.parentId}`,
          source: tagNodeKey(edge.childId),
          target: tagNodeKey(edge.parentId),
          kind: "parent",
          weight: 1,
        });
      }
    }
  }

  let maxWeight = 1;
  if (input.showCooccurrences) {
    for (const edge of input.graph.cooccurrenceEdges) {
      if (edge.weight < input.minCooccurrence) continue;
      if (edge.sourceId === focusTag.id && tagById.has(edge.targetId)) {
        neighborTagIds.add(edge.targetId);
      } else if (edge.targetId === focusTag.id && tagById.has(edge.sourceId)) {
        neighborTagIds.add(edge.sourceId);
      }
    }
    for (const edge of input.graph.cooccurrenceEdges) {
      if (edge.weight < input.minCooccurrence) continue;
      if (
        (edge.sourceId === focusTag.id || edge.targetId === focusTag.id) &&
        neighborTagIds.has(edge.sourceId) &&
        neighborTagIds.has(edge.targetId)
      ) {
        if (edge.weight > maxWeight) maxWeight = edge.weight;
        edges.push({
          id: `cooc:${edge.sourceId}:${edge.targetId}`,
          source: tagNodeKey(edge.sourceId),
          target: tagNodeKey(edge.targetId),
          kind: "cooccurrence",
          weight: edge.weight,
        });
      }
    }
  }

  const neighborTags = [...neighborTagIds]
    .filter((id) => id !== focusTag.id)
    .flatMap((id) => {
      const node = tagById.get(id);
      return node === undefined ? [] : [node];
    });

  const simNodes: Array<SimNode> = [
    {
      id: tagNodeKey(focusTag.id),
      entityId: focusTag.id,
      kind: "tag",
      label: focusTag.name,
      subtitle: focusTag.facet,
      facet: focusTag.facet,
      color: tagNodeColor(focusTag),
      radius: tagRadius(focusTag.trackCount, true),
      trackCount: focusTag.trackCount,
      focused: true,
      pinned: true,
      anchorX: 0,
      anchorY: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
    },
  ];

  for (let index = 0; index < neighborTags.length; index += 1) {
    const tag = neighborTags[index];
    if (tag === undefined) continue;
    const angle = (index / Math.max(1, neighborTags.length)) * Math.PI * 2 - Math.PI / 2;
    const ring = 145;
    simNodes.push({
      id: tagNodeKey(tag.id),
      entityId: tag.id,
      kind: "tag",
      label: tag.name,
      subtitle: tag.facet,
      facet: tag.facet,
      color: tagNodeColor(tag),
      radius: tagRadius(tag.trackCount, false),
      trackCount: tag.trackCount,
      focused: false,
      pinned: false,
      anchorX: Math.cos(angle) * ring,
      anchorY: Math.sin(angle) * ring,
      x: Math.cos(angle) * ring,
      y: Math.sin(angle) * ring,
      vx: 0,
      vy: 0,
    });
  }

  const visibleTracks = input.tracks.slice(0, MAX_FOCUS_TRACKS);
  const artists = input.showArtists ? focusArtistsOf(visibleTracks) : [];
  const visibleArtistIds = new Set(artists.map((artist) => artist.id));

  const artistTagLinks = new Map<string, Set<string>>();
  for (const artist of artists) {
    artistTagLinks.set(artist.id, new Set([focusTag.id]));
  }
  for (const track of visibleTracks) {
    const sharedTags = track.tags
      .map((assertion) => assertion.tag.id)
      .filter((id) => neighborTagIds.has(id));
    for (const artist of track.artists) {
      const linkSet = artistTagLinks.get(artist.id);
      if (linkSet === undefined) continue;
      for (const tagId of sharedTags) linkSet.add(tagId);
    }
  }

  for (let index = 0; index < artists.length; index += 1) {
    const artist = artists[index];
    if (artist === undefined) continue;
    const angle = (index / Math.max(1, artists.length)) * Math.PI * 2 + 0.35;
    const ring = 220;
    const nodeId = artistNodeKey(artist.id);
    simNodes.push({
      id: nodeId,
      entityId: artist.id,
      kind: "artist",
      label: artist.name,
      subtitle: null,
      facet: null,
      color: ARTIST_NODE_COLOR,
      radius: 10,
      trackCount: artist.trackCount,
      focused: false,
      pinned: false,
      anchorX: Math.cos(angle) * ring,
      anchorY: Math.sin(angle) * ring,
      x: Math.cos(angle) * ring,
      y: Math.sin(angle) * ring,
      vx: 0,
      vy: 0,
    });
    const linkedTags = artistTagLinks.get(artist.id) ?? new Set([focusTag.id]);
    for (const tagId of linkedTags) {
      edges.push({
        id: `artist-tag:${artist.id}:${tagId}`,
        source: nodeId,
        target: tagNodeKey(tagId),
        kind: "artist-tag",
        weight: 1,
      });
    }
  }

  if (input.showTracks) {
    for (let index = 0; index < visibleTracks.length; index += 1) {
      const track = visibleTracks[index];
      if (track === undefined) continue;
      const angle = (index / Math.max(1, visibleTracks.length)) * Math.PI * 2 + 0.12;
      const ring = 290;
      const nodeId = trackNodeKey(track.id);
      const primaryArtist = track.artists[0]?.name ?? null;
      simNodes.push({
        id: nodeId,
        entityId: track.id,
        kind: "track",
        label: track.title,
        subtitle: primaryArtist,
        facet: null,
        color: TRACK_NODE_COLOR,
        radius: 7,
        trackCount: 1,
        focused: false,
        pinned: false,
        anchorX: Math.cos(angle) * ring,
        anchorY: Math.sin(angle) * ring,
        x: Math.cos(angle) * ring,
        y: Math.sin(angle) * ring,
        vx: 0,
        vy: 0,
      });

      const trackTags = new Set<string>([focusTag.id]);
      for (const assertion of track.tags) {
        if (neighborTagIds.has(assertion.tag.id)) {
          trackTags.add(assertion.tag.id);
        }
      }
      for (const tagId of trackTags) {
        edges.push({
          id: `track-tag:${track.id}:${tagId}`,
          source: nodeId,
          target: tagNodeKey(tagId),
          kind: "track-tag",
          weight: 1,
        });
      }
      for (const artist of track.artists) {
        if (visibleArtistIds.has(artist.id)) {
          edges.push({
            id: `artist-track:${artist.id}:${track.id}`,
            source: artistNodeKey(artist.id),
            target: nodeId,
            kind: "artist-track",
            weight: 1,
          });
        }
      }
    }
  }

  const nodes = relaxLayout({
    nodes: simNodes,
    edges,
    iterations: 85,
    repulsion: 4200,
    anchorStrength: 0.045,
  });

  return {
    mode: "focus",
    focusTagId: focusTag.id,
    nodes,
    edges,
    maxCooccurrenceWeight: maxWeight,
  };
};

export const computeBounds = (nodes: ReadonlyArray<PositionedGraphNode>): GraphBounds => {
  if (nodes.length === 0) {
    return { minX: -200, maxX: 200, minY: -150, maxY: 150, width: 400, height: 300 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    const pad = node.radius + 54;
    if (node.x - pad < minX) minX = node.x - pad;
    if (node.x + pad > maxX) maxX = node.x + pad;
    if (node.y - pad < minY) minY = node.y - pad;
    if (node.y + pad > maxY) maxY = node.y + pad;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: Math.max(240, maxX - minX),
    height: Math.max(200, maxY - minY),
  };
};
