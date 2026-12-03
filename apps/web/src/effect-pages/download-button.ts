import { Command, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { createTranslator } from "@sonar/i18n";
import { offline, OfflineTrack, toOfflineError, type OfflineError } from "../lib/offline.ts";

const t = createTranslator("fr");

const DownloadButtonMessage = UiSchema.TaggedEnum({
  ChangedDownload: { downloaded: Schema.Boolean },
  ClickedToggle: {},
  FailedDownload: {},
  CompletedDownload: {},
});

export const toggleOffline = (options: {
  readonly track: typeof OfflineTrack.Type;
  readonly remove: boolean;
}): Effect.Effect<void, OfflineError> =>
  Effect.tryPromise({
    try: () =>
      options.remove ? offline.remove(options.track.id) : offline.download(options.track),
    catch: toOfflineError,
  });

const ToggleDownload = Command.make(
  "ToggleDownload",
  { args: { track: OfflineTrack, remove: Schema.Boolean } },
  ({ track, remove }) =>
    toggleOffline({ track, remove }).pipe(
      Effect.match({
        onSuccess: DownloadButtonMessage.CompletedDownload,
        onFailure: DownloadButtonMessage.FailedDownload,
      }),
    ),
);

export const DownloadButton = Html.component({
  name: "DownloadButton",
  props: Schema.Struct({ track: OfflineTrack }),
  model: Schema.Struct({ downloaded: Schema.Boolean, failed: Schema.Boolean }),
  message: DownloadButtonMessage,
  restore: false,
}).make({
  init: () => ({ downloaded: false, failed: false }),
  update: {
    ChangedDownload: ($, { downloaded }) => $.evolve({ downloaded }),
    ClickedToggle: ($) =>
      $.evolve({ failed: false }).run(
        ToggleDownload.make({ track: $.props.track, remove: $.model.downloaded }),
      ),
    CompletedDownload: ($) => $.evolve({ failed: false }),
    FailedDownload: ($) => $.evolve({ failed: true }),
  },
  subscriptions: ({ props }) => [
    Subscription.make("download", props.track.id, () =>
      offline.entries().pipe(
        Stream.map((entries) => entries.some((entry) => entry.trackId === props.track.id)),
        Stream.changes,
        Stream.map((downloaded) => DownloadButtonMessage.ChangedDownload({ downloaded })),
      ),
    ),
  ],
  view: (h, model) =>
    h.button
      .attr("type", "button")
      .class("download")
      .attr(
        "aria-label",
        t(model.downloaded ? "track.menu.removeOffline" : "track.menu.keepOffline"),
      )
      .attr("title", model.failed ? t("track.toast.offlineFailed") : undefined)
      .disabled(h.isRunning(ToggleDownload))
      .on("click", DownloadButtonMessage.ClickedToggle())
      .children(model.failed ? "!" : model.downloaded ? "✓" : "⤓"),
});
