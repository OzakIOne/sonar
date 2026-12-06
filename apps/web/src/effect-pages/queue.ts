import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Queue, Schema, Stream } from "effect";
import { countLabel, formatDuration, formatTotalDuration } from "../lib/format.ts";
import { matchesSearchText } from "../lib/text-filter.ts";
import {
  clearQueue,
  cycleRepeat,
  jumpTo,
  move,
  moveToNext,
  player,
  removeAt,
  restoreQueue,
  snapshotQueue,
  toggleShuffle,
  type PlayerState,
  type RepeatMode,
} from "../lib/player.ts";
import { Toasts } from "../lib/toast.ts";
import { CoverArt } from "./cover-art.ts";

const t = createTranslator("fr");

const Repeat = Schema.Literals(["off", "all", "one"]);

const QueueRow = Schema.Struct({
  key: Schema.String,
  orderIndex: Schema.Number,
  position: Schema.Number,
  trackId: Schema.String,
  title: Schema.String,
  artists: Schema.String,
  albumId: Schema.NullOr(Schema.String),
  albumTitle: Schema.NullOr(Schema.String),
  coverId: Schema.NullOr(Schema.String),
  durationMs: Schema.Number,
});

export type QueueRow = typeof QueueRow.Type;

export const QueuePageMessage = UiSchema.TaggedEnum({
  ReadQueue: {
    rows: Schema.Array(QueueRow),
    cursor: Schema.Number,
    playing: Schema.Boolean,
    shuffle: Schema.Boolean,
    repeat: Repeat,
  },
  ClickedPlay: { position: Schema.Number },
  ClickedMove: {
    from: Schema.Number,
    to: Schema.Number,
    key: Schema.String,
    title: Schema.String,
    keepFocus: Schema.Boolean,
  },
  ClickedPlayNext: { from: Schema.Number, title: Schema.String },
  ClickedRemove: { position: Schema.Number },
  ClickedClear: {},
  ClickedShuffle: {},
  ClickedRepeat: {},
  UpdatedFilter: { filter: Schema.String },
  CompletedFocus: {},
});

interface QueueSnapshot {
  readonly rows: ReadonlyArray<QueueRow>;
  readonly cursor: number;
  readonly playing: boolean;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
}

const icon = <Msg>(h: Html.H<Msg>, paths: ReadonlyArray<string>) =>
  h.svg
    .class("icon")
    .attr("aria-hidden", "true")
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
    .children(paths.map((d) => h.path.attr("d", d)));

const arrowUpIcon = ["m18 15-6-6-6 6"];
const arrowDownIcon = ["m6 9 6 6 6-6"];
const closeIcon = ["m18 6-12 12", "m6 6 12 12"];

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
        albumId: track.albumId ?? null,
        albumTitle: track.albumTitle ?? null,
        coverId: track.coverId,
        durationMs: track.durationMs,
      },
    ];
  });
};

const snapshotOf = (state: PlayerState): QueueSnapshot => ({
  rows: queueRows(state),
  cursor: state.cursor,
  playing: state.playing,
  shuffle: state.shuffle,
  repeat: state.repeat,
});

const sameModel = (before: PlayerState, after: PlayerState): boolean =>
  before.queue === after.queue &&
  before.order === after.order &&
  before.cursor === after.cursor &&
  before.playing === after.playing &&
  before.shuffle === after.shuffle &&
  before.repeat === after.repeat;

const readQueueMessage = (state: QueueSnapshot) =>
  QueuePageMessage.ReadQueue({
    rows: state.rows,
    cursor: state.cursor,
    playing: state.playing,
    shuffle: state.shuffle,
    repeat: state.repeat,
  });

export const PlayFromQueue = Command.make(
  "PlayFromQueue",
  { args: { position: Schema.Number } },
  ({ position }) =>
    Effect.sync(() => {
      jumpTo(position);
      return Component.noop;
    }),
);

export const MoveInQueue = Command.make(
  "MoveInQueue",
  { args: { from: Schema.Number, to: Schema.Number } },
  ({ from, to }) =>
    Effect.sync(() => {
      move(from, to);
      return Component.noop;
    }),
);

export const MoveToNextInQueue = Command.make(
  "MoveToNextInQueue",
  { args: { from: Schema.Number } },
  ({ from }) =>
    Effect.sync(() => {
      moveToNext(from);
      return Component.noop;
    }),
);

export const RemoveFromQueue = Command.make(
  "RemoveFromQueue",
  { args: { position: Schema.Number } },
  ({ position }) =>
    Effect.sync(() => {
      removeAt(position);
      return Component.noop;
    }),
);

