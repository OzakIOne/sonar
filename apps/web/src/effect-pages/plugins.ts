import { Effect, FiberSet, type Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { pluginRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { plural } from "../lib/format.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { PluginListQuery, sonarKeys } from "./queries.ts";
import type { PluginInfo } from "./schemas.ts";
import { t } from "../lib/locale.ts";

const styles = {
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    padding: "3",
    borderRadius: "sm",
    _hover: { backgroundColor: "surface2" },
  }),
  title: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    minWidth: "0",
  }),
  meta: css.class({
    fontSize: "xs",
    color: "fgMuted",
  }),
};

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

export const PluginsPage = component(() =>
  Effect.gen(function* () {
    const plugins = yield* PluginListQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();

    const retry = () => {
      void run(reactivity.invalidate([sonarKeys("plugins")]));
    };

    return h.section(
      { class: ui.page },
      PageHead({ title: t("plugins.title"), meta: t("plugins.intro") }),
      () =>
        AsyncResult.match(plugins(), {
          onInitial: () => SkeletonRows(4),
          onFailure: (failure) =>
            LoadError({
              message: t("plugins.loadFailed"),
              cause: failure.cause,
              waiting: () => plugins().waiting,
              onRetry: retry,
            }),
          onSuccess: ({ value }) =>
            value.items.length === 0
              ? EmptyState({ text: t("plugins.empty") })
              : h.div(
                  { class: `panel ${ui.card} ${ui.stack}` },
                  ...value.items.map((plugin) => {
                    const meta = pluginMeta(plugin);
                    return h.a(
                      {
                        class: `row settings-link-row ${styles.row}`,
                        href: pluginRoute.href({ params: { pluginId: plugin.id } }),
                      },
                      h.span(
                        {
                          class: `chip ${ui.badge}`,
                          "data-kind": plugin.enabled ? "gen" : "ctx",
                        },
                        plugin.enabled ? t("plugins.enabled") : t("plugins.disabled"),
                      ),
                      h.div(
                        { class: `title ${styles.title}` },
                        h.span(plugin.name),
                        meta.length > 0 ? h.small({ class: styles.meta }, meta) : null,
                      ),
                    );
                  }),
                ),
        }),
    );
  }),
);
