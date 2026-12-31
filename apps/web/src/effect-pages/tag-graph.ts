import type { TagGraph, Track } from "@sonar/api-client";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { Router } from "sigil/router";
import { computed, watch } from "sigil/signal";
import { artistRoute, queryRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { facetLabel } from "../lib/format.ts";
import { t } from "../lib/locale.ts";
import { playQueue } from "../lib/player.ts";
import {
  buildFocusScene,
  buildGlobalScene,
  computeBounds,
  facetColor,
  type PositionedGraphNode,
} from "../lib/tag-graph-layout.ts";
import { EmptyState, LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { TagGraph as TagGraphSchema, Track as TrackSchema } from "./schemas.ts";
import { TagGraphCanvas, type ViewportState } from "./tag-graph-canvas.ts";
import { TagGraphInspector } from "./tag-graph-inspector.ts";

const FOCUS_TRACK_LIMIT = 30;
const MIN_SCALE = 0.35;
const MAX_SCALE = 3.2;
const SCALAR_FACETS: ReadonlySet<string> = new Set([
  "energie",
  "bpm",
  "version",
  "langue",
  "epoque",
]);

const styles = {
  shell: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  toolbar: css.class({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
  }),
  toolbarGroup: css.class({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "2",
  }),
  searchInput: css.class({
    minWidth: "180px",
    maxWidth: "240px",
  }),
  pill: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
    paddingInline: "2",
    paddingBlock: "1",
    borderRadius: "full",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface2",
    color: "fgMuted",
    fontSize: "xs",
    fontWeight: "medium",
    cursor: "pointer",
    _hover: { color: "fg", borderColor: "borderStrong" },
  }),
  pillActive: css.class({
    backgroundColor: "accentSoft",
    borderColor: "accent",
    color: "fg",
  }),
  dot: css.class({
    width: "8px",
    height: "8px",
    borderRadius: "full",
    flexShrink: 0,
  }),
  workspace: css.class({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) minmax(260px, 320px)",
    gap: "4",
    alignItems: "start",
    mobile: { gridTemplateColumns: "1fr" },
  }),
  minSelect: css.class({
    minHeight: "controlSm",
    paddingInline: "2",
    fontSize: "xs",
  }),
};

const TagGraphQuery = Query.make({
  name: "tags/Graph",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.tags.graph({ minCooccurrence: 1, includeHidden: false })).pipe(
      Effect.flatMap(decodeInto(TagGraphSchema)),
    ),
  keys: () => [sonarKeys("tags")],
  staleTime: 30_000,
});

const emptyTracks: ReadonlyArray<Track> = [];

const TagFocusTracksQuery = Query.make({
  name: "tags/GraphFocusTracks",
  arg: Schema.Struct({ tagId: Schema.String }),
  lookup: ({ tagId }) =>
    tagId.length === 0
      ? Effect.succeed(emptyTracks)
      : fetchFailure(() =>
          api.tags.tracks(tagId, { limit: FOCUS_TRACK_LIMIT, sort: "title" }),
        ).pipe(Effect.flatMap((page) => decodeInto(Schema.Array(TrackSchema))(page.items))),
  keys: () => [sonarKeys("tags")],
  staleTime: 30_000,
});

const PinnedEntry = Schema.Struct({
  id: Schema.String,
  x: Schema.Number,
  y: Schema.Number,
});

const emptyGraph: TagGraph = { nodes: [], parentEdges: [], cooccurrenceEdges: [] };

export interface TagGraphViewProps {
  readonly search: () => string;
  readonly focusTagId: () => string | null;
  readonly onSearchChange: (value: string) => void;
  readonly onFocusTag: (tagId: string | null) => void;
  readonly onEditTag: (tagId: string) => void;
}