export const ClearQueue = Command.make("ClearQueue", {}, () =>
  Effect.gen(function* () {
    const snapshot = snapshotQueue();
    clearQueue();
    if (snapshot.queue.length === 0) return Component.noop;
    const toasts = yield* Effect.serviceOption(Toasts);
    if (Option.isSome(toasts)) {
      yield* toasts.value.show({
        message: t("queue.cleared"),
        tone: "neutral",
        action: {
          label: t("queue.undo"),
          onAction: Effect.sync(() => {
            restoreQueue(snapshot);
          }),
        },
      });
    }
    return Component.noop;
  }),
);

const ToggleQueueShuffle = Command.make("ToggleQueueShuffle", {}, () =>
  Effect.sync(() => {
    toggleShuffle();
    return Component.noop;
  }),
);

const CycleQueueRepeat = Command.make("CycleQueueRepeat", {}, () =>
  Effect.sync(() => {
    cycleRepeat();
    return Component.noop;
  }),
);

export const FocusQueueRow = Mount.make(
  "FocusQueueRow",
  { args: { orderIndex: Schema.Number } },
  (element: HTMLElement) =>
    Effect.sync(() => {
      element.focus();
      return QueuePageMessage.CompletedFocus();
    }),
);

const queueRowElement = (target: EventTarget | null): HTMLElement | null => {
  if (!(target instanceof HTMLElement)) return null;
  const row = target.closest("[data-queue-order]");
  return row instanceof HTMLElement ? row : null;
};

export const WatchQueueDrag = Mount.makeStream("WatchQueueDrag", {}, (container: HTMLElement) =>
  Stream.callback<typeof QueuePageMessage.Type>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let dragged: {
          readonly from: number;
          readonly key: string;
          readonly title: string;
          readonly element: HTMLElement;
        } | null = null;
        let hovered: HTMLElement | null = null;

        const clearHovered = (): void => {
          if (hovered !== null) {
            hovered.removeAttribute("data-drag-over");
            hovered = null;
          }
        };

        const clearDragged = (): void => {
          clearHovered();
          if (dragged !== null) {
            dragged.element.removeAttribute("data-dragging");
            dragged = null;
          }
        };

        const onDragStart = (event: DragEvent): void => {
          const row = queueRowElement(event.target);
          if (row === null) return;
          const from = Number(row.getAttribute("data-queue-order"));
          const key = row.getAttribute("data-queue-key") ?? "";
          const title = row.getAttribute("data-queue-title") ?? "";
          if (!Number.isInteger(from)) return;
          dragged = { from, key, title, element: row };
          row.setAttribute("data-dragging", "true");
          if (event.dataTransfer !== null) {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", String(from));
          }
        };

        const onDragOver = (event: DragEvent): void => {
          if (dragged === null) return;
          const row = queueRowElement(event.target);
          if (row === null) return;
          event.preventDefault();
          if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "move";
          if (hovered !== row) {
            clearHovered();
            hovered = row;
            row.setAttribute("data-drag-over", "true");
          }
        };

        const onDragLeave = (event: DragEvent): void => {
          if (
            hovered !== null &&
            (!(event.relatedTarget instanceof Node) || !hovered.contains(event.relatedTarget))
          ) {
            clearHovered();
          }
        };

        const onDrop = (event: DragEvent): void => {
          const current = dragged;
          if (current === null) return;
          const row = queueRowElement(event.target);
          clearDragged();
          if (row === null) return;
          event.preventDefault();
          const to = Number(row.getAttribute("data-queue-order"));
          if (!Number.isInteger(to) || to === current.from) return;
          Queue.offerUnsafe(
            queue,
            QueuePageMessage.ClickedMove({
              from: current.from,
              to,
              key: current.key,
              title: current.title,
              keepFocus: false,
            }),
          );
        };

        container.addEventListener("dragstart", onDragStart);
        container.addEventListener("dragover", onDragOver);
        container.addEventListener("dragleave", onDragLeave);
        container.addEventListener("drop", onDrop);
        container.addEventListener("dragend", clearDragged);
        return () => {
          clearDragged();
          container.removeEventListener("dragstart", onDragStart);
          container.removeEventListener("dragover", onDragOver);
          container.removeEventListener("dragleave", onDragLeave);
          container.removeEventListener("drop", onDrop);
          container.removeEventListener("dragend", clearDragged);
        };
      }),
      (remove) => Effect.sync(remove),
    ),
  ),
);

