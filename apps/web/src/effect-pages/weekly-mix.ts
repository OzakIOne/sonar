import { Command, Component, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WeeklyMix } from "@sonar/api-client/schemas";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration } from "../lib/format.ts";
import { playQueue } from "../lib/player.ts";
import { session } from "../lib/session.ts";
import { LoadError, PlayIcon } from "./page-kit.ts";
import { ApiFailure, apiFailure } from "./queries.ts";

const t = createTranslator("fr");
const panelId = "weekly-mix-selection";

export const WeeklyMixScope = Schema.Struct({ userId: Schema.String, version: Schema.Number });

const ensureCurrent = (scope: typeof WeeklyMixScope.Type) =>
  Effect.suspend(() => (session.isCurrent(scope) ? Effect.void : Effect.interrupt));

class GetWeeklyMix extends Query.Service<GetWeeklyMix>()("discover/GetWeeklyMix", {
  args: WeeklyMixScope,
  success: WeeklyMix,
  error: ApiFailure,
  staleTime: "0 millis",
  idleTimeToLive: "0 millis",
}) {
  static readonly layer = this.toLayer(
    Effect.fn("WeeklyMix.get")(function* (scope) {
      yield* ensureCurrent(scope);
      const mix = yield* Effect.tryPromise({
        try: (signal) => api.mixes.weekly(signal),
        catch: apiFailure,
      });
      yield* ensureCurrent(scope);
      return mix;
    }),
  );
}

class RetryWeeklyMix extends Command.Service<RetryWeeklyMix>()("discover/RetryWeeklyMix", {
  args: WeeklyMixScope,
  invalidates: (scope) => [GetWeeklyMix.entry(scope)],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const WeeklyMixCardMessage = UiSchema.TaggedEnum({
  ClickedSelection: {},
  ClickedRetry: {},
  ClickedPlay: {},
  FailedPlayMix: {},
});

class PlayWeeklyMix extends Command.Service<PlayWeeklyMix>()("discover/PlayWeeklyMix", {
  args: { scope: WeeklyMixScope, trackIds: Schema.Array(Schema.String) },
  error: ApiFailure,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.fn("WeeklyMix.play")(function* ({ scope, trackIds }) {
      const tracks = yield* Effect.forEach(
        trackIds,
        (id) =>
          ensureCurrent(scope).pipe(
            Effect.andThen(
              Effect.tryPromise({
                try: (signal) => api.library.track(id, signal),
                catch: apiFailure,
              }),
            ),
          ),
        { concurrency: 4 },
      );
      yield* Effect.sync(() => {
        if (session.isCurrent(scope)) playQueue({ tracks, start: 0, preserveOrder: true });
      });
    }),
  );
}

const WeeklyMixCardNoDeps = Html.component({
  name: "WeeklyMixCard",
  props: WeeklyMixScope,
  model: Schema.Struct({ open: Schema.Boolean, playFailed: Schema.Boolean }),
  message: WeeklyMixCardMessage,
  restore: false,
  queries: {
    mix: {
      query: GetWeeklyMix,
      args: ({ model, props }) => (model.open ? props : undefined),
      restore: false,
      dropPrevious: true,
    },
  },
}).make({
  init: () => ({ open: false, playFailed: false }),
  update: {
    ClickedSelection: ($) => $.evolve({ open: !$.model.open, playFailed: false }),
    ClickedRetry: ($) => $.run(RetryWeeklyMix.make($.props)),
    ClickedPlay: ($) => {
      const mix = $.queries.mix;
      if (
        !$.model.open ||
        mix.waiting ||
        !AsyncResult.isSuccess(mix) ||
        mix.value.state !== "ready"
      )
        return $.model;
      return $.evolve({ playFailed: false }).run(
        PlayWeeklyMix.make({
          scope: $.props,
          trackIds: mix.value.items.map((track) => track.id),
        }).pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: () => WeeklyMixCardMessage.FailedPlayMix(),
          }),
        ),
      );
    },
    FailedPlayMix: ($) => $.evolve({ playFailed: $.model.open }),
  },
  view: (h, model) => {
    const result = h.queries.mix;
    const renderSelection = () => {
      if (result.waiting || AsyncResult.isInitial(result)) {
        return h.progress
          .attr("aria-label", t("discover.mix.loading"))
          .children(t("discover.mix.loading"));
      }
      if (AsyncResult.isFailure(result)) {
        return LoadError(h, {
          message: t("discover.mix.loadFailed"),
          retry: WeeklyMixCardMessage.ClickedRetry(),
        });
      }
      const mix = result.value;
      if (mix.state === "empty") return null;
      return [
        h.button
          .attr("type", "button")
          .class("btn btn-primary")
          .disabled(h.isRunning(PlayWeeklyMix))
          .on("click", WeeklyMixCardMessage.ClickedPlay())
          .children(
            PlayIcon(h),
            t(h.isRunning(PlayWeeklyMix) ? "discover.mix.preparing" : "discover.mix.play"),
          ),
        model.playFailed && LoadError(h, { message: t("discover.mix.playFailed") }),
        h.ol
          .class("weekly-mix-tracks")
          .children(
            mix.items.map((track) =>
              h.li
                .key(track.id)
                .children(
                  h.div
                    .class("row")
                    .children(
                      h.div
                        .class("title")
                        .children(h.span(track.title), h.small(track.artistNames.join(", "))),
                      h.span.class("mono muted").children(formatDuration(track.durationMs / 1000)),
                    ),
                ),
            ),
          ),
      ];
    };
    const status =
      model.open && !result.waiting && AsyncResult.isSuccess(result)
        ? result.value.state === "ready"
          ? countLabel({ count: result.value.items.length, noun: "tracks" })
          : t(
              result.value.reason === "insufficient_signal"
                ? "discover.mix.insufficientSignal"
                : "discover.mix.noCandidate",
            )
        : "";
    return h.section.class("panel weekly-mix").children(
      h.h2(t("discover.mix.title")),
      h.p.class("muted").children(t("discover.mix.description")),
      h.button
        .attr("type", "button")
        .class("btn btn-secondary")
        .attr("aria-expanded", model.open ? "true" : "false")
        .attr("aria-controls", panelId)
        .on("click", WeeklyMixCardMessage.ClickedSelection())
        .children(t(model.open ? "discover.mix.close" : "discover.mix.open")),
      h.div
        .attr("id", panelId)
        .attr("hidden", model.open ? undefined : "")
        .children(
          h.div.attr("role", "status").class("muted").children(status),
          model.open && renderSelection(),
        ),
    );
  },
});

export const WeeklyMixCard = WeeklyMixCardNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetWeeklyMix.layer, RetryWeeklyMix.layer, PlayWeeklyMix.layer)),
);
