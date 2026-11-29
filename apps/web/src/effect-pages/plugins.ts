import type { View } from "@effect/ui";
import { Component } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { ListeningStats } from "./listening-stats.ts";
import { PluginListQuery, pluginsLayer } from "./queries.ts";
import { PluginInfo } from "./schemas.ts";

const PluginsPageDef = Html.component({
  name: "PluginsPage",
  restore: false,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { plugins: { query: PluginListQuery, args: () => ({}) } },
});

const PluginsPageNoDeps = PluginsPageDef.make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const plugins = h.queries.plugins;
    const Row = (plugin: Schema.Schema.Type<typeof PluginInfo>) =>
      h.a
        .class("row")
        .key(plugin.id)
        .attr("href", `/plugins/${encodeURIComponent(plugin.id)}`)
        .children(
          h.span
            .class("chip")
            .attr("data-kind", plugin.enabled ? "gen" : "ctx")
            .children(plugin.enabled ? "actif" : "désactivé"),
          h.div
            .class("title")
            .children(
              h.span(plugin.name),
              h.small(
                `${plugin.description} · v${plugin.version} · ${plugin.actions.length} action(s)`,
              ),
            ),
        );
    const Empty = () => h.p.class("muted").children("Aucun plugin installé.");
    const failed = AsyncResult.isFailure(plugins);
    const rows: View.Input<never> = AsyncResult.match(plugins, {
      onInitial: () => false,
      onFailure: () => false,
      onSuccess: ({ value }) => value.items.map(Row),
    });
    const empty: View.Input<never> = AsyncResult.match(plugins, {
      onInitial: () => false,
      onFailure: () => false,
      onSuccess: ({ value }) => (value.items.length === 0 ? Empty() : false),
    });
    return h.section(
      h.h1("Plugins"),
      h.p
        .class("sub")
        .children(
          "Modules locaux chargés par le serveur depuis ",
          h.span.class("mono").children("SONAR_PLUGINS_DIR"),
          ". Ils sont du code de confiance : aucun bac à sable.",
        ),
      failed && h.p.class("error").children("Plugins indisponibles"),
      h.div.class("panel").children(empty, rows),
    );
  },
});

export const PluginsPage = PluginsPageNoDeps.pipe(Component.provide(pluginsLayer));

export const clientPluginFor = (pluginId: string) =>
  pluginId === "listening-stats" ? ListeningStats : undefined;
