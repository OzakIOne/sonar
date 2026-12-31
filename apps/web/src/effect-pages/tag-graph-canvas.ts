import { h } from "sigil/dom";
import { For, Show } from "sigil/render";
import { css } from "../design.ts";
import { t } from "../lib/locale.ts";
import {
  ARTIST_NODE_COLOR,
  type GraphBounds,
  type GraphEdge,
  type PositionedGraphNode,
  TRACK_NODE_COLOR,
} from "../lib/tag-graph-layout.ts";
import { ui } from "./page-kit.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface ViewportState {
  readonly tx: number;
  readonly ty: number;
  readonly scale: number;
}

const styles = {
  stage: css.class({
    position: "relative",
    width: "full",
    height: "560px",
    borderRadius: "md",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface0",
    backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)",
    backgroundSize: "22px 22px",
    overflow: "hidden",
    touchAction: "none",
    userSelect: "none",
    mobile: { height: "440px" },
  }),
  svg: css.class({
    display: "block",
    width: "full",
    height: "full",
    cursor: "grab",
  }),
  svgDragging: css.class({
    cursor: "grabbing",
  }),
  nodeGroup: css.class({
    cursor: "pointer",
    transition: "opacity 120ms ease",
  }),
  edgePath: css.class({
    transition: "opacity 120ms ease",
  }),
  edgeParent: css.class({
    stroke: "accent",
  }),
  edgeEntity: css.class({
    stroke: "borderStrong",
  }),
  arrowFill: css.class({
    fill: "accent",
  }),
  shapeOutline: css.class({
    stroke: "surface0",
  }),
  shapeFocusOutline: css.class({
    stroke: "fg",
  }),
  label: css.class({
    fontSize: "12px",
    fontWeight: "medium",
    fill: "fg",
    paintOrder: "stroke",
    stroke: "surface0",
    strokeWidth: "3px",
    strokeLinejoin: "round",
    pointerEvents: "none",
  }),
  labelFocus: css.class({
    fontSize: "13px",
    fontWeight: "bold",
    fill: "fg",
  }),
  labelSub: css.class({
    fontSize: "10.5px",
    fill: "fgMuted",
  }),
  overlayTopLeft: css.class({
    position: "absolute",
    top: "12px",
    left: "12px",
    display: "flex",
    alignItems: "center",
    gap: "2",
    zIndex: "2",
  }),
  overlayTopRight: css.class({
    position: "absolute",
    top: "12px",
    right: "12px",
    display: "flex",
    alignItems: "center",
    gap: "1",
    zIndex: "2",
  }),
  overlayCenter: css.class({
    position: "absolute",
    inset: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "4",
    textAlign: "center",
    pointerEvents: "none",
    zIndex: "1",
  }),
  overlayBottomLeft: css.class({
    position: "absolute",
    bottom: "12px",
    left: "12px",
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "3",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surfaceOverlay",
    fontSize: "xs",
    color: "fgMuted",
    zIndex: "2",
    pointerEvents: "none",
  }),
  legendItem: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
  }),
  legendSolid: css.class({
    width: "16px",
    height: "2px",
    backgroundColor: "accent",
  }),
  legendDashed: css.class({
    width: "16px",
    height: "0",
    borderTopWidth: "2px",
    borderTopStyle: "dashed",
    borderTopColor: "fgMuted",
  }),
  legendTag: css.class({
    width: "8px",
    height: "8px",
    borderRadius: "full",
    backgroundColor: "accent",
  }),
  legendArtist: css.class({
    width: "8px",
    height: "8px",
    transform: "rotate(45deg)",
  }),
  legendTrack: css.class({
    width: "8px",
    height: "8px",
    borderRadius: "2px",
  }),
};

const edgeCurvePath = (input: {
  readonly source: Point;
  readonly target: Point;
  readonly curved: boolean;
}): string => {
  const { source, target, curved } = input;
  if (!curved) return `M ${source.x} ${source.y} L ${target.x} ${target.y}`;
  const midX = (source.x + target.x) / 2;
  const midY = (source.y + target.y) / 2;
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const norm = Math.sqrt(dx * dx + dy * dy) || 1;
  const bend = Math.min(28, norm * 0.14);
  const cx = midX - (dy / norm) * bend;
  const cy = midY + (dx / norm) * bend;
  return `M ${source.x} ${source.y} Q ${cx} ${cy} ${target.x} ${target.y}`;
};

const shortenEnd = (input: {
  readonly source: Point;
  readonly target: Point;
  readonly pad: number;
}): Point => {
  const { source, target, pad } = input;
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist <= pad + 1) return target;
  const ratio = (dist - pad) / dist;
  return { x: source.x + dx * ratio, y: source.y + dy * ratio };
};

