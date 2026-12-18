import { createTranslator } from "@sonar/i18n";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { watch, type Accessor } from "sigil/signal";
import { css } from "../design.ts";
import { plural } from "../lib/format.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  bar: css.class({
    position: "sticky",
    top: "0",
    zIndex: "2",
    display: "flex",
    alignItems: "center",
    gap: "3",
    flexWrap: "wrap",
    minHeight: "44px",
    paddingInline: "3",
    paddingBlock: "1.5",
    borderRadius: "md",
    backgroundColor: "surface0",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
  }),
  barActive: css.class({
    backgroundColor: "accentSoft",
    borderColor: "accentMuted",
  }),
  count: css.class({
    flex: "1",
    fontSize: "sm",
    fontWeight: "medium",
    color: "fgMuted",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  ghost: css.class({
    position: "fixed",
    top: "-1000px",
    left: "-1000px",
    paddingInline: "3",
    paddingBlock: "1.5",
    borderRadius: "md",
    backgroundColor: "accent",
    color: "accentFg",
    fontSize: "sm",
    fontWeight: "semibold",
  }),
};

interface QueueSelection {
  readonly selected: ReadonlyArray<string>;
  readonly anchor: string | null;
}

export const toggledSelection = (input: {
  readonly visibleKeys: ReadonlyArray<string>;
  readonly current: QueueSelection;
  readonly key: string;
  readonly extend: boolean;
}): QueueSelection => {
  const { visibleKeys, current, key } = input;
  const chosen = new Set(current.selected);
  const anchorIndex = current.anchor === null ? -1 : visibleKeys.indexOf(current.anchor);
  const keyIndex = visibleKeys.indexOf(key);
  if (input.extend && anchorIndex >= 0 && keyIndex >= 0) {
    const select = chosen.has(current.anchor ?? "");
    const range = visibleKeys.slice(
      Math.min(anchorIndex, keyIndex),
      Math.max(anchorIndex, keyIndex) + 1,
    );
    for (const rangeKey of range) {
      if (select) chosen.add(rangeKey);
      else chosen.delete(rangeKey);
    }
    return { selected: [...chosen], anchor: key };
  }
  if (chosen.has(key)) chosen.delete(key);
  else chosen.add(key);
  return { selected: [...chosen], anchor: key };
};

const selectionLabel = (count: number): string =>
  plural({ count, one: "queue.selection.one", other: "queue.selection.other" });

export const showDragGhost = (event: DragEvent, count: number): void => {
  const transfer = event.dataTransfer;
  if (!(transfer instanceof DataTransfer)) return;
  transfer.effectAllowed = "move";
  transfer.setData(
    "text/plain",
    plural({ count, one: "queue.drag.one", other: "queue.drag.other" }),
  );
  if (count < 2) return;
  const ghost = globalThis.document.createElement("div");
  ghost.className = `queue-drag-ghost ${styles.ghost}`;
  ghost.textContent = plural({ count, one: "queue.drag.one", other: "queue.drag.other" });
  globalThis.document.body.append(ghost);
  transfer.setDragImage(ghost, 16, 16);
  globalThis.setTimeout(() => ghost.remove(), 0);
};

interface QueueSelectionBarProps {
  readonly count: Accessor<number>;
  readonly total: Accessor<number>;
  readonly onToggleAll: () => void;
  readonly onPlayNext: () => void;
  readonly onMoveToEnd: () => void;
  readonly onRemove: () => void;
  readonly onClear: () => void;
}

export const QueueSelectionBar = component((props: QueueSelectionBarProps) => {
  const partial = () => props.count() > 0 && props.count() < props.total();
  let master: HTMLInputElement | null = null;
  watch(() => {
    const indeterminate = partial();
    if (master !== null) master.indeterminate = indeterminate;
  });
  return h.div(
    {
      class: [`queue-selection-bar ${styles.bar}`, () => props.count() > 0 && styles.barActive],
      role: "toolbar",
      "aria-label": () =>
        props.count() > 0 ? selectionLabel(props.count()) : t("queue.selectAll"),
    },
    h.input({
      type: "checkbox",
      class: "queue-select-all",
      "aria-label": t("queue.selectAll"),
      checked: () => props.count() > 0 && props.count() === props.total(),
      ref: (element: HTMLInputElement) => {
        master = element;
        element.indeterminate = partial();
      },
      onClick: props.onToggleAll,
    }),
    h.span({ class: `queue-selection-count ${styles.count}` }, () =>
      props.count() > 0 ? selectionLabel(props.count()) : t("queue.selectAll"),
    ),
    () =>
      props.count() === 0
        ? null
        : h.div(
            { class: `queue-selection-actions ${styles.actions}` },
            h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                onClick: props.onPlayNext,
              },
              t("queue.bulk.playNext"),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                onClick: props.onMoveToEnd,
              },
              t("queue.bulk.toEnd"),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                onClick: props.onRemove,
              },
              t("queue.bulk.remove"),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                onClick: props.onClear,
              },
              t("queue.bulk.clear"),
            ),
          ),
  );
});