export const TagGraphView = component((props: TagGraphViewProps) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const routerOpt = yield* Effect.serviceOption(Router);
    const run = yield* FiberSet.makeRuntime();
    const graphQuery = yield* TagGraphQuery.use(() => ({}));

    const uiMachine = valueMachine({
      name: "tag-graph-ui",
      schema: Schema.Struct({
        facetFilter: Schema.NullOr(Schema.String),
        showParents: Schema.Boolean,
        showCooccurrences: Schema.Boolean,
        showArtists: Schema.Boolean,
        showTracks: Schema.Boolean,
        minCooccurrence: Schema.Number,
        hoveredNodeId: Schema.NullOr(Schema.String),
        dragging: Schema.Boolean,
        tx: Schema.Number,
        ty: Schema.Number,
        scale: Schema.Number,
        pinned: Schema.Array(PinnedEntry),
      }),
      initial: {
        facetFilter: null,
        showParents: true,
        showCooccurrences: true,
        showArtists: true,
        showTracks: true,
        minCooccurrence: 1,
        hoveredNodeId: null,
        dragging: false,
        tx: 0,
        ty: 0,
        scale: 1,
        pinned: [],
      },
      events: {
        SetFacet: { facet: Schema.NullOr(Schema.String) },
        ToggleParents: {},
        ToggleCooccurrences: {},
        ToggleArtists: {},
        ToggleTracks: {},
        SetMinCooccurrence: { value: Schema.Number },
        SetHover: { nodeId: Schema.NullOr(Schema.String) },
        SetDragging: { dragging: Schema.Boolean },
        Pan: { tx: Schema.Number, ty: Schema.Number },
        Zoom: { factor: Schema.Number },
        PinNode: { id: Schema.String, x: Schema.Number, y: Schema.Number },
        ResetView: {},
      },
      on: {
        SetFacet: (state, { facet }) => ({
          ...state,
          facetFilter: facet,
          hoveredNodeId: null,
          dragging: false,
          tx: 0,
          ty: 0,
          scale: 1,
          pinned: [],
        }),
        ToggleParents: (state) => ({ ...state, showParents: !state.showParents }),
        ToggleCooccurrences: (state) => ({ ...state, showCooccurrences: !state.showCooccurrences }),
        ToggleArtists: (state) => ({ ...state, showArtists: !state.showArtists }),
        ToggleTracks: (state) => ({ ...state, showTracks: !state.showTracks }),
        SetMinCooccurrence: (state, { value }) => ({ ...state, minCooccurrence: value }),
        SetHover: (state, { nodeId }) => ({ ...state, hoveredNodeId: nodeId }),
        SetDragging: (state, { dragging }) => ({ ...state, dragging }),
        Pan: (state, { tx, ty }) => ({ ...state, tx, ty }),
        Zoom: (state, { factor }) => ({
          ...state,
          scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, state.scale * factor)),
        }),
        PinNode: (state, { id, x, y }) => ({
          ...state,
          pinned: [...state.pinned.filter((entry) => entry.id !== id), { id, x, y }],
        }),
        ResetView: (state) => ({
          ...state,
          hoveredNodeId: null,
          dragging: false,
          tx: 0,
          ty: 0,
          scale: 1,
          pinned: [],
        }),
      },
    });
    const uiState = yield* useMachine(uiMachine);

    const graphData = computed<TagGraph>(() => {
      const current = graphQuery();
      return AsyncResult.isSuccess(current) ? current.value : emptyGraph;
    });

    const focusTag = computed(() => {
      const id = props.focusTagId();
      if (id === null) return null;
      return graphData().nodes.find((node) => node.id === id) ?? null;
    });

    const isFocused = computed(() => focusTag() !== null);

    const focusTracksQuery = yield* TagFocusTracksQuery.use(() => ({
      tagId: focusTag()?.id ?? "",
    }));

    const focusTracks = computed<ReadonlyArray<Track>>(() => {
      if (!isFocused()) return [];
      const current = focusTracksQuery();
      return AsyncResult.isSuccess(current) ? current.value : [];
    });

    const focusLoading = computed(() => {
      if (!isFocused()) return false;
      const current = focusTracksQuery();
      return AsyncResult.isInitial(current) || AsyncResult.isWaiting(current);
    });

    const focusFailed = computed(() => isFocused() && AsyncResult.isFailure(focusTracksQuery()));

    const availableFacets = computed(() => {
      const seen = new Set<string>();
      for (const node of graphData().nodes) seen.add(node.facet);
      return [...seen].sort();
    });

    const baseScene = computed(() => {
      const state = uiState.value();
      const graph = graphData();
      const focused = focusTag();
      if (focused !== null) {
        return buildFocusScene({
          graph,
          focusTagId: focused.id,
          tracks: focusTracks(),
          showParents: state.showParents,
          showCooccurrences: state.showCooccurrences,
          showArtists: state.showArtists,
          showTracks: state.showTracks,
          minCooccurrence: state.minCooccurrence,
        });
      }
      return buildGlobalScene({
        graph,
        facetFilter: state.facetFilter,
        searchQuery: props.search(),
        showParents: state.showParents,
        showCooccurrences: state.showCooccurrences,
        minCooccurrence: state.minCooccurrence,
      });
    });

    watch(() => {
      focusTag();
      uiState.send.ResetView();
    });

    const nodes = computed<ReadonlyArray<PositionedGraphNode>>(() => {
      const pinned = uiState.value().pinned;
      if (pinned.length === 0) return baseScene().nodes;
      const byId = new Map(pinned.map((entry) => [entry.id, entry]));
      return baseScene().nodes.map((node) => {
        const moved = byId.get(node.id);
        return moved === undefined ? node : { ...node, x: moved.x, y: moved.y };
      });
    });

    const nodeMap = computed<ReadonlyMap<string, PositionedGraphNode>>(
      () => new Map(nodes().map((node) => [node.id, node])),
    );

    const bounds = computed(() => computeBounds(baseScene().nodes));
    const viewport = computed<ViewportState>(() => {
      const state = uiState.value();
      return { tx: state.tx, ty: state.ty, scale: state.scale };
    });

    const neighborSet = computed<ReadonlySet<string> | null>(() => {
      const hovered = uiState.value().hoveredNodeId;
      if (hovered === null || !nodeMap().has(hovered)) return null;
      const set = new Set<string>([hovered]);
      for (const edge of baseScene().edges) {
        if (edge.source === hovered) set.add(edge.target);
        else if (edge.target === hovered) set.add(edge.source);
      }
      return set;
    });

    const openArtist = (artistId: string) => {
      if (Option.isNone(routerOpt)) return;
      void run(routerOpt.value.navigate(artistRoute, { params: { artistId } }));
    };

    const openQuery = (tag: { readonly facet: string; readonly slug: string }) => {
      if (Option.isNone(routerOpt)) return;
      const field = SCALAR_FACETS.has(tag.facet) ? "tag" : tag.facet;
      void run(routerOpt.value.navigate(queryRoute, { search: { query: `${field}:${tag.slug}` } }));
    };

    const playTracksList = (tracks: ReadonlyArray<Track>, start: number) => {
      if (tracks.length === 0) return;
      playQueue({ tracks, start });
    };

    const activateNode = (node: PositionedGraphNode) => {
      if (node.kind === "tag") {
        props.onFocusTag(node.entityId);
        return;
      }
      if (node.kind === "artist") {
        openArtist(node.entityId);
        return;
      }
      const tracks = focusTracks();
      const index = tracks.findIndex((item) => item.id === node.entityId);
      if (index >= 0) playTracksList(tracks, index);
    };

    return Show({
      when: () => AsyncResult.isFailure(graphQuery()),
      children: () =>
        LoadError({
          message: t("taxonomy.graph.loadFailed"),
          onRetry: () => {
            void run(reactivity.invalidate([sonarKeys("tags")]));
          },
        }),
      fallback: Show({
        when: () => {
          const current = graphQuery();
          return AsyncResult.isInitial(current) || AsyncResult.isWaiting(current);
        },
        children: () => SkeletonRows(6),
        fallback: Show({
          when: () => graphData().nodes.length === 0,
          children: () => EmptyState({ text: t("taxonomy.graph.empty") }),
          fallback: h.div(
            { class: `tag-graph-shell ${styles.shell}` },
            h.div(
              { class: `tag-graph-toolbar ${styles.toolbar}` },
              h.div(
                { class: styles.toolbarGroup },
                Show({
                  when: () => !isFocused(),
                  children: () =>
                    h.input({
                      class: `input ${ui.input} ${styles.searchInput}`,
                      type: "search",
                      placeholder: t("taxonomy.searchPlaceholder"),
                      "aria-label": t("taxonomy.searchPlaceholder"),
                      value: props.search,
                      onInput: (event) => props.onSearchChange(event.currentTarget.value),
                    }),
                }),
                Show({
                  when: () => !isFocused(),
                  children: () =>
                    h.div(
                      { class: styles.toolbarGroup },
                      h.button(
                        {
                          type: "button",
                          class: [
                            styles.pill,
                            () => uiState.value().facetFilter === null && styles.pillActive,
                          ],
                          "aria-pressed": () =>
                            uiState.value().facetFilter === null ? "true" : "false",
                          onClick: () => uiState.send.SetFacet({ facet: null }),
                        },
                        t("taxonomy.graph.allFacets"),
                      ),
                      For({
                        each: availableFacets,
                        key: (facet) => facet,
                        children: (facet) =>
                          h.button(
                            {
                              type: "button",
                              class: [
                                styles.pill,
                                () => uiState.value().facetFilter === facet && styles.pillActive,
                              ],
                              "aria-pressed": () =>
                                uiState.value().facetFilter === facet ? "true" : "false",
                              onClick: () =>
                                uiState.send.SetFacet({
                                  facet: uiState.value().facetFilter === facet ? null : facet,
                                }),
                            },
                            h.span({
                              class: styles.dot,
                              style: { backgroundColor: facetColor(facet) },
                            }),
                            facetLabel(facet),
                          ),
                      }),
                    ),
                }),
              ),
              h.div(
                { class: styles.toolbarGroup },
                h.button(
                  {
                    type: "button",
                    class: [styles.pill, () => uiState.value().showParents && styles.pillActive],
                    "aria-pressed": () => (uiState.value().showParents ? "true" : "false"),
                    onClick: () => uiState.send.ToggleParents(),
                  },
                  t("taxonomy.graph.showParents"),
                ),
                h.button(
                  {
                    type: "button",
                    class: [
                      styles.pill,
                      () => uiState.value().showCooccurrences && styles.pillActive,
                    ],
                    "aria-pressed": () => (uiState.value().showCooccurrences ? "true" : "false"),
                    onClick: () => uiState.send.ToggleCooccurrences(),
                  },
                  t("taxonomy.graph.showCooccurrences"),
                ),
                Show({
                  when: () => uiState.value().showCooccurrences,
                  children: () =>
                    h.select(
                      {
                        class: `select ${ui.select} ${styles.minSelect}`,
                        "aria-label": t("taxonomy.graph.minWeight"),
                        value: () => String(uiState.value().minCooccurrence),
                        onChange: (event) => {
                          const parsed = Number(event.currentTarget.value);
                          if (Number.isInteger(parsed) && parsed >= 1) {
                            uiState.send.SetMinCooccurrence({ value: parsed });
                          }
                        },
                      },
                      h.option({ value: "1" }, "1+"),
                      h.option({ value: "2" }, "2+"),
                      h.option({ value: "3" }, "3+"),
                      h.option({ value: "5" }, "5+"),
                    ),
                }),
                Show({
                  when: isFocused,
                  children: () => [
                    h.button(
                      {
                        type: "button",
                        class: [
                          styles.pill,
                          () => uiState.value().showArtists && styles.pillActive,
                        ],
                        "aria-pressed": () => (uiState.value().showArtists ? "true" : "false"),
                        onClick: () => uiState.send.ToggleArtists(),
                      },
                      t("taxonomy.graph.showArtists"),
                    ),
                    h.button(
                      {
                        type: "button",
                        class: [styles.pill, () => uiState.value().showTracks && styles.pillActive],
                        "aria-pressed": () => (uiState.value().showTracks ? "true" : "false"),
                        onClick: () => uiState.send.ToggleTracks(),
                      },
                      t("taxonomy.graph.showTracks"),
                    ),
                  ],
                }),
                h.small({ class: ui.muted }, () =>
                  t("taxonomy.graph.stats", {
                    nodes: nodes().length,
                    edges: baseScene().edges.length,
                  }),
                ),
              ),
            ),
            h.div(
              { class: `tag-graph-workspace ${styles.workspace}` },
              TagGraphCanvas({
                nodes,
                nodeMap,
                edges: () => baseScene().edges,
                maxCooccurrenceWeight: () => baseScene().maxCooccurrenceWeight,
                bounds,
                viewport,
                hoveredNodeId: () => uiState.value().hoveredNodeId,
                neighborSet,
                dragging: () => uiState.value().dragging,
                isFocused,
                onHover: (nodeId) => uiState.send.SetHover({ nodeId }),
                onDragStart: () => uiState.send.SetDragging({ dragging: true }),
                onDragEnd: () => uiState.send.SetDragging({ dragging: false }),
                onPan: (tx, ty) => uiState.send.Pan({ tx, ty }),
                onPinNode: (id, point) => uiState.send.PinNode({ id, x: point.x, y: point.y }),
                onActivateNode: activateNode,
                onZoom: (factor) => uiState.send.Zoom({ factor }),
                onResetViewport: () => uiState.send.ResetView(),
                onBackGlobal: () => props.onFocusTag(null),
              }),
              TagGraphInspector({
                graph: graphData,
                focusTag,
                focusTracks,
                focusLoading,
                focusFailed,
                onFocusTag: (tagId) => props.onFocusTag(tagId),
                onEditTag: (tagId) => props.onEditTag(tagId),
                onOpenQuery: openQuery,
                onOpenArtist: openArtist,
                onPlayTracks: playTracksList,
              }),
            ),
          ),
        }),
      }),
    });
  }),
);
