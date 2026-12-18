import { Schema } from "effect";
import { valueMachine } from "sigil/machine";
import type { PlayerState, RepeatMode } from "../lib/player.ts";

export interface QueueRow {
  readonly key: string;
  readonly orderIndex: number;
  readonly position: number;
  readonly trackId: string;
  readonly title: string;
  readonly artists: string;
  readonly albumId: string | null;
  readonly albumTitle: string | null;
  readonly coverId: string | null;
  readonly durationMs: number;
}

export interface QueueSnapshot {
  readonly rows: ReadonlyArray<QueueRow>;
  readonly cursor: number;
  readonly playing: boolean;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
}

const queueRows = (state: PlayerState): ReadonlyArray<QueueRow> => {
  const seen = new Map<string, number>();
  return state.order.flatMap((position, orderIndex) => {
    const track = state.queue[position];
    if (track === undefined) return [];
    const occurrence = seen.get(track.id) ?? 0;
    seen.set(track.id, occurrence + 1);
    return [
      {
        key: `${track.id}:${occurrence}`,
        orderIndex,
        position,
        trackId: track.id,
        title: track.title,
        artists: track.artists.map((artist) => artist.name).join(" · "),
        albumId: track.albumId.length > 0 ? track.albumId : null,
        albumTitle: track.albumTitle ?? null,
        coverId: track.coverId,
        durationMs: track.durationMs,
      },
    ];
  });
};

export const snapshotOf = (state: PlayerState): QueueSnapshot => ({
  rows: queueRows(state),
  cursor: state.cursor,
  playing: state.playing,
  shuffle: state.shuffle,
  repeat: state.repeat,
});

export const sameModel = (before: PlayerState, after: PlayerState): boolean =>
  before.queue === after.queue &&
  before.order === after.order &&
  before.cursor === after.cursor &&
  before.playing === after.playing &&
  before.shuffle === after.shuffle &&
  before.repeat === after.repeat;

const FocusTarget = Schema.NullOr(
  Schema.Struct({
    key: Schema.String,
    orderIndex: Schema.Number,
  }),
);

const DropSide = Schema.Literals(["before", "after"]);

const QueueUiState = Schema.Struct({
  filter: Schema.String,
  announcement: Schema.String,
  focusTarget: FocusTarget,
  dragging: Schema.Array(Schema.Number),
  dropTarget: Schema.NullOr(Schema.Struct({ key: Schema.String, side: DropSide })),
  selected: Schema.Array(Schema.String),
  anchor: Schema.NullOr(Schema.String),
});

const idleUi = {
  filter: "",
  announcement: "",
  focusTarget: null,
  dragging: [],
  dropTarget: null,
  selected: [],
  anchor: null,
};

export const queueUiMachine = valueMachine({
  name: "queue-page",
  schema: QueueUiState,
  initial: () => idleUi,
  events: {
    SetFilter: { filter: Schema.String },
    Announce: { announcement: Schema.String, focusTarget: FocusTarget },
    ClearFocus: {},
    Reset: {},
    StartDrag: { from: Schema.Array(Schema.Number) },
    DragOver: { key: Schema.String, side: DropSide },
    EndDrag: {},
    Select: { selected: Schema.Array(Schema.String), anchor: Schema.NullOr(Schema.String) },
  },
  on: {
    SetFilter: (state, { filter }) => ({ ...state, filter, selected: [], anchor: null }),
    Announce: (state, { announcement, focusTarget }) => ({
      ...state,
      announcement,
      focusTarget,
    }),
    ClearFocus: (state) => ({ ...state, focusTarget: null }),
    Reset: () => idleUi,
    StartDrag: (state, { from }) => ({ ...state, dragging: from }),
    DragOver: (state, { key, side }) =>
      state.dropTarget?.key === key && state.dropTarget.side === side
        ? state
        : { ...state, dropTarget: { key, side } },
    EndDrag: (state) => ({ ...state, dragging: [], dropTarget: null }),
    Select: (state, { selected, anchor }) => ({ ...state, selected, anchor }),
  },
});