const nodeAriaLabel = (node: PositionedGraphNode): string => {
  if (node.kind === "artist") return t("taxonomy.graph.openArtist", { name: node.label });
  if (node.kind === "track") return t("taxonomy.graph.playTrack", { title: node.label });
  return t("taxonomy.graph.focusTag", { name: node.label });
};

const capturePointer = (el: HTMLElement | undefined, pointerId: number): void => {
  if (el === undefined) return;
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic events in tests may not map to an active pointer id.
  }
};

const releasePointer = (el: HTMLElement | undefined, pointerId: number): void => {
  if (el === undefined) return;
  try {
    if (el.hasPointerCapture?.(pointerId) === false) return;
    el.releasePointerCapture?.(pointerId);
  } catch {
    // Ignore already-released pointers.
  }
};

export interface TagGraphCanvasProps {
  readonly nodes: () => ReadonlyArray<PositionedGraphNode>;
  readonly nodeMap: () => ReadonlyMap<string, PositionedGraphNode>;
  readonly edges: () => ReadonlyArray<GraphEdge>;
  readonly maxCooccurrenceWeight: () => number;
  readonly bounds: () => GraphBounds;
  readonly viewport: () => ViewportState;
  readonly hoveredNodeId: () => string | null;
  readonly neighborSet: () => ReadonlySet<string> | null;
  readonly dragging: () => boolean;
  readonly isFocused: () => boolean;
  readonly onHover: (nodeId: string | null) => void;
  readonly onDragStart: () => void;
  readonly onDragEnd: () => void;
  readonly onPan: (tx: number, ty: number) => void;
  readonly onPinNode: (nodeId: string, point: Point) => void;
  readonly onActivateNode: (node: PositionedGraphNode) => void;
  readonly onZoom: (factor: number) => void;
  readonly onResetViewport: () => void;
  readonly onBackGlobal: () => void;
}

