import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema, Stream } from "effect";
import { h } from "sigil/dom";
import { valueMachine, useMachine } from "sigil/machine";
import { For, component } from "sigil/render";
import { computed, fromStream, watch } from "sigil/signal";
import { libraryRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { countLabel, formatDuration, formatTotalDuration } from "../lib/format.ts";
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
import { matchesSearchText } from "../lib/text-filter.ts";
import { Toasts } from "../lib/toast.ts";
import { CoverArt } from "./cover-art.ts";
import { SvgIcon, ui } from "./page-kit.ts";

const t = createTranslator("fr");

const arrowUpIcon = ["m18 15-6-6-6 6"];
const arrowDownIcon = ["m6 9 6 6 6-6"];
const closeIcon = ["m18 6-12 12", "m6 6 12 12"];

const styles = {
  section: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  sectionTitle: css.class({
    margin: "0",
    fontSize: "sm",
    fontWeight: "semibold",
    color: "fgMuted",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
  }),
  list: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "sm",
    backgroundColor: "surface1",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    _hover: { backgroundColor: "surface2" },
  }),
  rowCurrent: css.class({
    borderColor: "accentMuted",
    backgroundColor: "accentSoft",
  }),
  rowHistory: css.class({
    opacity: 0.7,
  }),
  playBtn: css.class({
    flex: "1",
    minWidth: "0",
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: "0.5",
    backgroundColor: "transparent",
    borderWidth: "0",
    padding: "0",
    textAlign: "left",
    cursor: "pointer",
  }),
  rowTitle: css.class({
    fontSize: "sm",
    fontWeight: "medium",
    color: "fg",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "full",
  }),
  rowArtists: css.class({
    fontSize: "xs",
    color: "fgMuted",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "full",
  }),
  mono: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    color: "fgMuted",
    flexShrink: 0,
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1",
    flexShrink: 0,
  }),
  toggleActive: css.class({
    borderColor: "accent",
    color: "accent",
    backgroundColor: "accentSoft",
  }),
  visuallyHidden: css.class({
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  }),
};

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

