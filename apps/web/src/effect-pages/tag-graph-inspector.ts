import type { TagGraph, TagGraphNode, Track } from "@sonar/api-client";
import { h } from "sigil/dom";
import { For, Show } from "sigil/render";
import { css } from "../design.ts";
import { countLabel, facetLabel, plural } from "../lib/format.ts";
import { t } from "../lib/locale.ts";
import {
  ARTIST_NODE_COLOR,
  focusArtistsOf,
  tagNodeColor,
  TRACK_NODE_COLOR,
} from "../lib/tag-graph-layout.ts";
import { ui } from "./page-kit.ts";

const styles = {
  panel: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
    minWidth: "0",
  }),
  head: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    flexWrap: "wrap",
  }),
  titleRow: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    minWidth: "0",
  }),
  swatch: css.class({
    width: "10px",
    height: "10px",
    borderRadius: "full",
    flexShrink: 0,
  }),
  actions: css.class({
    display: "flex",
    flexWrap: "wrap",
    gap: "2",
  }),
  section: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
  }),
  sectionLabel: css.class({
    margin: "0",
    fontSize: "xs",
    fontWeight: "semibold",
    color: "fgMuted",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
  }),
  chips: css.class({
    display: "flex",
    flexWrap: "wrap",
    gap: "1",
  }),
  chipButton: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
    paddingInline: "2",
    paddingBlock: "1",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface2",
    color: "fg",
    fontSize: "xs",
    cursor: "pointer",
    _hover: { backgroundColor: "accentSoft", borderColor: "accent" },
  }),
  itemList: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    maxHeight: "180px",
    overflowY: "auto",
  }),
  itemRow: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    width: "full",
    paddingInline: "2",
    paddingBlock: "1",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
  }),
  itemMain: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    minWidth: "0",
    flex: "1",
  }),
  itemText: css.class({
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  artistMark: css.class({
    width: "8px",
    height: "8px",
    transform: "rotate(45deg)",
    flexShrink: 0,
  }),
  trackMark: css.class({
    width: "8px",
    height: "8px",
    borderRadius: "2px",
    flexShrink: 0,
  }),
};

export interface TagGraphInspectorProps {
  readonly graph: () => TagGraph;
  readonly focusTag: () => TagGraphNode | null;
  readonly focusTracks: () => ReadonlyArray<Track>;
  readonly focusLoading: () => boolean;
  readonly focusFailed: () => boolean;
  readonly onFocusTag: (tagId: string) => void;
  readonly onEditTag: (tagId: string) => void;
  readonly onOpenQuery: (tag: TagGraphNode) => void;
  readonly onOpenArtist: (artistId: string) => void;
  readonly onPlayTracks: (tracks: ReadonlyArray<Track>, start: number) => void;
}

export const TagGraphInspector = (props: TagGraphInspectorProps) => {
  const byId = () => {
    const map = new Map<string, TagGraphNode>();
    for (const node of props.graph().nodes) map.set(node.id, node);
    return map;
  };

  const parents = () => {
    const focus = props.focusTag();
    if (focus === null) return [];
    const map = byId();
    return props
      .graph()
      .parentEdges.filter((edge) => edge.childId === focus.id)
      .flatMap((edge) => {
        const node = map.get(edge.parentId);
        return node === undefined ? [] : [node];
      });
  };

  const children = () => {
    const focus = props.focusTag();
    if (focus === null) return [];
    const map = byId();
    return props
      .graph()
      .parentEdges.filter((edge) => edge.parentId === focus.id)
      .flatMap((edge) => {
        const node = map.get(edge.childId);
        return node === undefined ? [] : [node];
      });
  };

  const cooccurrences = () => {
    const focus = props.focusTag();
    if (focus === null) return [];
    const map = byId();
    return props
      .graph()
      .cooccurrenceEdges.filter((edge) => edge.sourceId === focus.id || edge.targetId === focus.id)
      .flatMap((edge) => {
        const otherId = edge.sourceId === focus.id ? edge.targetId : edge.sourceId;
        const node = map.get(otherId);
        return node === undefined ? [] : [{ node, weight: edge.weight }];
      })
      .slice(0, 10);
  };

  const artists = () => focusArtistsOf(props.focusTracks());

  return h.aside(
    {
      class: `panel tag-graph-inspector ${ui.card} ${styles.panel}`,
      "aria-label": t("taxonomy.graph.inspectorTitle"),
    },
    Show({
      when: props.focusTag,
      fallback: h.div(
        { class: ui.stack },
        h.h2({ class: ui.sectionTitle }, t("taxonomy.graph.inspectorTitle")),
        h.p({ class: ui.muted }, t("taxonomy.graph.inspectorHint")),
      ),
      children: (active) =>
        h.div(
          { class: styles.panel },
          h.div(
            { class: styles.head },
            h.div(
              { class: styles.titleRow },
              h.span({
                class: styles.swatch,
                style: () => ({ backgroundColor: tagNodeColor(active()) }),
              }),
              h.h2({ class: ui.sectionTitle }, () => active().name),
            ),
            h.span({ class: `chip ${ui.badge}` }, () => facetLabel(active().facet)),
          ),
          h.p({ class: ui.muted }, () =>
            countLabel({ count: active().trackCount, noun: "tracks" }),
          ),
          h.div(
            { class: styles.actions },
            Show({
              when: () => props.focusTracks().length > 0,
              children: () =>
                h.button(
                  {
                    type: "button",
                    class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                    onClick: () => props.onPlayTracks(props.focusTracks(), 0),
                  },
                  t("taxonomy.graph.playTracks"),
                ),
            }),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                onClick: () => props.onOpenQuery(active()),
              },
              t("taxonomy.graph.openQuery"),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                onClick: () => props.onEditTag(active().id),
              },
              t("taxonomy.graph.editInList"),
            ),
          ),
          Show({
            when: () => parents().length > 0,
            children: () =>
              h.div(
                { class: styles.section },
                h.h3({ class: styles.sectionLabel }, t("taxonomy.graph.parentsHeading")),
                h.div(
                  { class: styles.chips },
                  For({
                    each: parents,
                    key: (node) => node.id,
                    children: (node) =>
                      h.button(
                        {
                          type: "button",
                          class: styles.chipButton,
                          onClick: () => props.onFocusTag(node.id),
                        },
                        h.span({
                          class: styles.swatch,
                          style: { backgroundColor: tagNodeColor(node) },
                        }),
                        node.name,
                      ),
                  }),
                ),
              ),
          }),
          Show({
            when: () => children().length > 0,
            children: () =>
              h.div(
                { class: styles.section },
                h.h3({ class: styles.sectionLabel }, t("taxonomy.graph.childrenHeading")),
                h.div(
                  { class: styles.chips },
                  For({
                    each: children,
                    key: (node) => node.id,
                    children: (node) =>
                      h.button(
                        {
                          type: "button",
                          class: styles.chipButton,
                          onClick: () => props.onFocusTag(node.id),
                        },
                        h.span({
                          class: styles.swatch,
                          style: { backgroundColor: tagNodeColor(node) },
                        }),
                        node.name,
                      ),
                  }),
                ),
              ),
          }),
          Show({
            when: () => cooccurrences().length > 0,
            children: () =>
              h.div(
                { class: styles.section },
                h.h3({ class: styles.sectionLabel }, t("taxonomy.graph.cooccurrencesHeading")),
                h.div(
                  { class: styles.chips },
                  For({
                    each: cooccurrences,
                    key: (entry) => `${active().id}:${entry.node.id}:${entry.weight}`,
                    children: (entry) =>
                      h.button(
                        {
                          type: "button",
                          class: styles.chipButton,
                          onClick: () => props.onFocusTag(entry.node.id),
                        },
                        h.span({
                          class: styles.swatch,
                          style: { backgroundColor: tagNodeColor(entry.node) },
                        }),
                        `${entry.node.name} (${plural({
                          count: entry.weight,
                          one: "taxonomy.graph.sharedTracks.one",
                          other: "taxonomy.graph.sharedTracks.other",
                        })})`,
                      ),
                  }),
                ),
              ),
          }),
          Show({
            when: props.focusLoading,
            children: () => h.p({ class: ui.muted }, t("taxonomy.graph.focusLoading")),
          }),
          Show({
            when: props.focusFailed,
            children: () =>
              h.p({ class: ui.error, role: "alert" }, t("taxonomy.graph.focusFailed")),
          }),
          Show({
            when: () => artists().length > 0,
            children: () =>
              h.div(
                { class: styles.section },
                h.h3({ class: styles.sectionLabel }, t("taxonomy.graph.artistsHeading")),
                h.div(
                  { class: styles.itemList },
                  For({
                    each: artists,
                    key: (artist) => `${active().id}:${artist.id}:${artist.trackCount}`,
                    children: (artist) =>
                      h.button(
                        {
                          type: "button",
                          class: styles.itemRow,
                          "aria-label": t("taxonomy.graph.openArtist", { name: artist.name }),
                          onClick: () => props.onOpenArtist(artist.id),
                        },
                        h.span(
                          { class: styles.itemMain },
                          h.span({
                            class: styles.artistMark,
                            style: { backgroundColor: ARTIST_NODE_COLOR },
                          }),
                          h.span({ class: styles.itemText }, artist.name),
                        ),
                        h.small({ class: ui.muted }, String(artist.trackCount)),
                      ),
                  }),
                ),
              ),
          }),
          Show({
            when: () => props.focusTracks().length > 0,
            children: () =>
              h.div(
                { class: styles.section },
                h.h3({ class: styles.sectionLabel }, t("taxonomy.graph.tracksHeading")),
                h.div(
                  { class: styles.itemList },
                  For({
                    each: props.focusTracks,
                    key: (track) => `${active().id}:${track.id}`,
                    children: (track) =>
                      h.button(
                        {
                          type: "button",
                          class: styles.itemRow,
                          "aria-label": t("taxonomy.graph.playTrack", { title: track.title }),
                          onClick: () => {
                            const tracks = props.focusTracks();
                            const idx = tracks.findIndex((item) => item.id === track.id);
                            props.onPlayTracks(tracks, idx >= 0 ? idx : 0);
                          },
                        },
                        h.span(
                          { class: styles.itemMain },
                          h.span({
                            class: styles.trackMark,
                            style: { backgroundColor: TRACK_NODE_COLOR },
                          }),
                          h.span({ class: styles.itemText }, track.title),
                        ),
                        h.small({ class: ui.muted }, track.artists[0]?.name ?? ""),
                      ),
                  }),
                ),
              ),
          }),
        ),
    }),
  );
};