export const TagGraphCanvas = (props: TagGraphCanvasProps) => {
  let stageElement: HTMLElement | undefined;
  let svgElement: Element | undefined;
  let suppressNextClick = false;
  let activeDrag:
    | {
        readonly mode: "pan";
        readonly pointerId: number;
        readonly startClientX: number;
        readonly startClientY: number;
        readonly originTx: number;
        readonly originTy: number;
        moved: boolean;
      }
    | {
        readonly mode: "node";
        readonly pointerId: number;
        readonly nodeId: string;
        readonly startClientX: number;
        readonly startClientY: number;
        readonly originX: number;
        readonly originY: number;
        moved: boolean;
      }
    | null = null;

  const svgUnitsPerPixel = (): number => {
    const box = props.bounds();
    if (svgElement === undefined) return 1;
    const rect = svgElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return 1;
    const vp = props.viewport();
    return Math.max(box.width / vp.scale / rect.width, box.height / vp.scale / rect.height);
  };

  const onStagePointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || activeDrag !== null) return;
    suppressNextClick = false;
    const vp = props.viewport();
    activeDrag = {
      mode: "pan",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originTx: vp.tx,
      originTy: vp.ty,
      moved: false,
    };
    capturePointer(stageElement, event.pointerId);
    props.onDragStart();
  };

  const onNodePointerDown = (nodeId: string, event: PointerEvent) => {
    if (event.button !== 0 || activeDrag !== null) return;
    const current = props.nodeMap().get(nodeId);
    if (current === undefined) return;
    event.stopPropagation();
    suppressNextClick = false;
    activeDrag = {
      mode: "node",
      pointerId: event.pointerId,
      nodeId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: current.x,
      originY: current.y,
      moved: false,
    };
    capturePointer(stageElement, event.pointerId);
    props.onDragStart();
  };

  const onStagePointerMove = (event: PointerEvent) => {
    if (activeDrag === null || activeDrag.pointerId !== event.pointerId) return;
    const dxPx = event.clientX - activeDrag.startClientX;
    const dyPx = event.clientY - activeDrag.startClientY;
    if (!activeDrag.moved && Math.hypot(dxPx, dyPx) >= 5) activeDrag.moved = true;
    if (!activeDrag.moved) return;
    const factor = svgUnitsPerPixel();
    if (activeDrag.mode === "pan") {
      props.onPan(activeDrag.originTx - dxPx * factor, activeDrag.originTy - dyPx * factor);
      return;
    }
    props.onPinNode(activeDrag.nodeId, {
      x: activeDrag.originX + dxPx * factor,
      y: activeDrag.originY + dyPx * factor,
    });
  };

  const onStagePointerUp = (event: PointerEvent) => {
    if (activeDrag === null || activeDrag.pointerId !== event.pointerId) return;
    const finished = activeDrag;
    activeDrag = null;
    releasePointer(stageElement, event.pointerId);
    props.onDragEnd();
    if (finished.mode === "node" && finished.moved) {
      suppressNextClick = true;
      queueMicrotask(() => {
        suppressNextClick = false;
      });
    }
  };

  const viewBoxValue = () => {
    const box = props.bounds();
    const vp = props.viewport();
    const width = box.width / vp.scale;
    const height = box.height / vp.scale;
    const centerX = box.minX + box.width / 2 + vp.tx;
    const centerY = box.minY + box.height / 2 + vp.ty;
    return `${centerX - width / 2} ${centerY - height / 2} ${width} ${height}`;
  };

  return h.div(
    {
      class: `tag-graph-stage ${styles.stage}`,
      ref: (el) => {
        stageElement = el;
      },
      onPointerMove: onStagePointerMove,
      onPointerUp: onStagePointerUp,
      onPointerCancel: onStagePointerUp,
    },
    h.div(
      { class: styles.overlayTopLeft },
      Show({
        when: props.isFocused,
        children: () =>
          h.button(
            {
              type: "button",
              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
              onClick: props.onBackGlobal,
            },
            t("taxonomy.graph.backGlobal"),
          ),
      }),
    ),
    h.div(
      { class: styles.overlayTopRight },
      h.button(
        {
          type: "button",
          class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
          "aria-label": t("taxonomy.graph.zoomOut"),
          onClick: () => props.onZoom(0.8),
        },
        "−",
      ),
      h.button(
        {
          type: "button",
          class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
          "aria-label": t("taxonomy.graph.zoomIn"),
          onClick: () => props.onZoom(1.25),
        },
        "+",
      ),
      h.button(
        {
          type: "button",
          class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
          onClick: props.onResetViewport,
        },
        t("taxonomy.graph.resetView"),
      ),
    ),
    Show({
      when: () => props.nodes().length === 0,
      children: () =>
        h.div({ class: styles.overlayCenter }, h.p({ class: ui.muted }, t("taxonomy.searchEmpty"))),
    }),
    h.el(
      "svg",
      {
        class: () =>
          props.dragging()
            ? `tag-graph-canvas ${styles.svg} ${styles.svgDragging}`
            : `tag-graph-canvas ${styles.svg}`,
        role: "group",
        "aria-label": t("taxonomy.graph.canvasLabel"),
        viewBox: viewBoxValue,
        ref: (el: Element) => {
          svgElement = el;
        },
        onPointerDown: onStagePointerDown,
        onWheel: (event: WheelEvent) => {
          if (event.deltaY === 0) return;
          event.preventDefault();
          props.onZoom(event.deltaY < 0 ? 1.15 : 0.87);
        },
      },
      h.el(
        "defs",
        {},
        h.el(
          "marker",
          {
            id: "tag-graph-arrow",
            viewBox: "0 0 10 10",
            refX: "8",
            refY: "5",
            markerWidth: "6",
            markerHeight: "6",
            orient: "auto-start-reverse",
          },
          h.el("path", { class: styles.arrowFill, d: "M 0 1.5 L 9 5 L 0 8.5 z" }),
        ),
      ),
      h.el(
        "g",
        { class: "tag-graph-edges" },
        For({
          each: props.edges,
          key: (edge) => edge.id,
          children: (edge) => {
            const pathD = () => {
              const map = props.nodeMap();
              const src = map.get(edge.source);
              const dst = map.get(edge.target);
              if (src === undefined || dst === undefined) return "";
              const targetPoint =
                edge.kind === "parent"
                  ? shortenEnd({ source: src, target: dst, pad: dst.radius + 5 })
                  : { x: dst.x, y: dst.y };
              return edgeCurvePath({
                source: src,
                target: targetPoint,
                curved: edge.kind === "cooccurrence",
              });
            };
            const strokeColor = () => {
              if (edge.kind === "cooccurrence") {
                return props.nodeMap().get(edge.source)?.color ?? "var(--accent)";
              }
              return edge.kind === "artist-track" ? ARTIST_NODE_COLOR : undefined;
            };
            const edgeClass =
              edge.kind === "parent"
                ? `${styles.edgePath} ${styles.edgeParent}`
                : edge.kind === "artist-tag" || edge.kind === "track-tag"
                  ? `${styles.edgePath} ${styles.edgeEntity}`
                  : styles.edgePath;
            const strokeWidth = () => {
              if (edge.kind === "parent") return "2";
              if (edge.kind === "cooccurrence") {
                const maxW = Math.max(1, props.maxCooccurrenceWeight());
                return String(1.4 + (edge.weight / maxW) * 2.8);
              }
              return "1.25";
            };
            const opacity = () => {
              const hovered = props.hoveredNodeId();
              const active = hovered === null || edge.source === hovered || edge.target === hovered;
              return String(active ? (edge.kind === "parent" ? 0.85 : 0.65) : 0.14);
            };
            return h.el("path", {
              class: edgeClass,
              d: pathD,
              fill: "none",
              stroke: strokeColor,
              "stroke-width": strokeWidth,
              "stroke-dasharray": edge.kind === "cooccurrence" ? "6 4" : undefined,
              "marker-end": edge.kind === "parent" ? "url(#tag-graph-arrow)" : undefined,
              opacity,
            });
          },
        }),
      ),
      h.el(
        "g",
        { class: "tag-graph-nodes" },
        For({
          each: props.nodes,
          key: (node) => `${node.id}:${node.focused ? "f" : "n"}`,
          children: (initialNode) => {
            const live = () => props.nodeMap().get(initialNode.id) ?? initialNode;
            const r = initialNode.radius;
            const shape =
              initialNode.kind === "artist"
                ? h.el("polygon", {
                    class: styles.shapeOutline,
                    points: `0,${-r} ${r},0 0,${r} ${-r},0`,
                    fill: initialNode.color,
                    "stroke-width": "1.5",
                  })
                : initialNode.kind === "track"
                  ? h.el("rect", {
                      class: styles.shapeOutline,
                      x: String(-r),
                      y: String(-r),
                      width: String(r * 2),
                      height: String(r * 2),
                      rx: "3",
                      fill: initialNode.color,
                      "stroke-width": "1.2",
                    })
                  : h.el("circle", {
                      class: initialNode.focused ? styles.shapeFocusOutline : styles.shapeOutline,
                      cx: "0",
                      cy: "0",
                      r: String(r),
                      fill: initialNode.color,
                      "stroke-width": initialNode.focused ? "2.5" : "1.5",
                    });

            return h.el(
              "g",
              {
                class: `tag-graph-node ${styles.nodeGroup}`,
                role: "button",
                tabindex: "0",
                "data-node-kind": initialNode.kind,
                "data-entity-id": initialNode.entityId,
                "aria-label": nodeAriaLabel(initialNode),
                transform: () => {
                  const pos = live();
                  return `translate(${pos.x} ${pos.y})`;
                },
                opacity: () => {
                  const neighbors = props.neighborSet();
                  return neighbors !== null && !neighbors.has(initialNode.id) ? "0.22" : "1";
                },
                onPointerEnter: () => props.onHover(initialNode.id),
                onPointerLeave: () => {
                  if (props.hoveredNodeId() === initialNode.id) props.onHover(null);
                },
                onPointerDown: (event: PointerEvent) => onNodePointerDown(initialNode.id, event),
                onClick: () => {
                  if (suppressNextClick) {
                    suppressNextClick = false;
                    return;
                  }
                  props.onActivateNode(live());
                },
                onKeyDown: (event: KeyboardEvent) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    props.onActivateNode(live());
                  }
                },
              },
              ...(initialNode.focused
                ? [
                    h.el("circle", {
                      cx: "0",
                      cy: "0",
                      r: String(r + 9),
                      fill: initialNode.color,
                      opacity: "0.22",
                    }),
                  ]
                : []),
              shape,
              h.el(
                "text",
                {
                  class: initialNode.focused
                    ? `${styles.label} ${styles.labelFocus}`
                    : initialNode.kind === "tag"
                      ? styles.label
                      : `${styles.label} ${styles.labelSub}`,
                  x: "0",
                  y: String(-r - 7),
                  "text-anchor": "middle",
                },
                initialNode.label,
              ),
            );
          },
        }),
      ),
    ),
    h.div(
      { class: styles.overlayBottomLeft, "aria-hidden": "true" },
      h.span(
        { class: styles.legendItem },
        h.span({ class: styles.legendSolid }),
        t("taxonomy.graph.legendParent"),
      ),
      h.span(
        { class: styles.legendItem },
        h.span({ class: styles.legendDashed }),
        t("taxonomy.graph.legendCooccurrence"),
      ),
      Show({
        when: props.isFocused,
        children: () => [
          h.span(
            { class: styles.legendItem },
            h.span({ class: styles.legendTag }),
            t("taxonomy.graph.legendTag"),
          ),
          h.span(
            { class: styles.legendItem },
            h.span({
              class: styles.legendArtist,
              style: { backgroundColor: ARTIST_NODE_COLOR },
            }),
            t("taxonomy.graph.legendArtist"),
          ),
          h.span(
            { class: styles.legendItem },
            h.span({
              class: styles.legendTrack,
              style: { backgroundColor: TRACK_NODE_COLOR },
            }),
            t("taxonomy.graph.legendTrack"),
          ),
        ],
      }),
    ),
  );
};
