import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { ToasterRelay, ToastProvider } from "@effect/ui-kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema, Stream } from "effect";
import { ToastActionLabel, Toasts } from "../lib/toast.ts";

const t = createTranslator("fr");

export const ToastRegionMessage = UiSchema.TaggedEnum({
  ChangedActions: { actions: Schema.Array(ToastActionLabel) },
  ClickedAction: { id: Schema.String },
  DismissedToast: { id: Schema.String },
});

export class RunToastAction extends Command.Service<RunToastAction>()("sonar/web/RunToastAction", {
  args: { id: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Toasts,
      (toasts) =>
        ({ id }: { readonly id: string }) =>
          toasts.runAction(id),
    ),
  );
}

export class ForgetToast extends Command.Service<ForgetToast>()("sonar/web/ForgetToast", {
  args: { id: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Toasts,
      (toasts) =>
        ({ id }: { readonly id: string }) =>
          toasts.forget(id),
    ),
  );
}

const actionChanges = [
  Subscription.make(
    "toast-actions",
    Stream.unwrap(Toasts.useSync((toasts) => toasts.actionLabels)).pipe(
      Stream.map((actions) => ToastRegionMessage.ChangedActions({ actions })),
    ),
  ),
];

const closeIcon = (h: Html.H<typeof ToastRegionMessage.Type>) =>
  h.svg.attrs({ viewBox: "0 0 16 16", width: "14", height: "14", "aria-hidden": "true" }).children(
    h.path.attrs({
      d: "M4 4l8 8M12 4l-8 8",
      stroke: "currentColor",
      "stroke-width": "1.6",
      "stroke-linecap": "round",
      fill: "none",
    }),
  );

const ToastRegionNoDeps = Html.component({
  name: "ToastRegion",
  model: Schema.Struct({ actions: Schema.Array(ToastActionLabel) }),
  message: ToastRegionMessage,
  restore: false,
}).make({
  init: () => ({ actions: [] }),
  update: {
    ChangedActions: ($, { actions }) => $.evolve({ actions }),
    ClickedAction: ($, { id }) => $.run(RunToastAction.make({ id })),
    DismissedToast: ($, { id }) => $.run(ForgetToast.make({ id })),
  },
  subscriptions: () => actionChanges,
  view: (h, model) =>
    ToastProvider(h, {
      props: { limit: 3, timeout: 4000 },
      onEmit: { Dismissed: ({ id }) => ToastRegionMessage.DismissedToast({ id }) },
      view: (provider) =>
        h.div.class("toast-host").children(
          ToasterRelay(h, {}),
          provider
            .viewport(h.div.class("toast-region"))
            .attr("aria-label", t("ui.toast.region"))
            .children(
              ...provider.toasts.map((toast) => {
                const action = model.actions.find((candidate) => candidate.id === toast.id);
                return provider.root({ element: h.div.class("toast"), toast }).children(
                  provider.content({ element: h.div.class("toast-content"), toast }).children(
                    provider
                      .title({ element: h.p.class("toast-message"), toast })
                      .children(toast.title ?? ""),
                    action !== undefined &&
                      provider
                        .action({ element: h.button.class("toast-action"), toast })
                        .on("click", ToastRegionMessage.ClickedAction({ id: toast.id }))
                        .children(action.label),
                    provider
                      .close({ element: h.button.class("toast-close"), toast })
                      .attr("aria-label", t("ui.toast.close"))
                      .children(closeIcon(h)),
                  ),
                );
              }),
            ),
        ),
    }),
});

export const ToastRegion = ToastRegionNoDeps.pipe(
  Component.provide(Layer.merge(RunToastAction.layer, ForgetToast.layer)),
);
