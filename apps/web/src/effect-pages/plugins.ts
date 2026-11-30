import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { plural } from "../lib/format.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { PluginListQuery, pluginsLayer } from "./queries.ts";
import { PluginInfo } from "./schemas.ts";

const t = createTranslator("fr");

const PluginsPageMessage = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

class RetryPlugins extends Command.Service<RetryPlugins>()("sonar/web/RetryPlugins", {
  args: {},
  invalidates: () => [PluginListQuery.entry({})],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const PluginsPageDef = Html.component({
  name: "PluginsPage",
  restore: false,
  model: Schema.Struct({}),
  message: PluginsPageMessage,
  queries: { plugins: { query: PluginListQuery, args: () => ({}) } },
});

const pluginMeta = (plugin: Schema.Schema.Type<typeof PluginInfo>): string =>
  [
    plugin.description.length > 0 ? plugin.description : undefined,
    plugin.actions.length > 0
      ? plural({
          count: plugin.actions.length,
          one: "plugins.actions.one",
          other: "plugins.actions.other",
        })
      : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");

const PluginsPageNoDeps = PluginsPageDef.make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) => $.run(RetryPlugins.make({})),
  },
  view: (h) =>
    h.section(
      PageHead(h, { title: t("plugins.title"), meta: t("plugins.intro") }),
      AsyncResult.match(h.queries.plugins, {
        onInitial: () => SkeletonRows(h, 4),
        onFailure: () =>
          LoadError(h, {
            message: t("plugins.loadFailed"),
            retry: PluginsPageMessage.ClickedRetry(),
          }),
        onSuccess: ({ value }) =>
          value.items.length === 0
            ? EmptyState(h, { text: t("plugins.empty") })
            : h.div.class("panel").children(
                value.items.map((plugin) => {
                  const meta = pluginMeta(plugin);
                  return h.a
                    .class("row settings-link-row")
                    .key(plugin.id)
                    .attr("href", `/plugins/${encodeURIComponent(plugin.id)}`)
                    .children(
                      h.span
                        .class("chip")
                        .attr("data-kind", plugin.enabled ? "gen" : "ctx")
                        .children(plugin.enabled ? t("plugins.enabled") : t("plugins.disabled")),
                      h.div
                        .class("title")
                        .children(h.span(plugin.name), meta.length > 0 && h.small(meta)),
                    );
                }),
              ),
      }),
    ),
});

export const PluginsPage = PluginsPageNoDeps.pipe(
  Component.provide(Layer.merge(pluginsLayer, RetryPlugins.layer)),
);
