import { Command, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { api } from "../lib/client.ts";
import { ShowToast, ToastTone } from "../lib/toast.ts";
import { fetchFailure } from "./queries.ts";
import { ShareTargetType } from "./schemas.ts";

const t = createTranslator("fr");

const ShareButtonMessage = UiSchema.TaggedEnum({
  ClickedShare: {},
  CompletedShare: { message: Schema.String, tone: ToastTone },
});

const CreateShareCommand = Command.make(
  "shareButton/CreateShare",
  { args: { targetType: ShareTargetType, targetId: Schema.String } },
  ({ targetType, targetId }) =>
    fetchFailure(() => api.library.shares.create({ targetType, targetId })).pipe(
      Effect.match({
        onSuccess: (link) => {
          const origin = typeof window === "undefined" ? "" : window.location.origin;
          const fullUrl = `${origin}${link.path}`;
          if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
            void navigator.clipboard.writeText(fullUrl).catch(() => undefined);
          }
          return ShareButtonMessage.CompletedShare({
            message: t("track.toast.shared", { url: fullUrl }),
            tone: "success",
          });
        },
        onFailure: () =>
          ShareButtonMessage.CompletedShare({
            message: t("track.toast.shareFailed"),
            tone: "danger",
          }),
      }),
    ),
);

export const ShareButton = Html.component({
  name: "ShareButton",
  props: Schema.Struct({
    targetType: ShareTargetType,
    targetId: Schema.String,
  }),
  model: Schema.Struct({}),
  message: ShareButtonMessage,
  restore: false,
}).make({
  init: () => ({}),
  update: {
    ClickedShare: ($) =>
      $.run(
        CreateShareCommand.make({
          targetType: $.props.targetType,
          targetId: $.props.targetId,
        }),
      ),
    CompletedShare: ($, { message, tone }) => $.run(ShowToast.make({ message, tone })),
  },
  view: (h) =>
    h.button
      .attr("type", "button")
      .class("btn btn-secondary btn-sm")
      .disabled(h.isRunning(CreateShareCommand))
      .on("click", ShareButtonMessage.ClickedShare())
      .children(t("track.menu.share")),
});