const repeatLabel = (mode: RepeatMode): string =>
  mode === "one"
    ? t("player.repeatOne")
    : mode === "all"
      ? t("player.repeatAll")
      : t("player.repeatOff");

const queueChanges = player
  .changes()
  .pipe(Stream.changesWith(sameModel), Stream.map(snapshotOf), Stream.map(readQueueMessage));

const coverOf = <Msg>(h: Html.H<Msg>, row: QueueRow) =>
  CoverArt(h, {
    kind: "album",
    id: row.albumId ?? row.trackId,
    coverId: row.coverId,
    title: row.albumTitle ?? row.title,
    size: "sm",
  });

const FocusTarget = Schema.NullOr(
  Schema.Struct({
    key: Schema.String,
    orderIndex: Schema.Number,
  }),
);

export const QueuePage = Html.component({
  name: "QueuePage",
  restore: (model) => ({ ...model, announcement: "", focusTarget: null }),
  model: Schema.Struct({
    rows: Schema.Array(QueueRow),
    cursor: Schema.Number,
    playing: Schema.Boolean,
    shuffle: Schema.Boolean,
    repeat: Repeat,
    announcement: Schema.String,
    focusTarget: FocusTarget,
    filter: Schema.String,
  }),
  message: QueuePageMessage,
}).make({
  init: () => ({
    ...snapshotOf(player.state()),
    announcement: "",
    focusTarget: null,
    filter: "",
  }),
  update: ($, message) =>
    QueuePageMessage.match(message, {
      ReadQueue: ({ rows, cursor, playing, shuffle, repeat }) =>
        $.evolve({ rows, cursor, playing, shuffle, repeat }),
      ClickedPlay: ({ position }) => $.run(PlayFromQueue.make({ position })),
      ClickedMove: ({ from, to, key, title, keepFocus }) => {
        const minIndex = $.model.cursor + 1;
        const maxIndex = $.model.rows.length - 1;
        if (from === to || from < minIndex || to < minIndex || from > maxIndex || to > maxIndex) {
          return $.model;
        }
        return $.evolve({
          announcement: t("queue.moved", { title, index: to - $.model.cursor }),
          focusTarget: keepFocus ? { key, orderIndex: to } : null,
        }).run(MoveInQueue.make({ from, to }));
      },
      ClickedPlayNext: ({ from, title }) => {
        if (from === $.model.cursor || from < 0 || from >= $.model.rows.length) return $.model;
        return $.evolve({
          announcement: t("queue.moved", { title, index: 1 }),
          focusTarget: null,
        }).run(MoveToNextInQueue.make({ from }));
      },
      ClickedRemove: ({ position }) => $.run(RemoveFromQueue.make({ position })),
      ClickedClear: () =>
        $.evolve({ announcement: "", focusTarget: null, filter: "" }).run(ClearQueue.make()),
      ClickedShuffle: () => $.run(ToggleQueueShuffle.make()),
      ClickedRepeat: () => $.run(CycleQueueRepeat.make()),
      UpdatedFilter: ({ filter }) => $.evolve({ filter }),
      CompletedFocus: () => $.evolve({ focusTarget: null }),
    }),
  subscriptions: () => [Subscription.make("queue", queueChanges)],
  view: (h, model) => {
    const totalSeconds =
      model.rows.reduce((total, row) => total + Math.max(0, row.durationMs), 0) / 1000;
    const current = model.cursor >= 0 ? (model.rows[model.cursor] ?? null) : null;
    const matchesRow = (row: QueueRow): boolean =>
      matchesSearchText(`${row.title} ${row.artists} ${row.albumTitle ?? ""}`, model.filter);
    const upNext = (model.cursor >= 0 ? model.rows.slice(model.cursor + 1) : model.rows).filter(
      matchesRow,
    );
    const history = (model.cursor > 0 ? model.rows.slice(0, model.cursor) : []).filter(matchesRow);
    const filterActive = model.filter.trim().length > 0;

    const playButton = (row: QueueRow) =>
      h.button
        .attr("type", "button")
        .class("title", "row-play")
        .attr("aria-label", t("queue.playTrack", { title: row.title }))
        .on("click", QueuePageMessage.ClickedPlay({ position: row.position }))
        .children(
          h.span.class("queue-row-title").children(row.title),
          h.small.children(row.artists),
        );

    const removeButton = (row: QueueRow) =>
      h.button
        .attr("type", "button")
        .class("btn", "btn-ghost", "btn-icon", "btn-sm", "queue-action-remove")
        .attr("aria-label", t("queue.remove", { title: row.title }))
        .attr("title", t("queue.remove", { title: row.title }))
        .on("click", QueuePageMessage.ClickedRemove({ position: row.position }))
        .children(icon(h, closeIcon));

    const playNextButton = (row: QueueRow) =>
      h.button
        .attr("type", "button")
        .class("btn", "btn-ghost", "btn-sm", "queue-play-next")
        .attr("aria-label", t("queue.playNextLabel", { title: row.title }))
        .on("click", QueuePageMessage.ClickedPlayNext({ from: row.orderIndex, title: row.title }))
        .children(t("queue.playNext"));

    return h.section.class("queue-page").children(
      h.span
        .class("visually-hidden")
        .attr("role", "status")
        .attr("aria-live", "polite")
        .children(model.announcement),
      h.header.class("page-head").children(
        h.div.children(
          h.h1.children(t("nav.queue")),
          model.rows.length > 0 &&
            h.p.children(
              `${countLabel({ count: model.rows.length, noun: "tracks" })} · ${formatTotalDuration(totalSeconds)}`,
            ),
        ),
        model.rows.length > 0 &&
          h.div.class("page-actions").children(
            h.button
              .attr("type", "button")
              .class("btn", "btn-secondary", "btn-sm", model.shuffle && "queue-toggle--active")
              .attr("aria-pressed", model.shuffle ? "true" : "false")
              .on("click", QueuePageMessage.ClickedShuffle())
              .children(t("player.shuffle")),
            h.button
              .attr("type", "button")
              .class(
                "btn",
                "btn-secondary",
                "btn-sm",
                model.repeat !== "off" && "queue-toggle--active",
              )
              .attr("aria-pressed", model.repeat !== "off" ? "true" : "false")
              .on("click", QueuePageMessage.ClickedRepeat())
              .children(repeatLabel(model.repeat)),
            h.button
              .attr("type", "button")
              .class("btn", "btn-ghost", "btn-sm")
              .on("click", QueuePageMessage.ClickedClear())
              .children(t("queue.clear")),
          ),
      ),
      model.rows.length === 0
        ? h.div
            .class("empty-state")
            .children(
              h.h2.children(t("queue.emptyTitle")),
              h.p.children(t("queue.emptyHint")),
              h.a
                .class("btn", "btn-primary")
                .attr("href", "/library")
                .children(t("queue.emptyAction")),
            )
        : [
            h.div
              .key("queue-filter")
              .class("inline-form catalogue-toolbar")
              .children(
                h.input
                  .class("input")
                  .attrs({
                    type: "search",
                    placeholder: t("queue.filterPlaceholder"),
                    "aria-label": t("queue.filterPlaceholder"),
                  })
                  .value(model.filter)
                  .on("input", ({ value }) => QueuePageMessage.UpdatedFilter({ filter: value })),
              ),
            filterActive &&
              upNext.length === 0 &&
              history.length === 0 &&
              (current === null || !matchesRow(current)) &&
              h.p.key("queue-filter-empty").class("muted").children(t("queue.filterEmpty")),
            current !== null &&
              h.section
                .key("current")
                .class("queue-section")
                .attr("aria-labelledby", "queue-current-heading")
                .children(
                  h.h2
                    .class("queue-section-title")
                    .attr("id", "queue-current-heading")
                    .children(t("queue.current")),
                  h.div
                    .class("queue-list")
                    .attr("role", "list")
                    .children(
                      h.div
                        .key(current.key)
                        .class("row", "queue-row", "queue-row--current", "selected")
                        .attr("role", "listitem")
                        .attr("aria-current", "true")
                        .children(
                          coverOf(h, current),
                          playButton(current),
                          h.span
                            .class("chip", "queue-status", model.playing && "chip--live")
                            .children(
                              h.span
                                .class("eq")
                                .attrs({
                                  "data-playing": model.playing ? "true" : "false",
                                  "aria-hidden": "true",
                                })
                                .children(h.i(), h.i(), h.i()),
                              model.playing ? t("queue.nowPlaying") : t("queue.paused"),
                            ),
                          h.span
                            .class("mono", "muted", "queue-duration")
                            .children(formatDuration(current.durationMs / 1000)),
                          h.div.class("queue-row-actions").children(removeButton(current)),
                        ),
                    ),
                ),
            upNext.length > 0 &&
              h.section
                .key("up-next")
                .class("queue-section")
                .attr("aria-labelledby", "queue-upnext-heading")
                .children(
                  h.h2
                    .class("queue-section-title")
                    .attr("id", "queue-upnext-heading")
                    .children(t("queue.upNext", { count: upNext.length })),
                  h.div
                    .class("queue-list")
                    .attr("role", "list")
                    .onMount(WatchQueueDrag({}))
                    .children(
                      upNext.map((row, index) => {
                        const canMoveUp = row.orderIndex > model.cursor + 1;
                        const canMoveDown = row.orderIndex < model.rows.length - 1;
                        const rowBase = h.div
                          .key(row.key)
                          .class("row", "queue-row")
                          .attr("role", "listitem")
                          .attr("tabindex", "0")
                          .attrs({
                            draggable: "true",
                            "data-queue-order": String(row.orderIndex),
                            "data-queue-key": row.key,
                            "data-queue-title": row.title,
                          })
                          .on(
                            "keydown",
                            ({ key, alt, ctrl, meta, shift }) => {
                              if (!alt || ctrl || meta || shift) return undefined;
                              if (key === "ArrowUp") {
                                return QueuePageMessage.ClickedMove({
                                  from: row.orderIndex,
                                  to: row.orderIndex - 1,
                                  key: row.key,
                                  title: row.title,
                                  keepFocus: true,
                                });
                              }
                              if (key === "ArrowDown") {
                                return QueuePageMessage.ClickedMove({
                                  from: row.orderIndex,
                                  to: row.orderIndex + 1,
                                  key: row.key,
                                  title: row.title,
                                  keepFocus: true,
                                });
                              }
                              return undefined;
                            },
                            { preventDefault: true },
                          );
                        const element =
                          model.focusTarget !== null &&
                          model.focusTarget.key === row.key &&
                          model.focusTarget.orderIndex === row.orderIndex
                            ? rowBase.onMount(FocusQueueRow({ orderIndex: row.orderIndex }))
                            : rowBase;
                        return element.children(
                          h.span.class("mono", "muted", "queue-index").children(String(index + 1)),
                          coverOf(h, row),
                          playButton(row),
                          h.span
                            .class("mono", "muted", "queue-duration")
                            .children(formatDuration(row.durationMs / 1000)),
                          h.div.class("queue-row-actions").children(
                            canMoveUp && playNextButton(row),
                            h.button
                              .attr("type", "button")
                              .class("btn", "btn-ghost", "btn-icon", "btn-sm")
                              .disabled(!canMoveUp)
                              .attr("aria-label", t("queue.moveUp", { title: row.title }))
                              .attr("title", t("queue.moveUp", { title: row.title }))
                              .on(
                                "click",
                                QueuePageMessage.ClickedMove({
                                  from: row.orderIndex,
                                  to: row.orderIndex - 1,
                                  key: row.key,
                                  title: row.title,
                                  keepFocus: false,
                                }),
                              )
                              .children(icon(h, arrowUpIcon)),
                            h.button
                              .attr("type", "button")
                              .class("btn", "btn-ghost", "btn-icon", "btn-sm")
                              .disabled(!canMoveDown)
                              .attr("aria-label", t("queue.moveDown", { title: row.title }))
                              .attr("title", t("queue.moveDown", { title: row.title }))
                              .on(
                                "click",
                                QueuePageMessage.ClickedMove({
                                  from: row.orderIndex,
                                  to: row.orderIndex + 1,
                                  key: row.key,
                                  title: row.title,
                                  keepFocus: false,
                                }),
                              )
                              .children(icon(h, arrowDownIcon)),
                            removeButton(row),
                          ),
                        );
                      }),
                    ),
                ),
            history.length > 0 &&
              h.section
                .key("history")
                .class("queue-section", "queue-section--history")
                .attr("aria-labelledby", "queue-history-heading")
                .children(
                  h.h2
                    .class("queue-section-title")
                    .attr("id", "queue-history-heading")
                    .children(t("queue.history")),
                  h.div
                    .class("queue-list")
                    .attr("role", "list")
                    .children(
                      history.map((row) =>
                        h.div
                          .key(row.key)
                          .class("row", "queue-row", "queue-row--history")
                          .attr("role", "listitem")
                          .children(
                            coverOf(h, row),
                            playButton(row),
                            h.span
                              .class("mono", "muted", "queue-duration")
                              .children(formatDuration(row.durationMs / 1000)),
                            h.div
                              .class("queue-row-actions")
                              .children(playNextButton(row), removeButton(row)),
                          ),
                      ),
                    ),
                ),
          ],
    );
  },
});
