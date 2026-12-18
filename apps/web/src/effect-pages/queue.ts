import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Predicate, Stream } from "effect";
import { h } from "sigil/dom";
import { useMachine } from "sigil/machine";
import { For, component } from "sigil/render";
import { computed, fromStream, watch } from "sigil/signal";
import { libraryRoute } from "../app-route.ts";
import { countLabel, formatDuration, formatTotalDuration, plural } from "../lib/format.ts";
import {
  clearQueue,
  cycleRepeat,
  jumpTo,
  move,
  moveBlock,
  moveToNext,
  player,
  removeAt,
  removeMany,
  restoreQueue,
  snapshotQueue,
  toggleShuffle,
  type RepeatMode,
} from "../lib/player.ts";
import { matchesSearchText } from "../lib/text-filter.ts";
import { Toasts } from "../lib/toast.ts";
import { CoverArt } from "./cover-art.ts";
import { SvgIcon, ui } from "./page-kit.ts";
import { measureRows, previewOffsets, type RowMetric } from "./queue-drag.ts";
import { QueueSelectionBar, showDragGhost, toggledSelection } from "./queue-selection.ts";
import { queueUiMachine, sameModel, snapshotOf, type QueueRow } from "./queue-state.ts";
import { queueStyles as styles } from "./queue-styles.ts";

const t = createTranslator("fr");

const arrowUpIcon = ["m18 15-6-6-6 6"];
const arrowDownIcon = ["m6 9 6 6 6-6"];
const closeIcon = ["m18 6-12 12", "m6 6 12 12"];