interface QueueSnapshot {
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

const repeatLabel = (mode: RepeatMode): string =>
  mode === "one"
    ? t("player.repeatOne")
    : mode === "all"
      ? t("player.repeatAll")
      : t("player.repeatOff");

const FocusTarget = Schema.NullOr(
  Schema.Struct({
    key: Schema.String,
    orderIndex: Schema.Number,
  }),
);

const QueueUiState = Schema.Struct({
  filter: Schema.String,
  announcement: Schema.String,
  focusTarget: FocusTarget,
  draggingIndex: Schema.NullOr(Schema.Number),
});

const queueUiMachine = valueMachine({
  name: "queue-page",
  schema: QueueUiState,
  initial: () => ({
    filter: "",
    announcement: "",
    focusTarget: null,
    draggingIndex: null,
  }),
  events: {
    SetFilter: { filter: Schema.String },
    Announce: { announcement: Schema.String, focusTarget: FocusTarget },
    ClearFocus: {},
    Reset: {},
    StartDrag: { index: Schema.Number },
    EndDrag: {},
  },
  on: {
    SetFilter: (state, { filter }) => ({ ...state, filter }),
    Announce: (state, { announcement, focusTarget }) => ({
      ...state,
      announcement,
      focusTarget,
    }),
    ClearFocus: (state) => ({ ...state, focusTarget: null }),
    Reset: () => ({ filter: "", announcement: "", focusTarget: null, draggingIndex: null }),
    StartDrag: (state, { index }) => ({ ...state, draggingIndex: index }),
    EndDrag: (state) => ({ ...state, draggingIndex: null }),
  },
});

const coverOf = (row: QueueRow) =>
  CoverArt({
    kind: "album",
    id: row.albumId ?? row.trackId,
    coverId: row.coverId,
    title: row.albumTitle ?? row.title,
    size: "sm",
  });

export const QueuePage = component(() =>
  Effect.gen(function* () {
    const snapshot = yield* fromStream(
      player.changes().pipe(Stream.changesWith(sameModel), Stream.map(snapshotOf)),
      snapshotOf(player.state()),
    );
    const uiState = yield* useMachine(queueUiMachine);
    const toasts = yield* Effect.serviceOption(Toasts);
    const run = yield* FiberSet.makeRuntime();

    const rowElements = new Map<string, HTMLDivElement>();

    watch(() => {
      const target = uiState.value().focusTarget;
      const rows = snapshot().rows;
      if (target === null) return;
      const matchingRow = rows.find(
        (row) => row.key === target.key && row.orderIndex === target.orderIndex,
      );
      if (matchingRow === undefined) return;
      const element = rowElements.get(target.key);
      if (element !== undefined) {
        element.focus();
        uiState.send.ClearFocus();
      }
    });

    const filter = uiState.select((state) => state.filter);
    const filterActive = computed(() => filter().trim().length > 0);
    const totalSeconds = computed(
      () => snapshot().rows.reduce((total, row) => total + Math.max(0, row.durationMs), 0) / 1000,
    );
    const currentRow = computed(() => {
      const current = snapshot();
      return current.cursor >= 0 ? (current.rows[current.cursor] ?? null) : null;
    });

    const matchesRow = (row: QueueRow): boolean =>
      matchesSearchText(`${row.title} ${row.artists} ${row.albumTitle ?? ""}`, filter());

    const upNext = computed(() => {
      const current = snapshot();
      const slice = current.cursor >= 0 ? current.rows.slice(current.cursor + 1) : current.rows;
      return slice.filter(matchesRow);
    });

    const history = computed(() => {
      const current = snapshot();
      const slice = current.cursor > 0 ? current.rows.slice(0, current.cursor) : [];
      return slice.filter(matchesRow);
    });

    const handleMove = (options: {
      readonly from: number;
      readonly to: number;
      readonly key: string;
      readonly title: string;
      readonly keepFocus: boolean;
    }) => {
      const current = snapshot();
      const minIndex = current.cursor + 1;
      const maxIndex = current.rows.length - 1;
      if (
        options.from === options.to ||
        options.from < minIndex ||
        options.to < minIndex ||
        options.from > maxIndex ||
        options.to > maxIndex
      ) {
        return;
      }
      uiState.send.Announce({
        announcement: t("queue.moved", {
          title: options.title,
          index: options.to - current.cursor,
        }),
        focusTarget: options.keepFocus ? { key: options.key, orderIndex: options.to } : null,
      });
      move(options.from, options.to);
    };

    const handlePlayNext = (from: number, title: string) => {
      const current = snapshot();
      if (from === current.cursor || from < 0 || from >= current.rows.length) return;
      uiState.send.Announce({
        announcement: t("queue.moved", { title, index: 1 }),
        focusTarget: null,
      });
      moveToNext(from);
    };

    const handleClear = () => {
      const saved = snapshotQueue();
      uiState.send.Reset();
      clearQueue();
      if (saved.queue.length === 0) return;
      if (Option.isSome(toasts)) {
        void run(
          toasts.value.show({
            message: t("queue.cleared"),
            tone: "neutral",
            action: {
              label: t("queue.undo"),
              onAction: Effect.sync(() => {
                restoreQueue(saved);
              }),
            },
          }),
        );
      }
    };

    const playButton = (row: QueueRow) =>
      h.button(
        {
          type: "button",
          class: `title row-play ${styles.playBtn}`,
          "aria-label": t("queue.playTrack", { title: row.title }),
          onClick: () => {
            jumpTo(row.position);
          },
        },
        h.span({ class: `queue-row-title ${styles.rowTitle}` }, row.title),
        h.small({ class: styles.rowArtists }, row.artists),
      );

    const removeButton = (row: QueueRow) =>
      h.button(
        {
          type: "button",
          class: `btn btn-ghost btn-icon btn-sm queue-action-remove ${ui.btn} ${ui.btnGhost} ${ui.btnIcon} ${ui.btnSm}`,
          "aria-label": t("queue.remove", { title: row.title }),
          title: t("queue.remove", { title: row.title }),
          onClick: () => {
            removeAt(row.position);
          },
        },
        SvgIcon(closeIcon),
      );

    const playNextButton = (row: QueueRow) =>
      h.button(
        {
          type: "button",
          class: `btn btn-ghost btn-sm queue-play-next ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
          "aria-label": t("queue.playNextLabel", { title: row.title }),
          onClick: () => handlePlayNext(row.orderIndex, row.title),
        },
        t("queue.playNext"),
      );

    return h.section(
      { class: `queue-page ${ui.page}` },
      h.span(
        {
          class: `visually-hidden ${styles.visuallyHidden}`,
          role: "status",
          "aria-live": "polite",
        },
        () => uiState.value().announcement,
      ),
      h.header(
        { class: `page-head ${ui.pageHead}` },
        h.div(h.h1({ class: ui.pageTitle }, t("nav.queue")), () =>
          snapshot().rows.length > 0
            ? h.p(
                { class: ui.pageMeta },
                `${countLabel({ count: snapshot().rows.length, noun: "tracks" })} · ${formatTotalDuration(totalSeconds())}`,
              )
            : null,
        ),
        () =>
          snapshot().rows.length > 0
            ? h.div(
                { class: `page-actions ${ui.pageActions}` },
                h.button(
                  {
                    type: "button",
                    class: [
                      `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                      () => snapshot().shuffle && `queue-toggle--active ${styles.toggleActive}`,
                    ],
                    "aria-pressed": () => (snapshot().shuffle ? "true" : "false"),
                    onClick: () => {
                      toggleShuffle();
                    },
                  },
                  t("player.shuffle"),
                ),
                h.button(
                  {
                    type: "button",
                    class: [
                      `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                      () =>
                        snapshot().repeat !== "off" &&
                        `queue-toggle--active ${styles.toggleActive}`,
                    ],
                    "aria-pressed": () => (snapshot().repeat !== "off" ? "true" : "false"),
                    onClick: () => {
                      cycleRepeat();
                    },
                  },
                  () => repeatLabel(snapshot().repeat),
                ),
                h.button(
                  {
                    type: "button",
                    class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                    onClick: handleClear,
                  },
                  t("queue.clear"),
                ),
              )
            : null,
      ),
      () =>
        snapshot().rows.length === 0
          ? h.div(
              { class: `empty-state ${ui.emptyState}` },
              h.h2(t("queue.emptyTitle")),
              h.p(t("queue.emptyHint")),
              h.a(
                {
                  class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                  href: libraryRoute.href(),
                },
                t("queue.emptyAction"),
              ),
            )
          : h.div(
              { class: ui.stack },
              h.div(
                { class: "inline-form catalogue-toolbar" },
                h.input({
                  class: `input ${ui.input}`,
                  type: "search",
                  placeholder: t("queue.filterPlaceholder"),
                  "aria-label": t("queue.filterPlaceholder"),
                  value: filter,
                  onInput: (event) => {
                    uiState.send.SetFilter({ filter: event.currentTarget.value });
                  },
                }),
              ),
              () => {
                const current = currentRow();
                if (
                  filterActive() &&
                  upNext().length === 0 &&
                  history().length === 0 &&
                  (current === null || !matchesRow(current))
                ) {
                  return h.p({ class: `muted ${ui.muted}` }, t("queue.filterEmpty"));
                }
                return null;
              },
              () => {
                const current = currentRow();
                if (current === null) return null;
                return h.section(
                  {
                    class: `queue-section ${styles.section}`,
                    "aria-labelledby": "queue-current-heading",
                  },
                  h.h2(
                    {
                      class: `queue-section-title ${styles.sectionTitle}`,
                      id: "queue-current-heading",
                    },
                    t("queue.current"),
                  ),
                  h.div(
                    { class: `queue-list ${styles.list}`, role: "list" },
                    h.div(
                      {
                        class: `row queue-row queue-row--current selected ${styles.row} ${styles.rowCurrent}`,
                        role: "listitem",
                        "aria-current": "true",
                      },
                      coverOf(current),
                      playButton(current),
                      h.span(
                        {
                          class: [
                            `chip queue-status ${ui.badge}`,
                            () => snapshot().playing && "chip--live",
                          ],
                        },
                        h.span(
                          {
                            class: "eq",
                            "data-playing": () => (snapshot().playing ? "true" : "false"),
                            "aria-hidden": "true",
                          },
                          h.i(),
                          h.i(),
                          h.i(),
                        ),
                        () => (snapshot().playing ? t("queue.nowPlaying") : t("queue.paused")),
                      ),
                      h.span(
                        { class: `mono muted queue-duration ${styles.mono}` },
                        formatDuration(current.durationMs / 1000),
                      ),
                      h.div(
                        { class: `queue-row-actions ${styles.actions}` },
                        removeButton(current),
                      ),
                    ),
                  ),
                );
              },
              () => {
                const rows = upNext();
                if (rows.length === 0) return null;
                return h.section(
                  {
                    class: `queue-section ${styles.section}`,
                    "aria-labelledby": "queue-upnext-heading",
                  },
                  h.h2(
                    {
                      class: `queue-section-title ${styles.sectionTitle}`,
                      id: "queue-upnext-heading",
                    },
                    () => t("queue.upNext", { count: upNext().length }),
                  ),
                  h.div(
                    { class: `queue-list ${styles.list}`, role: "list" },
                    For({
                      each: upNext,
                      key: (row) => row.key,
                      children: (row, index) => {
                        const canMoveUp = () => row.orderIndex > snapshot().cursor + 1;
                        const canMoveDown = () => row.orderIndex < snapshot().rows.length - 1;
                        return h.el(
                          "div",
                          {
                            class: `row queue-row ${styles.row}`,
                            role: "listitem",
                            tabindex: "0",
                            draggable: () => (filterActive() ? "false" : "true"),
                            "data-queue-order": String(row.orderIndex),
                            "data-queue-key": row.key,
                            "data-queue-title": row.title,
                            ref: (el: HTMLDivElement) => {
                              rowElements.set(row.key, el);
                            },
                            onDragStart: () => {
                              if (!filterActive()) {
                                uiState.send.StartDrag({ index: row.orderIndex });
                              }
                            },
                            onDragOver: (event: DragEvent) => {
                              if (!filterActive()) event.preventDefault();
                            },
                            onDrop: (event: DragEvent) => {
                              event.preventDefault();
                              const from = uiState.value().draggingIndex;
                              uiState.send.EndDrag();
                              if (from !== null && from !== row.orderIndex) {
                                handleMove({
                                  from,
                                  to: row.orderIndex,
                                  key: row.key,
                                  title: row.title,
                                  keepFocus: false,
                                });
                              }
                            },
                            onDragEnd: () => {
                              uiState.send.EndDrag();
                            },
                            onKeyDown: (event: KeyboardEvent) => {
                              if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
                                return;
                              if (event.key === "ArrowUp") {
                                event.preventDefault();
                                handleMove({
                                  from: row.orderIndex,
                                  to: row.orderIndex - 1,
                                  key: row.key,
                                  title: row.title,
                                  keepFocus: true,
                                });
                              } else if (event.key === "ArrowDown") {
                                event.preventDefault();
                                handleMove({
                                  from: row.orderIndex,
                                  to: row.orderIndex + 1,
                                  key: row.key,
                                  title: row.title,
                                  keepFocus: true,
                                });
                              }
                            },
                          },
                          h.span({ class: `mono muted queue-index ${styles.mono}` }, () =>
                            String(index() + 1),
                          ),
                          coverOf(row),
                          playButton(row),
                          h.span(
                            { class: `mono muted queue-duration ${styles.mono}` },
                            formatDuration(row.durationMs / 1000),
                          ),
                          h.div(
                            { class: `queue-row-actions ${styles.actions}` },
                            () => (canMoveUp() ? playNextButton(row) : null),
                            h.button(
                              {
                                type: "button",
                                class: `btn btn-ghost btn-icon btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnIcon} ${ui.btnSm}`,
                                disabled: () => !canMoveUp(),
                                "aria-label": t("queue.moveUp", { title: row.title }),
                                title: t("queue.moveUp", { title: row.title }),
                                onClick: () =>
                                  handleMove({
                                    from: row.orderIndex,
                                    to: row.orderIndex - 1,
                                    key: row.key,
                                    title: row.title,
                                    keepFocus: false,
                                  }),
                              },
                              SvgIcon(arrowUpIcon),
                            ),
                            h.button(
                              {
                                type: "button",
                                class: `btn btn-ghost btn-icon btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnIcon} ${ui.btnSm}`,
                                disabled: () => !canMoveDown(),
                                "aria-label": t("queue.moveDown", { title: row.title }),
                                title: t("queue.moveDown", { title: row.title }),
                                onClick: () =>
                                  handleMove({
                                    from: row.orderIndex,
                                    to: row.orderIndex + 1,
                                    key: row.key,
                                    title: row.title,
                                    keepFocus: false,
                                  }),
                              },
                              SvgIcon(arrowDownIcon),
                            ),
                            removeButton(row),
                          ),
                        );
                      },
                    }),
                  ),
                );
              },
              () => {
                if (history().length === 0) return null;
                return h.section(
                  {
                    class: `queue-section queue-section--history ${styles.section}`,
                    "aria-labelledby": "queue-history-heading",
                  },
                  h.h2(
                    {
                      class: `queue-section-title ${styles.sectionTitle}`,
                      id: "queue-history-heading",
                    },
                    t("queue.history"),
                  ),
                  h.div(
                    { class: `queue-list ${styles.list}`, role: "list" },
                    For({
                      each: history,
                      key: (row) => row.key,
                      children: (row) =>
                        h.div(
                          {
                            class: `row queue-row queue-row--history ${styles.row} ${styles.rowHistory}`,
                            role: "listitem",
                          },
                          coverOf(row),
                          playButton(row),
                          h.span(
                            { class: `mono muted queue-duration ${styles.mono}` },
                            formatDuration(row.durationMs / 1000),
                          ),
                          h.div(
                            { class: `queue-row-actions ${styles.actions}` },
                            playNextButton(row),
                            removeButton(row),
                          ),
                        ),
                    }),
                  ),
                );
              },
            ),
    );
  }),
);
