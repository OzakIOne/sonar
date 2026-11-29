import { Command, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Option, Schema, Stream } from "effect";
import { offline, OfflineTrack } from "../lib/offline.ts";

const DownloadButtonMessage = UiSchema.TaggedEnum({
  ChangedDownload: { downloaded: Schema.Boolean },
  ClickedToggle: {},
  FailedDownload: {},
  CompletedDownload: {},
});

const ToggleDownload = Command.make(
  "ToggleDownload",
  { args: { track: OfflineTrack, remove: Schema.Boolean } },
  ({ track, remove }) =>
    Effect.tryPromise(() => (remove ? offline.remove(track.id) : offline.download(track))).pipe(
      Effect.match({
        onSuccess: DownloadButtonMessage.CompletedDownload,
        onFailure: DownloadButtonMessage.FailedDownload,
      }),
    ),
);

const decodeTrack = Schema.decodeUnknownOption(OfflineTrack);

export const DownloadButton = Html.component({
  name: "DownloadButton",
  props: Schema.Struct({ track: Schema.Unknown }),
  model: Schema.Struct({ downloaded: Schema.Boolean, failed: Schema.Boolean }),
  message: DownloadButtonMessage,
  restore: false,
}).make({
  init: () => ({ downloaded: false, failed: false }),
  update: {
    ChangedDownload: ($, { downloaded }) => $.evolve({ downloaded }),
    ClickedToggle: ($) => {
      const track = decodeTrack($.props.track);
      if (Option.isNone(track)) return $.model;
      return $.evolve({ failed: false }).run(
        ToggleDownload.make({ track: track.value, remove: $.model.downloaded }),
      );
    },
    CompletedDownload: ($) => $.evolve({ failed: false }),
    FailedDownload: ($) => $.evolve({ failed: true }),
  },
  subscriptions: ({ props }) => {
    const track = decodeTrack(props.track);
    if (Option.isNone(track)) return [];
    return [
      Subscription.make("download", track.value.id, () =>
        offline.entries().pipe(
          Stream.map((entries) => entries.some((entry) => entry.trackId === track.value.id)),
          Stream.changes,
          Stream.map((downloaded) => DownloadButtonMessage.ChangedDownload({ downloaded })),
        ),
      ),
    ];
  },
  view: (h, model) =>
    h.button
      .attr("type", "button")
      .class("download")
      .attr("aria-label", model.downloaded ? "Retirer du hors-ligne" : "Garder hors-ligne")
      .attr("title", model.failed ? "Le stockage hors-ligne a échoué" : undefined)
      .disabled(h.isRunning(ToggleDownload))
      .on("click", DownloadButtonMessage.ClickedToggle())
      .children(model.failed ? "!" : model.downloaded ? "✓" : "⤓"),
});
