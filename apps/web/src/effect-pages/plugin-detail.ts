import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { computed } from "sigil/signal";
import { pluginsRoute, settingsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { ListeningStats } from "./listening-stats.ts";
import { SettingsScrobblers } from "./settings-scrobblers.ts";
import { StreamripPanel } from "./streamrip-plugin.ts";
import { YtDlpPanel } from "./yt-dlp-plugin.ts";
import { EmptyState, LinkButton, LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { ApiFailure, PluginListQuery, sonarKeys } from "./queries.ts";
import type { PluginInfo } from "./schemas.ts";
import { runPluginAction } from "./plugin-action.ts";
import { t } from "../lib/locale.ts";

const DEFAULT_INPUT = "{}";
const JsonInput = Schema.fromJsonString(Schema.JsonObject);

const styles = {
  form: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  resultWrap: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  result: css.class({
    margin: "0",
    fontFamily: "mono",
    fontSize: "xs",
    overflowX: "auto",
    whiteSpace: "pre-wrap",
  }),
};

const PluginDetailState = State({
  Idle: {
    action: Schema.String,
    input: Schema.String,
    result: Schema.String,
    error: Schema.String,
  },
  Running: {
    pluginId: Schema.String,
    action: Schema.String,
    input: Schema.String,
  },
});

const PluginDetailEvent = Event({
  PickedAction: { action: Schema.String },
  UpdatedInput: { input: Schema.String },
  DiscardedDraft: {},
  Run: { pluginId: Schema.String, action: Schema.String },
  $Succeeded: { result: Schema.String },
  $Failed: { message: Schema.String },
});

const pluginDetailMachine = Machine.make({
  name: "plugin-detail",
  state: PluginDetailState,
  event: PluginDetailEvent,
  initial: () =>
    PluginDetailState.Idle({
      action: "",
      input: DEFAULT_INPUT,
      result: "",
      error: "",
    }),
})
  .on(PluginDetailState.Idle, PluginDetailEvent.PickedAction, ({ state, event }) =>
    PluginDetailState.Idle({ ...state, action: event.action, error: "" }),
  )
  .on(PluginDetailState.Idle, PluginDetailEvent.UpdatedInput, ({ state, event }) =>
    PluginDetailState.Idle({ ...state, input: event.input, error: "" }),
  )
  .on(PluginDetailState.Idle, PluginDetailEvent.DiscardedDraft, ({ state }) =>
    PluginDetailState.Idle({ ...state, input: DEFAULT_INPUT, error: "" }),
  )
  .on(PluginDetailState.Idle, PluginDetailEvent.Run, ({ state, event }) => {
    if (event.action.length === 0) {
      return PluginDetailState.Idle({ ...state, result: "", error: "" });
    }
    return PluginDetailState.Running({
      pluginId: event.pluginId,
      action: event.action,
      input: state.input,
    });
  })
  .task(
    PluginDetailState.Running,
    ({ state }) =>
      Effect.gen(function* () {
        const parsed =
          state.input.trim().length === 0
            ? undefined
            : yield* Schema.decodeUnknownEffect(JsonInput)(state.input).pipe(
                Effect.mapError(
                  () => new ApiFailure({ code: "invalid_json", detail: "", status: 0 }),
                ),
              );
        const response = yield* runPluginAction({
          pluginId: state.pluginId,
          action: state.action,
          input: parsed,
        });
        return JSON.stringify(response.result, null, 2);
      }),
    {
      onSuccess: (result) => PluginDetailEvent.$Succeeded({ result }),
      onFailure: (error) =>
        PluginDetailEvent.$Failed({
          message:
            error.code === "invalid_json" ? t("plugins.run.invalidJson") : t("plugins.run.failed"),
        }),
    },
  )
  .on(PluginDetailState.Running, PluginDetailEvent.$Succeeded, ({ state, event }) =>
    PluginDetailState.Idle({
      action: state.action,
      input: state.input,
      result: event.result,
      error: "",
    }),
  )
  .on(PluginDetailState.Running, PluginDetailEvent.$Failed, ({ state, event }) =>
    PluginDetailState.Idle({
      action: state.action,
      input: state.input,
      result: "",
      error: event.message,
    }),
  );

const selectedAction = (plugin: Schema.Schema.Type<typeof PluginInfo>, action: string): string => {
  if (action.length > 0) return action;
  const first = plugin.actions[0];
  return first === undefined ? "" : first.name;
};

export const PluginDetailPage = component((props: { readonly pluginId: string }) =>
  Effect.gen(function* () {
    if (props.pluginId === "listening-stats") {
      return h.section({ class: ui.page }, ListeningStats());
    }

    const plugins = yield* PluginListQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const machine = yield* useMachine(pluginDetailMachine);

    const running = computed(() => machine.matches("Running"));
    const currentAction = machine.select((state) => state.action);
    const currentInput = machine.select((state) => state.input);
    const currentError = machine.select((state) => (state._tag === "Idle" ? state.error : ""));
    const currentResult = machine.select((state) => (state._tag === "Idle" ? state.result : ""));

    const retry = () => {
      void run(reactivity.invalidate([sonarKeys("plugins")]));
    };

    return h.section({ class: ui.page }, () =>
      AsyncResult.match(plugins(), {
        onInitial: () => [PageHead({ title: t("plugins.title") }), SkeletonRows(4)],
        onFailure: (failure) => [
          PageHead({ title: t("plugins.title") }),
          LoadError({
            message: t("plugins.loadFailed"),
            cause: failure.cause,
            waiting: () => plugins().waiting,
            onRetry: retry,
          }),
        ],
        onSuccess: ({ value }) => {
          const plugin = value.items.find((item) => item.id === props.pluginId);
          if (plugin === undefined) {
            return [
              PageHead({ title: t("plugins.title") }),
              EmptyState({
                text: t("plugins.unknown"),
                action: LinkButton({
                  href: pluginsRoute.href(),
                  label: t("plugins.back"),
                  primary: false,
                }),
              }),
            ];
          }
          const activeAction = () => selectedAction(plugin, currentAction());
          const resultNotice = Show({
            when: () => currentResult().length > 0,
            children: () =>
              h.div(
                { class: `plugin-result-wrap ${styles.resultWrap}` },
                h.h3(t("plugins.run.result")),
                h.pre(
                  { class: `panel mono plugin-result ${ui.card} ${styles.result}` },
                  currentResult,
                ),
              ),
          });
          const hasCustomPanel =
            props.pluginId === "yt-dlp" ||
            props.pluginId === "streamrip" ||
            props.pluginId === "scrobblers";
          const hasSettingsConfig =
            (plugin.themes !== undefined && plugin.themes.length > 0) || plugin.ui !== undefined;
          const actionsSection =
            plugin.actions.length > 0
              ? [
                  h.div(
                    { class: `panel plugin-form ${ui.card} ${styles.form}` },
                    h.h2({ class: ui.sectionTitle }, t("plugins.run.title")),
                    h.label(
                      { class: `field ${ui.label}` },
                      t("plugins.run.action"),
                      h.select(
                        {
                          class: `select ${ui.select}`,
                          value: activeAction,
                          onChange: (event) =>
                            machine.send.PickedAction({ action: event.currentTarget.value }),
                        },
                        ...plugin.actions.map((item) =>
                          h.option(
                            {
                              value: item.name,
                              selected: () => item.name === activeAction(),
                            },
                            item.name,
                          ),
                        ),
                      ),
                    ),
                    h.label(
                      { class: `field ${ui.label}` },
                      t("plugins.run.input"),
                      h.textarea({
                        class: `textarea ${ui.textarea}`,
                        rows: 4,
                        value: currentInput,
                        onInput: (event) =>
                          machine.send.UpdatedInput({ input: event.currentTarget.value }),
                      }),
                    ),
                    Show({
                      when: () => currentError().length > 0,
                      children: () =>
                        h.p({ class: `error ${ui.error}`, role: "alert" }, currentError),
                    }),
                    h.div(
                      { class: `actions ${styles.actions}` },
                      h.button(
                        {
                          type: "button",
                          class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                          disabled: running,
                          onClick: () =>
                            machine.send.Run({
                              pluginId: props.pluginId,
                              action: activeAction(),
                            }),
                        },
                        t("plugins.run.submit"),
                      ),
                    ),
                  ),
                  resultNotice,
                ]
              : hasCustomPanel
                ? []
                : [
                    EmptyState({
                      text: hasSettingsConfig
                        ? t("plugins.noActionsSettings")
                        : t("plugins.noActions"),
                      ...(hasSettingsConfig
                        ? {
                            action: LinkButton({
                              href: settingsRoute.href(),
                              label: t("plugins.openSettings"),
                              primary: false,
                            }),
                          }
                        : {}),
                    }),
                  ];
          return [
            PageHead({
              title: plugin.name,
              meta: plugin.description.length > 0 ? plugin.description : undefined,
              actions: LinkButton({
                href: pluginsRoute.href(),
                label: t("plugins.back"),
                primary: false,
              }),
            }),
            ...(props.pluginId === "yt-dlp" ? [YtDlpPanel()] : []),
            ...(props.pluginId === "streamrip" ? [StreamripPanel()] : []),
            ...(props.pluginId === "scrobblers" ? [SettingsScrobblers()] : []),
            ...actionsSection,
          ];
        },
      }),
    );
  }),
);
