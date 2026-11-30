import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ListeningSummaryQuery, fetchFailure } from "./queries.ts";

export const ListeningStatsMessage = UiSchema.TaggedEnum({
  ClickedReset: {},
  CompletedReset: {},
  FailedReset: {},
});

class ResetListeningStats extends Command.Service<ResetListeningStats>()(
  "sonar/web/ResetListeningStats",
  {
    args: {},
    success: ListeningStatsMessage,
    invalidates: () => [ListeningSummaryQuery.entry({})],
  },
) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.plugins.action("listening-stats", "reset")).pipe(
      Effect.match({
        onSuccess: () => ListeningStatsMessage.CompletedReset(),
        onFailure: () => ListeningStatsMessage.FailedReset(),
      }),
      Effect.catchDefect(() => Effect.succeed(ListeningStatsMessage.FailedReset())),
    ),
  );
}

const ListeningStatsDef = Html.component({
  name: "ListeningStats",
  restore: false,
  model: Schema.Struct({ message: Schema.String }),
  message: ListeningStatsMessage,
  queries: { summary: { query: ListeningSummaryQuery, args: () => ({}) } },
});

const ListeningStatsNoDeps = ListeningStatsDef.make({
  init: () => ({ message: "" }),
  update: {
    ClickedReset: ($) => $.run(ResetListeningStats.make({})),
    CompletedReset: ($) => $.evolve({ message: "" }),
    FailedReset: ($) => $.evolve({ message: "Réinitialisation impossible" }),
  },
  view: (h, model) =>
    h.section(
      h.h1("Listening stats"),
      h.p
        .class("sub")
        .children(
          "Plugin d'exemple : il compte les scrobbles reçus via le hook ",
          h.span.class("mono").children("play.recorded"),
          ".",
        ),
      model.message.length > 0 ? h.p.class("error").children(model.message) : false,
      AsyncResult.match(h.queries.summary, {
        onInitial: () => false,
        onFailure: () => h.p.class("error").children("Plugin indisponible"),
        onSuccess: ({ value }) =>
          h.div
            .class("panel")
            .children(
              h.div
                .class("row")
                .children(
                  h.span.class("title").children("Écoutes enregistrées"),
                  h.span.class("mono").children(String(value.plays)),
                ),
              h.div
                .class("row")
                .children(
                  h.span.class("title").children("Dernière piste"),
                  h.span.class("mono").children(value.lastTitle ?? "—"),
                ),
              h.div
                .class("row")
                .children(
                  h.span.class("title").children("Dernière mise à jour"),
                  h.span.class("mono").children(value.updatedAt ?? "—"),
                ),
            ),
      }),
      h
        .p()
        .children(
          h.button
            .attr("type", "button")
            .class("btn btn-primary btn-sm")
            .on("click", ListeningStatsMessage.ClickedReset())
            .children("Réinitialiser"),
        ),
    ),
});

export const ListeningStats = ListeningStatsNoDeps.pipe(
  Component.provide(Layer.merge(ResetListeningStats.layer, ListeningSummaryQuery.layer)),
);
