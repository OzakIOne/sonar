import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { pluginUi, setPluginUiEnabled } from "../lib/plugin-ui.ts";
import { selectTheme, theme, type ThemeDescriptor } from "../lib/theme.ts";

const t = createTranslator("fr");

const Message = UiSchema.TaggedEnum({
  StateChanged: {},
  ClickedTheme: { id: Schema.String },
  ClickedToggleUiPlugin: { pluginId: Schema.String, enabled: Schema.Boolean },
});

const SelectThemeCommand = Command.make("SelectTheme", { args: { id: Schema.String } }, ({ id }) =>
  Effect.sync(() => selectTheme(id)).pipe(Effect.as(Component.noop)),
);

const ToggleUiPluginCommand = Command.make(
  "ToggleUiPlugin",
  { args: { pluginId: Schema.String, enabled: Schema.Boolean } },
  ({ pluginId, enabled }) =>
    Effect.sync(() => setPluginUiEnabled(pluginId, enabled)).pipe(Effect.as(Component.noop)),
);

const labelOfTheme = (item: ThemeDescriptor): string =>
  item.id === "system" ? t("settings.appearance.system") : item.name;

export const SettingsAppearance = Html.component({
  name: "SettingsAppearance",
  model: Schema.Struct({ tick: Schema.Number }),
  message: Message,
  restore: false,
}).make({
  init: () => ({ tick: 0 }),
  subscriptions: () => [
    Subscription.make(
      "theme-changes",
      Stream.map(theme.changes(), () => Message.StateChanged()),
    ),
    Subscription.make(
      "plugin-ui-changes",
      Stream.map(pluginUi.changes(), () => Message.StateChanged()),
    ),
  ],
  update: {
    StateChanged: ($) => $.set({ tick: $.model.tick + 1 }),
    ClickedTheme: ($, { id }) => $.run(SelectThemeCommand.make({ id })),
    ClickedToggleUiPlugin: ($, { pluginId, enabled }) =>
      $.run(ToggleUiPluginCommand.make({ pluginId, enabled })),
  },
  view: (h) => {
    const themeState = theme.state();
    const uiState = pluginUi.state();
    return h.section
      .class("panel settings-subpanel")
      .attr("aria-labelledby", "appearance-title")
      .children(
        h.h3.attr("id", "appearance-title").children(t("settings.appearance.themes")),
        h.p.class("muted").children(t("settings.appearance.hint")),
        h.div
          .class("theme-grid")
          .attr("role", "group")
          .attr("aria-label", t("settings.appearance.themes"))
          .children(
            ...themeState.themes.map((item) => {
              const active = themeState.activeId === item.id;
              return h.button
                .attr("type", "button")
                .class(active ? "theme-card active" : "theme-card")
                .attr("aria-pressed", active ? "true" : "false")
                .attr("data-theme-option", item.id)
                .on("click", Message.ClickedTheme({ id: item.id }))
                .children(
                  h.span
                    .class("theme-swatches")
                    .attr("aria-hidden", "true")
                    .children(
                      h.span.class("theme-dot").style({ background: item.swatch.surface }),
                      h.span.class("theme-dot").style({ background: item.swatch.panel }),
                      h.span.class("theme-dot").style({ background: item.swatch.accent }),
                    ),
                  h.span.class("theme-card-name").children(labelOfTheme(item)),
                  item.source === "plugin"
                    ? h.span
                        .class("badge theme-plugin-badge")
                        .children(item.pluginName ?? t("settings.appearance.pluginBadge"))
                    : null,
                );
            }),
          ),
        h.div.class("theme-ui-plugins").children(
          h.h4.class("theme-ui-plugins-title").children(t("settings.appearance.uiPlugins")),
          h.p.class("muted").children(t("settings.appearance.uiPluginsHint")),
          uiState.entries.length === 0
            ? h.p.class("muted small").children(t("settings.appearance.uiPluginsEmpty"))
            : h.div.class("theme-ui-plugin-list").children(
                ...uiState.entries.map((entry) => {
                  const metaParts: string[] = [];
                  if (entry.hasCss) metaParts.push(t("settings.appearance.uiPluginCss"));
                  if (entry.slotCount > 0) {
                    metaParts.push(
                      t("settings.appearance.uiPluginSlots", { count: String(entry.slotCount) }),
                    );
                  }
                  return h.div.class("row").children(
                    h.div
                      .class("title")
                      .children(
                        h.span.children(entry.pluginName),
                        h.small.children(
                          [entry.description, metaParts.join(" · ")]
                            .filter((part) => part.length > 0)
                            .join(" — "),
                        ),
                      ),
                    h.button
                      .attr("type", "button")
                      .class(entry.enabled ? "btn" : "btn primary")
                      .attr("aria-pressed", entry.enabled ? "true" : "false")
                      .on(
                        "click",
                        Message.ClickedToggleUiPlugin({
                          pluginId: entry.pluginId,
                          enabled: !entry.enabled,
                        }),
                      )
                      .children(
                        entry.enabled
                          ? t("settings.appearance.uiPluginDisable")
                          : t("settings.appearance.uiPluginEnable"),
                      ),
                  );
                }),
              ),
        ),
      );
  },
});
