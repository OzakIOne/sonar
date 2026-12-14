import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { h } from "sigil/dom";
import { For, component } from "sigil/render";
import { fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { pluginUi, setPluginUiEnabled } from "../lib/plugin-ui.ts";
import { selectTheme, theme, type ThemeDescriptor } from "../lib/theme.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  grid: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
    gap: "2",
  }),
  themeCard: css.class({
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: "2",
    padding: "3",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface2",
    color: "fg",
    cursor: "pointer",
    textAlign: "left",
    _hover: { backgroundColor: "surface3" },
  }),
  themeCardActive: css.class({
    borderColor: "accent",
    backgroundColor: "accentSoft",
  }),
  swatches: css.class({
    display: "inline-flex",
    gap: "1",
  }),
  dot: css.class({
    width: "14px",
    height: "14px",
    borderRadius: "full",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
  }),
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
};

const labelOfTheme = (item: ThemeDescriptor): string =>
  item.id === "system" ? t("settings.appearance.system") : item.name;

export const SettingsAppearance = component(() =>
  Effect.gen(function* () {
    const themeState = yield* fromStream(theme.changes(), theme.state());
    const uiState = yield* fromStream(pluginUi.changes(), pluginUi.state());

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": "appearance-title",
      },
      h.h3({ id: "appearance-title" }, t("settings.appearance.themes")),
      h.p({ class: `muted ${ui.muted}` }, t("settings.appearance.hint")),
      h.div(
        {
          class: `theme-grid ${styles.grid}`,
          role: "group",
          "aria-label": t("settings.appearance.themes"),
        },
        For({
          each: () => themeState().themes,
          key: (item) => item.id,
          children: (item) => {
            const active = () => themeState().activeId === item.id;
            return h.button(
              {
                type: "button",
                class: [
                  "theme-card",
                  styles.themeCard,
                  () => (active() ? `active ${styles.themeCardActive}` : undefined),
                ],
                "aria-pressed": () => (active() ? "true" : "false"),
                "data-theme-option": item.id,
                onClick: () => selectTheme(item.id),
              },
              h.span(
                { class: `theme-swatches ${styles.swatches}`, "aria-hidden": "true" },
                h.span({
                  class: `theme-dot ${styles.dot}`,
                  style: { background: item.swatch.surface },
                }),
                h.span({
                  class: `theme-dot ${styles.dot}`,
                  style: { background: item.swatch.panel },
                }),
                h.span({
                  class: `theme-dot ${styles.dot}`,
                  style: { background: item.swatch.accent },
                }),
              ),
              h.span({ class: "theme-card-name" }, labelOfTheme(item)),
              item.source === "plugin"
                ? h.span(
                    { class: `badge theme-plugin-badge ${ui.badge}` },
                    item.pluginName ?? t("settings.appearance.pluginBadge"),
                  )
                : null,
            );
          },
        }),
      ),
      h.div(
        { class: `theme-ui-plugins ${ui.stack}` },
        h.h4({ class: "theme-ui-plugins-title" }, t("settings.appearance.uiPlugins")),
        h.p({ class: `muted ${ui.muted}` }, t("settings.appearance.uiPluginsHint")),
        () => {
          const entries = uiState().entries;
          if (entries.length === 0) {
            return h.p(
              { class: `muted small ${ui.muted}` },
              t("settings.appearance.uiPluginsEmpty"),
            );
          }
          return h.div(
            { class: `theme-ui-plugin-list ${ui.stack}` },
            ...entries.map((entry) => {
              const metaParts: Array<string> = [];
              if (entry.hasCss) metaParts.push(t("settings.appearance.uiPluginCss"));
              if (entry.slotCount > 0) {
                metaParts.push(
                  t("settings.appearance.uiPluginSlots", { count: String(entry.slotCount) }),
                );
              }
              return h.div(
                { class: `row ${ui.rowBetween}` },
                h.div(
                  { class: `title ${styles.titleCol}` },
                  h.span(entry.pluginName),
                  h.small(
                    { class: ui.muted },
                    [entry.description, metaParts.join(" · ")]
                      .filter((part) => part.length > 0)
                      .join(" — "),
                  ),
                ),
                h.button(
                  {
                    type: "button",
                    class: entry.enabled
                      ? `btn ${ui.btn} ${ui.btnSecondary}`
                      : `btn primary ${ui.btn} ${ui.btnPrimary}`,
                    "aria-pressed": entry.enabled ? "true" : "false",
                    onClick: () => setPluginUiEnabled(entry.pluginId, !entry.enabled),
                  },
                  entry.enabled
                    ? t("settings.appearance.uiPluginDisable")
                    : t("settings.appearance.uiPluginEnable"),
                ),
              );
            }),
          );
        },
      ),
    );
  }),
);
