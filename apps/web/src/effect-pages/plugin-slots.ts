import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { component, For, Show } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { pluginUi, slotsFor, type PluginUiSlotName } from "../lib/plugin-ui.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

export interface PluginSlotProps {
  readonly slot: string;
  readonly trackId?: string | undefined;
}

const resolveSlotName = (slot: string): PluginUiSlotName | undefined => {
  switch (slot) {
    case "sidebar.footer":
    case "player.badge":
    case "home.banner":
    case "settings.banner":
      return slot;
    default:
      return undefined;
  }
};

const SlotState = State({
  Idle: { feedback: Schema.NullOr(Schema.Literals(["done", "failed"])) },
  Running: { pluginId: Schema.String, action: Schema.String },
});

const SlotEvent = Event({
  RunAction: { pluginId: Schema.String, action: Schema.String },
  $Succeeded: {},
  $Failed: {},
});

const styles = {
  badges: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1.5",
    flexWrap: "wrap",
  }),
  region: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  card: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
    padding: "3",
    borderRadius: "md",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    backgroundColor: "surface1",
  }),
  head: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
};

export const PluginSlot = component((props: PluginSlotProps) =>
  Effect.gen(function* () {
    const slotName = resolveSlotName(props.slot);
    const uiState = yield* fromStream(pluginUi.changes(), pluginUi.state());
    const items = computed(() => {
      uiState();
      return slotName === undefined ? [] : slotsFor(slotName);
    });

    const machine = Machine.make({
      name: "plugin-slot",
      state: SlotState,
      event: SlotEvent,
      initial: () => SlotState.Idle({ feedback: null }),
    })
      .on(SlotState.Idle, SlotEvent.RunAction, ({ event }) =>
        SlotState.Running({ pluginId: event.pluginId, action: event.action }),
      )
      .task(SlotState.Running, ({ state }) =>
        Effect.tryPromise(() =>
          api.plugins.action({
            pluginId: state.pluginId,
            action: state.action,
            input: props.trackId === undefined ? {} : { trackId: props.trackId },
          }),
        ).pipe(
          Effect.match({
            onSuccess: () => SlotEvent.$Succeeded,
            onFailure: () => SlotEvent.$Failed,
          }),
        ),
      )
      .on(SlotState.Running, SlotEvent.$Succeeded, () => SlotState.Idle({ feedback: "done" }))
      .on(SlotState.Running, SlotEvent.$Failed, () => SlotState.Idle({ feedback: "failed" }));

    const handle = yield* useMachine(machine);
    const feedback = handle.select((state) => (state._tag === "Idle" ? state.feedback : null));

    return Show({
      when: () => items().length > 0,
      fallback: h.div({ hidden: true }),
      children: () => {
        if (slotName === "player.badge") {
          return h.div(
            { class: `plugin-slot-badges ${styles.badges}` },
            For({
              each: items,
              key: (item) => `${item.pluginId}:${item.title}`,
              children: (item) =>
                item.href !== undefined
                  ? h.a(
                      { class: `badge plugin-slot-badge ${ui.badge}`, href: item.href },
                      item.title,
                    )
                  : h.span({ class: `badge plugin-slot-badge ${ui.badge}` }, item.title),
            }),
          );
        }

        const regionClass = `plugin-slot-region plugin-slot-${props.slot.replace(".", "-")} ${styles.region}`;
        return h.div(
          { class: regionClass },
          For({
            each: items,
            key: (item) => `${item.pluginId}:${item.title}`,
            children: (item) =>
              h.aside(
                { class: `plugin-slot-card ${styles.card}` },
                h.div(
                  { class: `plugin-slot-head ${styles.head}` },
                  h.strong({ class: "plugin-slot-title" }, item.title),
                  item.badge !== undefined
                    ? h.span({ class: `badge ${ui.badge}` }, item.badge)
                    : null,
                ),
                item.body !== undefined
                  ? h.p({ class: `muted small ${ui.muted}` }, item.body)
                  : null,
                item.href !== undefined || item.action !== undefined
                  ? h.div(
                      { class: `plugin-slot-actions ${styles.actions}` },
                      item.href !== undefined
                        ? h.a(
                            {
                              class: `btn small ${ui.btn} ${ui.btnSm}`,
                              href: item.href,
                              ...(item.href.startsWith("https://")
                                ? { target: "_blank", rel: "noopener noreferrer" }
                                : {}),
                            },
                            item.pluginName,
                          )
                        : null,
                      item.action !== undefined
                        ? h.button(
                            {
                              type: "button",
                              class: `btn small primary ${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`,
                              disabled: () => handle.matches("Running"),
                              onClick: () => {
                                if (item.action !== undefined) {
                                  handle.send.RunAction({
                                    pluginId: item.pluginId,
                                    action: item.action,
                                  });
                                }
                              },
                            },
                            item.actionLabel ?? t("settings.appearance.pluginActionRun"),
                          )
                        : null,
                    )
                  : null,
                Show({
                  when: () => feedback() !== null,
                  children: h.small({ role: "status", class: `muted ${ui.muted}` }, () =>
                    feedback() === "done"
                      ? t("settings.appearance.pluginActionDone")
                      : t("settings.appearance.pluginActionFailed"),
                  ),
                }),
              ),
          }),
        );
      },
    });
  }),
);