const repeatLabel = (mode: RepeatMode): string =>
  mode === "one"
    ? t("player.repeatOne")
    : mode === "all"
      ? t("player.repeatAll")
      : t("player.repeatOff");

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

    const selection = computed(() => {
      const chosen = new Set(uiState.value().selected);
      return upNext().filter((row) => chosen.has(row.key));
    });
    const isSelected = (key: string): boolean => uiState.value().selected.includes(key);
    const clearSelection = () => uiState.send.Select({ selected: [], anchor: null });

    const selectRow = (row: QueueRow, extend: boolean) => {
      uiState.send.Select(
        toggledSelection({
          visibleKeys: upNext().map((visible) => visible.key),
          current: {
            selected: selection().map((chosen) => chosen.key),
            anchor: uiState.value().anchor,
          },
          key: row.key,
          extend,
        }),
      );
    };

    const toggleAll = () => {
      if (selection().length === upNext().length) {
        clearSelection();
        return;
      }
      uiState.send.Select({ selected: upNext().map((row) => row.key), anchor: null });
    };

    const moveRows = (input: {
      readonly from: ReadonlyArray<number>;
      readonly target: number;
      readonly side: "before" | "after";
    }) => {
      if (input.from.length === 0 || input.from.includes(input.target)) return;
      uiState.send.Announce({
        announcement: plural({
          count: input.from.length,
          one: "queue.bulk.moved.one",
          other: "queue.bulk.moved.other",
        }),
        focusTarget: null,
      });
      moveBlock(input);
    };

    const moveSelectionNext = () => {
      moveRows({
        from: selection().map((row) => row.orderIndex),
        target: snapshot().cursor,
        side: "after",
      });
    };

    const moveSelectionToEnd = () => {
      const from = selection().map((row) => row.orderIndex);
      const rest = snapshot().rows.filter((row) => !from.includes(row.orderIndex));
      const last = rest.at(-1);
      if (last === undefined) return;
      moveRows({ from, target: last.orderIndex, side: "after" });
    };

    const removeSelection = () => {
      const rows = selection();
      if (rows.length === 0) return;
      clearSelection();
      uiState.send.Announce({
        announcement: plural({
          count: rows.length,
          one: "queue.bulk.removed.one",
          other: "queue.bulk.removed.other",
        }),
        focusTarget: null,
      });
      removeMany(rows.map((row) => row.position));
    };

    const dragSource = (row: QueueRow): ReadonlyArray<number> =>
      isSelected(row.key) ? selection().map((chosen) => chosen.orderIndex) : [row.orderIndex];

    let dragMetrics: ReadonlyArray<RowMetric> = [];
    let draggingKeys: ReadonlySet<string> = new Set();
    const isDragging = computed(() => uiState.value().dragging.length > 0);
    const dragOffsets = computed(() =>
      isDragging()
        ? previewOffsets({
            metrics: dragMetrics,
            dragging: draggingKeys,
            target: uiState.value().dropTarget,
          })
        : new Map<string, number>(),
    );

    const startDrag = (event: DragEvent, row: QueueRow) => {
      const from = dragSource(row);
      dragMetrics = measureRows(
        upNext().map((visible) => ({ key: visible.key, element: rowElements.get(visible.key) })),
      );
      draggingKeys = new Set(
        upNext()
          .filter((visible) => from.includes(visible.orderIndex))
          .map((visible) => visible.key),
      );
      showDragGhost(event, from.length);
      uiState.send.StartDrag({ from });
    };

    const settleDrag = () => {
      if (!Predicate.isFunction(globalThis.requestAnimationFrame)) {
        uiState.send.EndDrag();
        return;
      }
      requestAnimationFrame(() => uiState.send.EndDrag());
    };

    const dropDragged = (event: DragEvent) => {
      event.preventDefault();
      const state = uiState.value();
      const target = state.dropTarget;
      const targetRow =
        target === null ? undefined : upNext().find((visible) => visible.key === target.key);
      if (target !== null && targetRow !== undefined) {
        moveRows({ from: state.dragging, target: targetRow.orderIndex, side: target.side });
      }
      settleDrag();
    };

    const dropSide = (event: DragEvent): "before" | "after" => {
      const target = event.currentTarget;
      if (!(target instanceof HTMLElement)) return "after";
      const box = target.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2 ? "before" : "after";
    };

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

    const playNextButton = (row: QueueRow, hidden: () => boolean = () => false) =>
      h.button(
        {
          type: "button",
          class: [
            `btn btn-ghost btn-sm queue-play-next ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
            () => hidden() && styles.placeholder,
          ],
          "aria-hidden": () => (hidden() ? "true" : "false"),
          tabindex: () => (hidden() ? "-1" : "0"),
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
                        class: `row queue-row queue-row--current selected ${styles.row}`,
                        role: "listitem",
                        "aria-current": "true",
                      },
                      h.span({ class: styles.lead, "aria-hidden": "true" }),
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
                  QueueSelectionBar({
                    count: () => selection().length,
                    total: () => upNext().length,
                    onToggleAll: toggleAll,
                    onPlayNext: moveSelectionNext,
                    onMoveToEnd: moveSelectionToEnd,
                    onRemove: removeSelection,
                    onClear: clearSelection,
                  }),
                  h.div(
                    {
                      class: `queue-list ${styles.list}`,
                      role: "list",
                      onDragOver: (event: DragEvent) => {
                        if (isDragging()) event.preventDefault();
                      },
                      onDrop: dropDragged,
                    },
                    For({
                      each: upNext,
                      key: (row) => row.key,
                      children: (row, index) => {
                        const canMoveUp = () => row.orderIndex > snapshot().cursor + 1;
                        const canMoveDown = () => row.orderIndex < snapshot().rows.length - 1;
                        return h.el(
                          "div",
                          {
                            class: [
                              `row queue-row ${styles.row}`,
                              () => isSelected(row.key) && "queue-row--checked",
                              () =>
                                uiState.value().dragging.includes(row.orderIndex) &&
                                styles.rowDragging,
                              () => isDragging() && styles.rowShifting,
                            ],
                            style: () => {
                              const offset = dragOffsets().get(row.key);
                              return {
                                transform: offset === undefined ? "" : `translateY(${offset}px)`,
                              };
                            },
                            role: "listitem",
                            tabindex: "0",
                            "aria-selected": () => (isSelected(row.key) ? "true" : "false"),
                            draggable: () => (filterActive() ? "false" : "true"),
                            "data-queue-order": String(row.orderIndex),
                            "data-queue-key": row.key,
                            "data-queue-title": row.title,
                            ref: (el: HTMLDivElement) => {
                              rowElements.set(row.key, el);
                            },
                            onDragStart: (event: DragEvent) => {
                              if (filterActive()) return;
                              startDrag(event, row);
                            },
                            onDragOver: (event: DragEvent) => {
                              if (filterActive()) return;
                              event.preventDefault();
                              if (draggingKeys.has(row.key)) return;
                              uiState.send.DragOver({ key: row.key, side: dropSide(event) });
                            },
                            onDragEnd: settleDrag,
                            onKeyDown: (event: KeyboardEvent) => {
                              if (event.target !== event.currentTarget) return;
                              if (event.key === "x" && !event.altKey && !event.metaKey) {
                                event.preventDefault();
                                selectRow(row, event.shiftKey);
                                return;
                              }
                              if (event.key === "Escape" && selection().length > 0) {
                                event.preventDefault();
                                clearSelection();
                                return;
                              }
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
                          h.span(
                            { class: styles.lead },
                            h.input({
                              type: "checkbox",
                              class: "queue-row-check",
                              "aria-label": t("queue.select", { title: row.title }),
                              checked: () => isSelected(row.key),
                              onClick: (event: MouseEvent) => selectRow(row, event.shiftKey),
                            }),
                            h.span({ class: `mono muted queue-index ${styles.mono}` }, () =>
                              String(index() + 1),
                            ),
                          ),
                          coverOf(row),
                          playButton(row),
                          h.span(
                            { class: `mono muted queue-duration ${styles.mono}` },
                            formatDuration(row.durationMs / 1000),
                          ),
                          h.div(
                            { class: `queue-row-actions ${styles.actions}` },
                            playNextButton(row, () => !canMoveUp()),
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
                          h.span({ class: styles.lead, "aria-hidden": "true" }),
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
