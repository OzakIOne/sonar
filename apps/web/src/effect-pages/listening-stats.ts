import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ShowToast } from "../lib/toast.ts";
import { LinkButton, LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { ListeningSummaryQuery, fetchFailure } from "./queries.ts";

const t = createTranslator("fr");

const formatTimestamp = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
};

const ListeningStatsMessage = UiSchema.TaggedEnum({
  ClickedReset: {},
  ClickedRetry: {},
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
    fetchFailure(() => api.plugins.action({ pluginId: "listening-stats", action: "reset" })).pipe(
      Effect.match({
        onSuccess: () => ListeningStatsMessage.CompletedReset(),
        onFailure: () => ListeningStatsMessage.FailedReset(),
      }),
      Effect.catchDefect(() => Effect.succeed(ListeningStatsMessage.FailedReset())),
    ),
  );
}

class RetryListeningStats extends Command.Service<RetryListeningStats>()(
  "sonar/web/RetryListeningStats",
  {
    args: {},
    invalidates: () => [ListeningSummaryQuery.entry({})],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const ListeningStatsDef = Html.component({
  name: "ListeningStats",
  restore: false,
  model: Schema.Struct({}),
  message: ListeningStatsMessage,
  queries: { summary: { query: ListeningSummaryQuery, args: () => ({}) } },
});

const ListeningStatsNoDeps = ListeningStatsDef.make({
  init: () => ({}),
  update: {
    ClickedReset: ($) => $.run(ResetListeningStats.make({})),
    ClickedRetry: ($) => $.run(RetryListeningStats.make({})),
    CompletedReset: ($) => $.model,
    FailedReset: ($) =>
      $.run(ShowToast.make({ message: t("plugins.stats.resetFailed"), tone: "danger" })),
  },
  view: (h) => {
    const plays = AsyncResult.isSuccess(h.queries.summary) ? h.queries.summary.value.plays : 0;
    return h.section(
      PageHead(h, {
        title: t("plugins.stats.title"),
        meta: t("plugins.stats.intro"),
        actions: [
          LinkButton(h, { href: "/plugins", label: t("plugins.back"), primary: false }),
          plays > 0 &&
            h.button
              .attr("type", "button")
              .class("btn btn-secondary btn-sm")
              .disabled(h.isRunning(ResetListeningStats))
              .on("click", ListeningStatsMessage.ClickedReset())
              .children(t("plugins.stats.reset")),
        ],
      }),
      AsyncResult.match(h.queries.summary, {
        onInitial: () => SkeletonRows(h, 3),
        onFailure: () =>
          LoadError(h, {
            message: t("plugins.stats.loadFailed"),
            retry: ListeningStatsMessage.ClickedRetry(),
          }),
        onSuccess: ({ value }) =>
          h.div
            .class("panel")
            .children(
              h.div
                .class("row")
                .children(
                  h.span.class("title").children(t("plugins.stats.plays")),
                  h.span.class("mono").children(String(value.plays)),
                ),
              value.plays > 0 &&
                h.div
                  .class("row")
                  .children(
                    h.span.class("title").children(t("plugins.stats.lastTrack")),
                    h.span.class("muted").children(value.lastTitle ?? t("plugins.stats.none")),
                  ),
              value.plays > 0 &&
                h.div
                  .class("row")
                  .children(
                    h.span.class("title").children(t("plugins.stats.updatedAt")),
                    h.span
                      .class("muted")
                      .children(
                        value.updatedAt === null
                          ? t("plugins.stats.none")
                          : formatTimestamp(value.updatedAt),
                      ),
                  ),
            ),
      }),
    );
  },
});

export const ListeningStats = ListeningStatsNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      ResetListeningStats.layer,
      RetryListeningStats.layer,
      ListeningSummaryQuery.layer,
    ),
  ),
);
