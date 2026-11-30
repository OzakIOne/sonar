import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { clientPluginFor } from "./plugins.ts";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ApiFailure, PluginListQuery, apiFailure, pluginsLayer } from "./queries.ts";
import { PluginInfo } from "./schemas.ts";

const DEFAULT_INPUT = "{}";

const errorText = (error: ApiFailure): string =>
  error.status === 0 ? "Action échouée" : `${error.code} — ${error.detail}`;

const PluginDetailPageMessage = UiSchema.TaggedEnum({
  PickedAction: { action: Schema.String },
  UpdatedInput: { input: Schema.String },
  ClickedRun: {},
  SucceededRunAction: { result: Schema.String },
  FailedRunAction: { message: Schema.String },
});

export class RunPluginAction extends Command.Service<RunPluginAction>()(
  "sonar/web/RunPluginAction",
  {
    args: { pluginId: Schema.String, action: Schema.String, input: Schema.String },
    success: PluginDetailPageMessage,
  },
) {
  static readonly layer = this.toLayer((args) =>
    Effect.gen(function* () {
      const parsed = yield* Effect.try({
        try: () => (args.input.trim().length === 0 ? null : JSON.parse(args.input)),
        catch: () => new ApiFailure({ code: "invalid_input", detail: "JSON invalide", status: 0 }),
      });
      const response = yield* Effect.tryPromise({
        try: () => api.plugins.action(args.pluginId, args.action, parsed),
        catch: apiFailure,
      });
      return PluginDetailPageMessage.SucceededRunAction({
        result: JSON.stringify(response.result, null, 2),
      });
    }).pipe(
      Effect.match({
        onSuccess: (message) => message,
        onFailure: (error) =>
          PluginDetailPageMessage.FailedRunAction({ message: errorText(error) }),
      }),
    ),
  );
}

const PluginDetailPageDef = Html.component({
  name: "PluginDetailPage",
  restore: false,
  props: Schema.Struct({ pluginId: Schema.String }),
  model: Schema.Struct({
    action: Schema.String,
    input: Schema.String,
    result: Schema.String,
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
  init: () => ({ action: "", input: DEFAULT_INPUT, result: "" }),
  update: {
    PickedAction: ($, { action }) => $.evolve({ action }),
    UpdatedInput: ($, { input }) => $.evolve({ input }),
    ClickedRun: ($) => {
      const plugin = findPlugin($.queries.plugins, $.props.pluginId);
      const first = plugin?.actions[0];
      const action =
        $.model.action.length > 0 ? $.model.action : first === undefined ? "" : first.name;
      if (action.length === 0) return $.evolve({ result: "" });
      return $.evolve({ result: "" }).run(
        RunPluginAction.make({
          pluginId: $.props.pluginId,
          action,
          input: $.model.input,
        }),
      );
    },
    SucceededRunAction: ($, { result }) => $.evolve({ result }),
    FailedRunAction: ($, { message }) => $.evolve({ result: message }),
  },
  view: (h, model) => {
    const registered = clientPluginFor(h.props.pluginId) !== undefined;
    const plugin = findPlugin(h.queries.plugins, h.props.pluginId);
    const loadingMessage = AsyncResult.isFailure(h.queries.plugins)
      ? "Plugins indisponibles"
      : "Plugin inconnu ou désactivé.";
    return h.section(
      registered ? ListeningStatsPlugin(h, { key: h.props.pluginId }) : undefined,
      registered
        ? undefined
        : plugin === undefined
          ? h.p.class("muted").children(loadingMessage)
          : [
              h.h1(plugin.name),
              h.p.class("sub").children(`${plugin.description} · v${plugin.version}`),
              h.div.class("panel").children(
                h.label.class("field").children(
                  "Action",
                  h.select
                    .value(selectedAction(plugin, model.action))
                    .on("change", ({ value }) =>
                      PluginDetailPageMessage.PickedAction({ action: value }),
                    )
                    .children(
                      plugin.actions.map((item) =>
                        h.option
                          .attr("value", item.name)
                          .selected(item.name === selectedAction(plugin, model.action))
                          .children(item.name),
                      ),
                    ),
                ),
                h.label.class("field").children(
                  "Input JSON",
                  h.textarea
                    .attr("rows", "4")
                    .value(model.input)
                    .on("input", ({ value }) =>
                      PluginDetailPageMessage.UpdatedInput({ input: value }),
                    ),
                ),
                h.button
                  .attr("type", "button")
                  .class("btn btn-primary btn-sm")
                  .on("click", PluginDetailPageMessage.ClickedRun())
                  .children("Exécuter"),
              ),
              model.result.length > 0 && h.pre.class("panel mono").children(model.result),
            ],
    );
  },
});

export const PluginDetailPage = PluginDetailPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(pluginsLayer, RunPluginAction.layer)),
);
