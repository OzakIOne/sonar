import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { api } from "../lib/client.ts";
import { pluginUi, slotsFor, type PluginUiSlotName } from "../lib/plugin-ui.ts";

const t = createTranslator("fr");

const SlotNameSchema = Schema.Literals([
  "sidebar.footer",
  "player.badge",
  "home.banner",
  "settings.banner",
]);

const Message = UiSchema.TaggedEnum({
  StateChanged: {},
  ClickedAction: { pluginId: Schema.String, action: Schema.String },
  SucceededAction: {},
  FailedAction: {},
});

const RunSlotAction = Command.make(
  "RunPluginSlotAction",
  { args: { pluginId: Schema.String, action: Schema.String } },
  ({ pluginId, action }) =>
    Effect.tryPromise(() => api.plugins.action({ pluginId, action, input: {} })).pipe(
      Effect.match({
        onSuccess: () => Message.SucceededAction(),
        onFailure: () => Message.FailedAction(),
      }),
    ),
);

export const PluginSlot = Html.component({
  name: "PluginSlot",
  props: Schema.Struct({ slot: SlotNameSchema }),
  model: Schema.Struct({
    tick: Schema.Number,
    feedback: Schema.NullOr(Schema.Literals(["done", "failed"])),
  }),
  message: Message,
  restore: false,
}).make({
  init: () => ({ tick: 0, feedback: null }),
  subscriptions: () => [
    Subscription.make(
      "plugin-ui-slot-changes",
      Stream.map(pluginUi.changes(), () => Message.StateChanged()),
    ),
  ],
  update: {
    StateChanged: ($) => $.set({ tick: $.model.tick + 1, feedback: $.model.feedback }),
    ClickedAction: ($, { pluginId, action }) =>
      $.set({ tick: $.model.tick, feedback: null }).run(RunSlotAction.make({ pluginId, action })),
    SucceededAction: ($) => $.set({ tick: $.model.tick, feedback: "done" }),
    FailedAction: ($) => $.set({ tick: $.model.tick, feedback: "failed" }),
  },
  view: (h, model) => {
    const slotName: PluginUiSlotName = h.props.slot;
    const items = slotsFor(slotName);
    if (items.length === 0) return h.div.attr("hidden", "");

    if (slotName === "player.badge") {
      return h.div
        .class("plugin-slot-badges")
        .children(
          ...items.map((item) =>
            item.href !== undefined
              ? h.a.class("badge plugin-slot-badge").attr("href", item.href).children(item.title)
              : h.span.class("badge plugin-slot-badge").children(item.title),
          ),
        );
    }

    return h.div.class(`plugin-slot-region plugin-slot-${slotName.replace(".", "-")}`).children(
      ...items.map((item) =>
        h.aside.class("plugin-slot-card").children(
          h.div
            .class("plugin-slot-head")
            .children(
              h.strong.class("plugin-slot-title").children(item.title),
              item.badge !== undefined ? h.span.class("badge").children(item.badge) : null,
            ),
          item.body !== undefined ? h.p.class("muted small").children(item.body) : null,
          item.href !== undefined || item.action !== undefined
            ? h.div.class("plugin-slot-actions").children(
                item.href !== undefined
                  ? h.a
                      .class("btn small")
                      .attr("href", item.href)
                      .attr("target", item.href.startsWith("https://") ? "_blank" : undefined)
                      .attr(
                        "rel",
                        item.href.startsWith("https://") ? "noopener noreferrer" : undefined,
                      )
                      .children(item.pluginName)
                  : null,
                item.action !== undefined
                  ? h.button
                      .attr("type", "button")
                      .class("btn small primary")
                      .on(
                        "click",
                        Message.ClickedAction({
                          pluginId: item.pluginId,
                          action: item.action,
                        }),
                      )
                      .children(item.actionLabel ?? t("settings.appearance.pluginActionRun"))
                  : null,
              )
            : null,
          model.feedback !== null
            ? h.small
                .attr("role", "status")
                .class("muted")
                .children(
                  model.feedback === "done"
                    ? t("settings.appearance.pluginActionDone")
                    : t("settings.appearance.pluginActionFailed"),
                )
            : null,
        ),
      ),
    );
  },
});
