import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { h } from "sigil/dom";
import { type HandleOf, useMachine, valueMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { computed, type Accessor } from "sigil/signal";
import { css } from "../design.ts";
import { plural } from "../lib/format.ts";
import { enqueue, playQueue } from "../lib/player.ts";
import { Toasts } from "../lib/toast.ts";
import { ui } from "./page-kit.ts";
import { PlaylistPicker } from "./playlist-picker.ts";
import type { Track as TrackSchema } from "./schemas.ts";

const t = createTranslator("fr");

type Track = typeof TrackSchema.Type;

const styles = {
  host: css.class({ display: "contents" }),
  bar: css.class({
    position: "sticky",
    bottom: "16px",
    zIndex: "3",
    order: 1,
    alignSelf: "center",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "3",
    flexWrap: "wrap",
    maxWidth: "full",
    paddingInline: "4",
    paddingBlock: "2",
    borderRadius: "lg",
    backgroundColor: "surface2",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "accentMuted",
    boxShadow: "pop",
  }),
  count: css.class({
    fontSize: "sm",
    fontWeight: "semibold",
    color: "fg",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
};

export const trackSelectionMachine = valueMachine({
  name: "track-selection",
  schema: Schema.Struct({
    checkedIds: Schema.Array(Schema.String),
    anchorId: Schema.String,
    playlistOpen: Schema.Boolean,
  }),
  initial: () => ({ checkedIds: [], anchorId: "", playlistOpen: false }),
  events: {
    Set: { checkedIds: Schema.Array(Schema.String), anchorId: Schema.String },
    Clear: {},
    OpenPlaylist: {},
    ClosePlaylist: {},
  },
  on: {
    Set: (state, { checkedIds, anchorId }) => ({ ...state, checkedIds, anchorId }),
    Clear: () => ({ checkedIds: [], anchorId: "", playlistOpen: false }),
    OpenPlaylist: (state) => ({ ...state, playlistOpen: state.checkedIds.length > 0 }),
    ClosePlaylist: (state) => ({ ...state, playlistOpen: false }),
  },
});

export type TrackSelection = HandleOf<typeof trackSelectionMachine>;

export const useTrackSelection = () => useMachine(trackSelectionMachine);

export const toggleTrackCheck = (options: {
  readonly selection: TrackSelection;
  readonly tracks: ReadonlyArray<Track>;
  readonly index: number;
  readonly shift: boolean;
}) => {
  const track = options.tracks[options.index];
  if (track === undefined) return;
  const current = options.selection.value();
  const next = new Set(current.checkedIds);
  const anchorIndex = options.tracks.findIndex((item) => item.id === current.anchorId);
  if (options.shift && anchorIndex >= 0) {
    const start = Math.min(anchorIndex, options.index);
    const end = Math.max(anchorIndex, options.index);
    for (const item of options.tracks.slice(start, end + 1)) next.add(item.id);
  } else if (next.has(track.id)) {
    next.delete(track.id);
  } else {
    next.add(track.id);
  }
  options.selection.send.Set({ checkedIds: [...next], anchorId: track.id });
};

const uniqueById = (tracks: ReadonlyArray<Track>): ReadonlyArray<Track> => {
  const seen = new Set<string>();
  return tracks.filter((track) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
};

export const TrackSelectionBar = component(
  (props: {
    readonly selection: TrackSelection;
    readonly tracks: Accessor<ReadonlyArray<Track>>;
  }) =>
    Effect.gen(function* () {
      const toasts = yield* Effect.serviceOption(Toasts);
      const run = yield* FiberSet.makeRuntime();
      const selection = props.selection;

      const tracks = computed(() => uniqueById(props.tracks()));
      const checked = computed(() => {
        const ids = new Set(selection.value().checkedIds);
        return ids.size === 0 ? [] : tracks().filter((track) => ids.has(track.id));
      });
      const title = computed(() =>
        plural({
          count: checked().length,
          one: "track.bulk.count.one",
          other: "track.bulk.count.other",
        }),
      );
      const button = (variant: "primary" | "secondary" | "ghost") =>
        `btn btn-${variant} btn-sm ${ui.btn} ${ui.btnSm} ${
          variant === "primary"
            ? ui.btnPrimary
            : variant === "secondary"
              ? ui.btnSecondary
              : ui.btnGhost
        }`;

      const playNow = () => {
        const list = checked();
        if (list.length === 0) return;
        selection.send.Clear();
        playQueue({ tracks: list, start: 0 });
      };
      const addToQueue = () => {
        const list = checked();
        if (list.length === 0) return;
        selection.send.Clear();
        for (const track of list) enqueue(track);
        if (Option.isNone(toasts)) return;
        const message = plural({
          count: list.length,
          one: "track.toast.queuedMany.one",
          other: "track.toast.queuedMany.other",
        });
        void run(toasts.value.show({ message, tone: "success" }));
      };
      const selectAll = () => {
        const list = tracks();
        selection.send.Set({
          checkedIds: list.map((track) => track.id),
          anchorId: list[0]?.id ?? "",
        });
      };

      return h.div(
        { class: styles.host },
        Show({
          when: () => checked().length > 0,
          children: () =>
            h.div(
              { class: `bulk-bar ${styles.bar}`, role: "region", "aria-label": title },
              h.span({ class: `bulk-bar-count ${styles.count}` }, title),
              h.div(
                { class: `bulk-bar-actions ${styles.actions}` },
                h.button(
                  { type: "button", class: button("primary"), onClick: playNow },
                  t("track.bulk.playNow"),
                ),
                h.button(
                  { type: "button", class: button("secondary"), onClick: addToQueue },
                  t("track.bulk.enqueue"),
                ),
                h.button(
                  {
                    type: "button",
                    class: button("secondary"),
                    onClick: () => selection.send.OpenPlaylist(),
                  },
                  t("track.bulk.playlist"),
                ),
                Show({
                  when: () => checked().length < tracks().length,
                  children: () =>
                    h.button(
                      { type: "button", class: button("ghost"), onClick: selectAll },
                      t("track.bulk.selectAll"),
                    ),
                }),
                h.button(
                  { type: "button", class: button("ghost"), onClick: () => selection.send.Clear() },
                  t("track.bulk.clear"),
                ),
              ),
            ),
        }),
        Show({
          when: () => selection.value().playlistOpen && checked().length > 0,
          children: () => {
            const ids = checked().map((track) => track.id);
            return PlaylistPicker({
              trackId: ids[0] ?? "",
              trackIds: ids,
              title: title(),
              open: () => selection.value().playlistOpen,
              onClose: () => selection.send.ClosePlaylist(),
            });
          },
        }),
      );
    }),
);
