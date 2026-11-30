import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Track } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import {
  clearQueue,
  cycleRepeat,
  jumpTo,
  player,
  removeAt,
  toggleShuffle,
  type PlayerState,
  type RepeatMode,
} from "../lib/player.ts";

const t = createTranslator("fr");

const Repeat = Schema.Literals(["off", "all", "one"]);

const QueueRow = Schema.Struct({
  position: Schema.Number,
  trackId: Schema.String,
  title: Schema.String,
  artists: Schema.String,
  durationMs: Schema.Number,
});

type QueueRow = typeof QueueRow.Type;

const QueuePageMessage = UiSchema.TaggedEnum({
  ReadQueue: {
    rows: Schema.Array(QueueRow),
    index: Schema.Number,
    playing: Schema.Boolean,
    shuffle: Schema.Boolean,
    repeat: Repeat,
  },
  ClickedPlay: { position: Schema.Number },
  ClickedRemove: { position: Schema.Number },
  ClickedClear: {},
  ClickedShuffle: {},
  ClickedRepeat: {},
});

type QueueModel = {
  readonly rows: ReadonlyArray<QueueRow>;
  readonly index: number;
  readonly playing: boolean;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
};

const clock = (durationMs: number): string => {
  const total = Math.max(0, Math.round(durationMs / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const queueRows = (tracks: ReadonlyArray<Track>): ReadonlyArray<QueueRow> =>
  tracks.map((track, position) => ({
    position,
    trackId: track.id,
    title: track.title,
    artists: track.artists.map((artist) => artist.name).join(" · "),
    durationMs: track.durationMs,
  }));

const snapshotOf = (state: PlayerState): QueueModel => ({
  rows: queueRows(state.queue),
  index: state.order[state.cursor] ?? -1,
  playing: state.playing,
  shuffle: state.shuffle,
  repeat: state.repeat,
});

const snapshot = (): QueueModel => snapshotOf(player.state());

const sameModel = (before: PlayerState, after: PlayerState): boolean =>
  before.queue === after.queue &&
  before.order === after.order &&
  before.cursor === after.cursor &&
  before.playing === after.playing &&
  before.shuffle === after.shuffle &&
  before.repeat === after.repeat;

const ReadQueueOf = (model: QueueModel) =>
  QueuePageMessage.ReadQueue({
    rows: model.rows,
    index: model.index,
    playing: model.playing,
    shuffle: model.shuffle,
    repeat: model.repeat,
  });

const PlayAt = Command.make(
  "PlayFromQueue",
  { args: { position: Schema.Number } },
  ({ position }) =>
    Effect.sync(() => {
      jumpTo(position);
      return Component.noop;
    }),
);

const RemoveAt = Command.make(
  "RemoveFromQueue",
  { args: { position: Schema.Number } },
  ({ position }) =>
    Effect.sync(() => {
      removeAt(position);
      return Component.noop;
    }),
);

const ClearQueue = Command.make("ClearQueue", {}, () =>
  Effect.sync(() => {
    clearQueue();
    return Component.noop;
  }),
);

const ToggleShuffleMode = Command.make("ToggleQueueShuffle", {}, () =>
  Effect.sync(() => {
    toggleShuffle();
    return Component.noop;
  }),
);

const CycleRepeatMode = Command.make("CycleQueueRepeat", {}, () =>
  Effect.sync(() => {
    cycleRepeat();
    return Component.noop;
  }),
);

const repeatLabel = (mode: RepeatMode): string =>
  mode === "one"
    ? t("player.repeatOne")
    : mode === "all"
      ? t("player.repeatAll")
      : t("player.repeatOff");

const queueChanges = player
  .changes()
  .pipe(Stream.changesWith(sameModel), Stream.map(snapshotOf), Stream.map(ReadQueueOf));

export const QueuePage = Html.component({
  name: "QueuePage",
  model: Schema.Struct({
    rows: Schema.Array(QueueRow),
    index: Schema.Number,
    playing: Schema.Boolean,
    shuffle: Schema.Boolean,
    repeat: Repeat,
  }),
  message: QueuePageMessage,
}).make({
  init: snapshot,
  update: ($, message) =>
    QueuePageMessage.match(message, {
      ReadQueue: ({ rows, index, playing, shuffle, repeat }) => ({
        rows,
        index,
        playing,
        shuffle,
        repeat,
      }),
      ClickedPlay: ({ position }) => $.run(PlayAt.make({ position })),
      ClickedRemove: ({ position }) => $.run(RemoveAt.make({ position })),
      ClickedClear: () => $.run(ClearQueue.make()),
      ClickedShuffle: () => $.run(ToggleShuffleMode.make()),
      ClickedRepeat: () => $.run(CycleRepeatMode.make()),
    }),
  subscriptions: () => [Subscription.make("queue", queueChanges)],
  view: (h, model) =>
    h.section.children(
      h.h1.children(t("nav.queue")),
      h.p.class("sub").children(t("player.shortcuts")),
      h.div.class("queue-toolbar").children(
        h.button
          .attr("type", "button")
          .class("link", model.shuffle && "active")
          .attr("aria-pressed", model.shuffle ? "true" : "false")
          .on("click", QueuePageMessage.ClickedShuffle())
          .children(t("player.shuffle")),
        h.button
          .attr("type", "button")
          .class("link", model.repeat !== "off" && "active")
          .attr("aria-pressed", model.repeat !== "off" ? "true" : "false")
          .on("click", QueuePageMessage.ClickedRepeat())
          .children(repeatLabel(model.repeat)),
        h.button
          .attr("type", "button")
          .class("link")
          .on("click", QueuePageMessage.ClickedClear())
          .children("Vider la file"),
      ),
      model.rows.length === 0
        ? h.p.class("muted").children(t("queue.empty"))
        : h.div.class("panel").children(
            model.rows.map((row) =>
              h.div
                .key(`${row.trackId}:${row.position}`)
                .class("row", row.position === model.index && "selected")
                .children(
                  h.span.class("mono", "muted").children(String(row.position + 1)),
                  h.button
                    .attr("type", "button")
                    .class("title", "row-play")
                    .attr("aria-label", `${t("queue.play")} ${row.title}`)
                    .on("click", QueuePageMessage.ClickedPlay({ position: row.position }))
                    .children(h.span.children(row.title), h.small.children(row.artists)),
                  row.position === model.index
                    ? h.span
                        .class("chip", model.playing && "chip--live")
                        .children(model.playing ? t("queue.nowPlaying") : t("player.pause"))
                    : h.span.attr("hidden", ""),
                  h.span.class("mono", "muted").children(clock(row.durationMs)),
                  h.button
                    .attr("type", "button")
                    .class("link")
                    .on("click", QueuePageMessage.ClickedRemove({ position: row.position }))
                    .children("Retirer"),
                ),
            ),
          ),
    ),
});
