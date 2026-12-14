import { Command, Component, Head, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { guardedBlock } from "./navigation-guard.ts";
import { EmptyState, LinkButton, LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { ApiFailure, PluginListQuery, apiFailure, pluginsLayer } from "./queries.ts";
import { PluginInfo } from "./schemas.ts";

const t = createTranslator("fr");
const DEFAULT_INPUT = "{}";

const PluginDetailPageMessage = UiSchema.TaggedEnum({
  PickedAction: { action: Schema.String },
  UpdatedInput: { input: Schema.String },
  DiscardedDraft: {},
  ClickedRun: {},
  ClickedRetry: {},
  SucceededRunAction: { result: Schema.String },
  FailedRunAction: { message: Schema.String },
});

const JsonUnknown = Schema.fromJsonString(Schema.Unknown);

class RunPluginAction extends Command.Service<RunPluginAction>()("sonar/web/RunPluginAction", {
  args: { pluginId: Schema.String, action: Schema.String, input: Schema.String },
  success: PluginDetailPageMessage,
}) {
  static readonly layer = this.toLayer((args) =>
    Effect.gen(function* () {
      const parsed =
        args.input.trim().length === 0
          ? undefined
          : yield* Schema.decodeUnknownEffect(JsonUnknown)(args.input).pipe(
              Effect.mapError(
                () => new ApiFailure({ code: "invalid_json", detail: "", status: 0 }),
              ),
            );
      const response = yield* Effect.tryPromise({
        try: () =>
          api.plugins.action({ pluginId: args.pluginId, action: args.action, input: parsed }),
        catch: apiFailure,
      });
      return PluginDetailPageMessage.SucceededRunAction({
        result: JSON.stringify(response.result, null, 2),
      });
    }).pipe(
      Effect.match({
        onSuccess: (message) => message,
        onFailure: (error) =>
          PluginDetailPageMessage.FailedRunAction({
            message:
              error.code === "invalid_json"
                ? t("plugins.run.invalidJson")
                : t("plugins.run.failed"),
          }),
      }),
    ),
  );
}

class RetryPluginDetail extends Command.Service<RetryPluginDetail>()(
  "sonar/web/RetryPluginDetail",
  {
    args: {},
    invalidates: () => [PluginListQuery.entry({})],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const PluginDetailPageDef = Html.component({
  name: "PluginDetailPage",
  restore: (model) => ({ ...model, result: "", error: "" }),
  props: Schema.Struct({ pluginId: Schema.String }),
  model: Schema.Struct({
    action: Schema.String,
    input: Schema.String,
    result: Schema.String,
    error: Schema.String,
  }),
  message: PluginDetailPageMessage,
  queries: { plugins: { query: PluginListQuery, args: () => ({}) } },
});

const ListeningStatsPlugin = Component.lazy("ListeningStats", () =>
  import("./listening-stats.ts").then((module) => module.ListeningStats),
);

const selectedAction = (plugin: Schema.Schema.Type<typeof PluginInfo>, action: string): string => {
  if (action.length > 0) return action;
  const first = plugin.actions[0];
  return first === undefined ? "" : first.name;
};

const findPlugin = (
  plugins: AsyncResult.AsyncResult<Schema.Schema.Type<typeof PluginListQuery.success>, unknown>,
  pluginId: string,
): Schema.Schema.Type<typeof PluginInfo> | undefined =>
  AsyncResult.isSuccess(plugins)
    ? plugins.value.items.find((item) => item.id === pluginId)
    : undefined;

const PluginDetailPageNoDeps = PluginDetailPageDef.make({
  init: () => ({ action: "", input: DEFAULT_INPUT, result: "", error: "" }),
  update: {
    PickedAction: ($, { action }) => $.evolve({ action, error: "" }),
    UpdatedInput: ($, { input }) => $.evolve({ input, error: "" }),
    DiscardedDraft: ($) => $.evolve({ input: DEFAULT_INPUT, error: "" }),
    ClickedRetry: ($) => $.run(RetryPluginDetail.make({})),
    ClickedRun: ($) => {
      const plugin = findPlugin($.queries.plugins, $.props.pluginId);
      const first = plugin?.actions[0];
      const action =
        $.model.action.length > 0 ? $.model.action : first === undefined ? "" : first.name;
      if (action.length === 0) return $.evolve({ result: "", error: "" });
      return $.evolve({ result: "", error: "" }).run(
        RunPluginAction.make({
          pluginId: $.props.pluginId,
          action,
          input: $.model.input,
        }),
      );
    },
    SucceededRunAction: ($, { result }) => $.evolve({ result, error: "" }),
    FailedRunAction: ($, { message }) => $.evolve({ error: message, result: "" }),
  },
  subscriptions: ({ model, props }) =>
    model.input !== DEFAULT_INPUT
      ? [
          guardedBlock({
            key: `plugin-detail:${props.pluginId}`,
            onDiscard: PluginDetailPageMessage.DiscardedDraft(),
          }),
        ]
      : [],
  head: ({ props, queries }) => {
    const plugin = findPlugin(queries.plugins, props.pluginId);
    return plugin !== undefined ? [Head.title(`${plugin.name} · sonar`)] : [];
  },
  view: (h, model) => {
    if (h.props.pluginId === "listening-stats") {
      return h.section(ListeningStatsPlugin(h, { key: h.props.pluginId }));
    }
    return h.section(
      AsyncResult.match(h.queries.plugins, {
        onInitial: () => [PageHead(h, { title: t("plugins.title") }), SkeletonRows(h, 4)],
        onFailure: () => [
          PageHead(h, { title: t("plugins.title") }),
          LoadError(h, {
            message: t("plugins.loadFailed"),
            retry: PluginDetailPageMessage.ClickedRetry(),
          }),
        ],
        onSuccess: () => {
          const plugin = findPlugin(h.queries.plugins, h.props.pluginId);
          if (plugin === undefined) {
            return [
              PageHead(h, { title: t("plugins.title") }),
              EmptyState(h, {
                text: t("plugins.unknown"),
                action: LinkButton(h, {
                  href: "/plugins",
                  label: t("plugins.back"),
                  primary: false,
                }),
              }),
            ];
          }
          return [
            PageHead(h, {
              title: plugin.name,
              meta: plugin.description.length > 0 ? plugin.description : undefined,
              actions: LinkButton(h, {
                href: "/plugins",
                label: t("plugins.back"),
                primary: false,
              }),
            }),
            h.div.class("panel plugin-form").children(
              h.h2(t("plugins.run.title")),
              h.label.class("field").children(
                t("plugins.run.action"),
                h.select
                  .class("select")
                  .value(selectedAction(plugin, model.action))
                  .on("change", ({ value }) =>
                    PluginDetailPageMessage.PickedAction({ action: value }),
                  )
                  .children(
                    plugin.actions.map((item) =>
                      h.option
                        .key(item.name)
                        .attr("value", item.name)
                        .selected(item.name === selectedAction(plugin, model.action))
                        .children(item.name),
                    ),
                  ),
              ),
              h.label.class("field").children(
                t("plugins.run.input"),
                h.textarea
                  .class("textarea")
                  .attr("rows", "4")
                  .value(model.input)
                  .on("input", ({ value }) =>
                    PluginDetailPageMessage.UpdatedInput({ input: value }),
                  ),
              ),
              model.error.length > 0 &&
                h.p.class("error").attr("role", "alert").children(model.error),
              h.div
                .class("actions")
                .children(
                  h.button
                    .attr("type", "button")
                    .class("btn btn-primary btn-sm")
                    .disabled(h.isRunning(RunPluginAction))
                    .on("click", PluginDetailPageMessage.ClickedRun())
                    .children(t("plugins.run.submit")),
                ),
            ),
            model.result.length > 0 &&
              h.div
                .class("plugin-result-wrap")
                .children(
                  h.h3(t("plugins.run.result")),
                  h.pre.class("panel mono plugin-result").children(model.result),
                ),
          ];
        },
      }),
    );
  },
});

export const PluginDetailPage = PluginDetailPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(pluginsLayer, RunPluginAction.layer, RetryPluginDetail.layer)),
);
