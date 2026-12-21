import { createTranslator } from "@sonar/i18n";
import { h } from "sigil/dom";
import { For, Show } from "sigil/render";
import { queueRoute } from "../app-route.ts";
import { countLabel, formatDuration, formatTotalDuration } from "../lib/format.ts";
import { jumpTo, removeAt } from "../lib/player.ts";
import { SvgIcon } from "./page-kit.ts";
import type { PlayerBarContext } from "./player-controls.ts";
import { closeIcon } from "./player-icons.ts";
import { panelHead, panelStyles } from "./player-panel.ts";

const t = createTranslator("fr");

export const QueuePanel = (context: PlayerBarContext) => {
  const snap = context.snap;
  const close = () => context.ui.send.ClosePanel();
  return h.div(
    {
      class: `player-panel player-panel--queue ${panelStyles.panel}`,
      role: "dialog",
      "aria-label": t("player.upNext"),
      "data-via": () => context.ui.value().panelVia,
    },
    panelHead({ title: t("player.upNext"), onClose: close }),
    h.p({ class: `player-panel-summary ${panelStyles.summary}` }, () => {
      const current = snap();
      const remaining = countLabel({
        count: Math.max(0, current.queueLength - current.currentIndex),
        noun: "tracks",
      });
      return `${remaining} · ${formatTotalDuration(current.queueRemainingMs / 1000)}`;
    }),
    Show({
      when: () => snap().upNext.length > 0,
      fallback: h.p({ class: `player-panel-empty ${panelStyles.empty}` }, t("queue.empty")),
      children: () =>
        h.ol(
          { class: `player-panel-list ${panelStyles.list}` },
          For({
            each: () => snap().upNext,
            key: (entry) => `${entry.trackId}:${entry.position}`,
            children: (entry) =>
              h.li(
                { class: `player-panel-row ${panelStyles.row}` },
                h.button(
                  {
                    type: "button",
                    class: `player-panel-title ${panelStyles.title}`,
                    "aria-label": t("player.skipTo", { title: entry.title }),
                    onClick: () => {
                      close();
                      jumpTo(entry.position);
                    },
                  },
                  h.span(entry.title),
                  h.small(entry.artists),
                ),
                h.span(
                  { class: `player-panel-time ${panelStyles.time}` },
                  formatDuration(entry.durationMs / 1000),
                ),
                h.button(
                  {
                    type: "button",
                    class: `player-panel-remove ${panelStyles.iconButton}`,
                    "aria-label": t("player.removeFromQueue", { title: entry.title }),
                    onClick: () => removeAt(entry.position),
                  },
                  SvgIcon(closeIcon),
                ),
              ),
          }),
        ),
    }),
    h.a(
      { class: `player-panel-link ${panelStyles.link}`, href: queueRoute.href() },
      t("player.fullQueue"),
    ),
  );
};
