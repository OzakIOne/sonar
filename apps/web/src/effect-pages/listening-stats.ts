import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { Query } from "sigil/query";
import { computed } from "sigil/signal";
import { pluginsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { showToast } from "../lib/toast.ts";
import { LinkButton, LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { pluginActionClient, runPluginAction } from "./plugin-action.ts";
import { sonarKeys } from "./queries.ts";
import { intlLocale, t } from "../lib/locale.ts";

const ListeningSummary = Schema.Struct({
  plays: Schema.Number,
  lastTitle: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.String),
});

const ListeningSummaryQuery = Query.make({
  name: "sonar/ListeningSummary",
  arg: Schema.Struct({}),
  lookup: () =>
    pluginActionClient("listening-stats")({ schema: ListeningSummary, action: "summary" }),
  keys: () => [sonarKeys("plugins")],
  staleTime: 0,
});

const styles = {
  mono: css.class({
    fontFamily: "mono",
    fontSize: "sm",
  }),
};

const formatTimestamp = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(intlLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
};

const resetMachine = valueMachine({
  name: "listening-stats-reset",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Void,
    success: Schema.Void,
    error: Schema.Never,
    run: () =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* runPluginAction({ pluginId: "listening-stats", action: "reset" }).pipe(
          Effect.tap(() => reactivity.invalidate([sonarKeys("plugins")])),
          Effect.catch(() =>
            showToast({ message: t("plugins.stats.resetFailed"), tone: "danger" }),
          ),
          Effect.catchDefect(() =>
            showToast({ message: t("plugins.stats.resetFailed"), tone: "danger" }),
          ),
          Effect.asVoid,
        );
      }),
  },
});

export const ListeningStats = component(() =>
  Effect.gen(function* () {
    const summary = yield* ListeningSummaryQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const reset = yield* useMachine(resetMachine);

    const plays = computed(() => {
      const current = summary();
      return AsyncResult.isSuccess(current) ? current.value.plays : 0;
    });

    const retry = () => {
      void run(reactivity.invalidate([sonarKeys("plugins")]));
    };

    return h.section(
      { class: ui.page },
      PageHead({
        title: t("plugins.stats.title"),
        meta: t("plugins.stats.intro"),
        actions: [
          LinkButton({ href: pluginsRoute.href(), label: t("plugins.back"), primary: false }),
          Show({
            when: () => plays() > 0,
            children: () =>
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                  disabled: reset.running,
                  onClick: () => reset.run(),
                },
                t("plugins.stats.reset"),
              ),
          }),
        ],
      }),
      () =>
        AsyncResult.match(summary(), {
          onInitial: () => SkeletonRows(3),
          onFailure: () =>
            LoadError({
              message: t("plugins.stats.loadFailed"),
              onRetry: retry,
            }),
          onSuccess: ({ value }) =>
            h.div(
              { class: `panel ${ui.card} ${ui.stack}` },
              h.div(
                { class: `row ${ui.rowBetween}` },
                h.span({ class: "title" }, t("plugins.stats.plays")),
                h.span({ class: `mono ${styles.mono}` }, String(value.plays)),
              ),
              value.plays > 0
                ? h.div(
                    { class: `row ${ui.rowBetween}` },
                    h.span({ class: "title" }, t("plugins.stats.lastTrack")),
                    h.span(
                      { class: `muted ${ui.muted}` },
                      value.lastTitle ?? t("plugins.stats.none"),
                    ),
                  )
                : null,
              value.plays > 0
                ? h.div(
                    { class: `row ${ui.rowBetween}` },
                    h.span({ class: "title" }, t("plugins.stats.updatedAt")),
                    h.span(
                      { class: `muted ${ui.muted}` },
                      value.updatedAt === null
                        ? t("plugins.stats.none")
                        : formatTimestamp(value.updatedAt),
                    ),
                  )
                : null,
            ),
        }),
    );
  }),
);
