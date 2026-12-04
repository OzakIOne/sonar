import { Command, Component, Head, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schedule, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import {
  buildRecap,
  MIN_RECAP_YEAR,
  Recap,
  recapRange,
  type RecapPlay,
  type RecapTrackSource,
} from "../lib/recap.ts";
import {
  canShareRecapImage,
  downloadRecapCard,
  formatRecapNumber,
  recapFooter,
  shareRecapCard,
} from "../lib/recap-card.ts";
import { ShowToast } from "../lib/toast.ts";
import { PageHead } from "./page-kit.ts";
import { ApiFailure, fetchFailure, trackOrMissing } from "./queries.ts";

const t = createTranslator("fr");

const PLAYS_PAGE_SIZE = 200;
const HYDRATION_CONCURRENCY = 6;
const RATE_LIMIT_RETRIES = 4;

interface PlaysPage {
  readonly items: ReadonlyArray<RecapPlay>;
  readonly total: number;
}

const retryRateLimited = <Value>(effect: Effect.Effect<Value, ApiFailure>) =>
  effect.pipe(
    Effect.retry({
      while: (failure) => failure.status === 429,
      schedule: Schedule.exponential("500 millis"),
      times: RATE_LIMIT_RETRIES,
    }),
  );

export const computeYearRecap = Effect.fn("Recap.compute")(function* (options: {
  readonly year: number;
  readonly playsPage: (offset: number) => Effect.Effect<PlaysPage, ApiFailure>;
  readonly track: (trackId: string) => Effect.Effect<Option.Option<RecapTrackSource>, ApiFailure>;
}) {
  const plays: Array<RecapPlay> = [];
  let total = Number.POSITIVE_INFINITY;
  while (plays.length < total) {
    const page = yield* retryRateLimited(options.playsPage(plays.length));
    total = page.total;
    if (page.items.length === 0) break;
    plays.push(...page.items);
  }
  const found = yield* Effect.forEach(
    new Set(plays.map((play) => play.trackId)),
    (trackId) => retryRateLimited(options.track(trackId)),
    { concurrency: HYDRATION_CONCURRENCY },
  );
  const tracks = new Map(
    found.flatMap((track) => (Option.isSome(track) ? [[track.value.id, track.value]] : [])),
  );
  return buildRecap({ year: options.year, plays, tracks });
});

class GetRecap extends Query.Service<GetRecap>()("recap/GetRecap", {
  args: { year: Schema.Number },
  success: Recap,
  error: ApiFailure,
  staleTime: "5 minutes",
  persist: true,
}) {
  static readonly layer = this.toLayer(({ year }) => {
    const range = recapRange(year);
    return computeYearRecap({
      year,
      playsPage: (offset) =>
        fetchFailure(() =>
          api.scrobbles.list({
            from: range.from,
            to: range.to,
            sort: "playedAt",
            limit: PLAYS_PAGE_SIZE,
            offset,
          }),
        ),
      track: trackOrMissing,
    });
  });
}

const RecapPageMessage = UiSchema.TaggedEnum({
  ClickedRetry: {},
  ClickedDownload: { recap: Recap },
  ClickedShare: { recap: Recap },
  FailedExport: {},
});

class RetryRecap extends Command.Service<RetryRecap>()("sonar/web/RetryRecap", {
  args: { year: Schema.Number },
  invalidates: ({ year }) => [GetRecap.entry({ year })],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const DownloadRecap = Command.make("recap/DownloadRecap", { args: { recap: Recap } }, ({ recap }) =>
  downloadRecapCard(recap).pipe(
    Effect.match({
      onSuccess: () => Component.noop,
      onFailure: () => RecapPageMessage.FailedExport(),
    }),
  ),
);

const ShareRecap = Command.make("recap/ShareRecap", { args: { recap: Recap } }, ({ recap }) =>
  shareRecapCard(recap).pipe(
    Effect.match({
      onSuccess: () => Component.noop,
      onFailure: () => RecapPageMessage.FailedExport(),
    }),
  ),
);

const shareSupported = canShareRecapImage();

const RecapPageProps = Schema.Struct({ year: Schema.Number, currentYear: Schema.Number });

const yearLink = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly year: number;
    readonly label: string;
    readonly direction: "previous" | "next";
  },
) =>
  h.a
    .attr("href", `/recap?year=${options.year}`)
    .class("btn", "btn-secondary", "btn-sm")
    .attr("aria-label", `${options.label} ${options.year}`)
    .children(options.direction === "previous" ? `← ${options.year}` : `${options.year} →`);

const recapList = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly id: string;
    readonly title: string;
    readonly rows: ReadonlyArray<{
      readonly key: string;
      readonly primary: string;
      readonly secondary: string;
    }>;
  },
) =>
  h.section
    .class("recap-card-list")
    .attr("aria-labelledby", options.id)
    .children(
      h.h2.attr("id", options.id).class("recap-card-label").children(options.title),
      h.ol.children(
        options.rows.map((row) =>
          h.li
            .key(row.key)
            .children(
              h.span.class("recap-card-primary").children(row.primary),
              row.secondary.length > 0 &&
                h.span.class("recap-card-secondary").children(` · ${row.secondary}`),
            ),
        ),
      ),
    );

const recapCard = <Msg>(h: Html.H<Msg>, recap: Recap) =>
  h.article
    .class("recap-card")
    .attr("aria-label", t("recap.cardLabel", { year: recap.year }))
    .children(
      h.p.class("recap-card-brand").children(t("recap.brand")),
      h.p.class("recap-card-year").children(String(recap.year)),
      h.dl.class("recap-card-figures").children(
        [
          { value: recap.minutes, label: t("recap.minutes") },
          { value: recap.distinctTracks, label: t("recap.tracks") },
        ].map((figure) =>
          h.div
            .key(figure.label)
            .children(
              h.dt.class("recap-card-label").children(figure.label),
              h.dd.class("recap-card-figure").children(formatRecapNumber(figure.value)),
            ),
        ),
      ),
      recap.topTracks.length > 0 &&
        recapList(h, {
          id: "recap-top-tracks",
          title: t("recap.topTracks"),
          rows: recap.topTracks.map((track) => ({
            key: track.trackId,
            primary: track.title,
            secondary: track.artists,
          })),
        }),
      recap.topArtists.length > 0 &&
        recapList(h, {
          id: "recap-top-artists",
          title: t("recap.topArtists"),
          rows: recap.topArtists.map((artist) => ({
            key: artist.name,
            primary: artist.name,
            secondary: "",
          })),
        }),
      h.p.class("recap-card-foot").children(recapFooter(recap)),
    );

const RecapPageNoDeps = Html.component({
  name: "RecapPage",
  restore: false,
  props: RecapPageProps,
  model: Schema.Struct({}),
  message: RecapPageMessage,
  queries: {
    recap: { query: GetRecap, args: ({ props }) => ({ year: props.year }) },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) => $.run(RetryRecap.make({ year: $.props.year })),
    ClickedDownload: ($, { recap }) => $.run(DownloadRecap.make({ recap })),
    ClickedShare: ($, { recap }) => $.run(ShareRecap.make({ recap })),
    FailedExport: ($) =>
      $.run(ShowToast.make({ message: t("recap.exportFailed"), tone: "danger" })),
  },
  head: ({ props }) => [Head.title(`${t("recap.title", { year: props.year })} · sonar`)],
  view: (h) => {
    const year = h.props.year;
    const result = h.queries.recap;
    const exporting = h.isRunning(DownloadRecap) || h.isRunning(ShareRecap);
    return h.section.class("recap").children(
      PageHead(h, {
        title: t("recap.title", { year }),
        actions: [
          year > MIN_RECAP_YEAR &&
            yearLink(h, { year: year - 1, label: t("recap.previousYear"), direction: "previous" }),
          year < h.props.currentYear &&
            yearLink(h, { year: year + 1, label: t("recap.nextYear"), direction: "next" }),
        ],
      }),
      AsyncResult.match(result, {
        onInitial: () =>
          h.div
            .class("skeleton-list")
            .attr("aria-busy", "true")
            .children(Array.from({ length: 6 }, () => h.div.class("skeleton", "skeleton-row"))),
        onFailure: () =>
          h.div
            .class("empty-state")
            .attr("role", "alert")
            .children(
              h.strong(t("recap.error")),
              h.button
                .attr("type", "button")
                .class("btn", "btn-secondary")
                .disabled(h.isRunning(RetryRecap))
                .on("click", RecapPageMessage.ClickedRetry())
                .children(t("recap.retry")),
            ),
        onSuccess: ({ value }) =>
          value.plays === 0
            ? h.div
                .class("empty-state")
                .children(
                  h.strong(t("recap.emptyTitle", { year })),
                  h.p(t("recap.emptyBody")),
                  h.a
                    .attr("href", "/library")
                    .class("btn", "btn-primary")
                    .children(t("recap.emptyCta")),
                )
            : h.div.class("recap-layout").children(
                recapCard(h, value),
                h.div.class("recap-actions").children(
                  h.button
                    .attr("type", "button")
                    .class("btn", "btn-primary")
                    .disabled(exporting)
                    .on("click", RecapPageMessage.ClickedDownload({ recap: value }))
                    .children(t("recap.download")),
                  shareSupported &&
                    h.button
                      .attr("type", "button")
                      .class("btn", "btn-secondary")
                      .disabled(exporting)
                      .on("click", RecapPageMessage.ClickedShare({ recap: value }))
                      .children(t("recap.share")),
                ),
              ),
      }),
    );
  },
});

export const RecapPage = RecapPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetRecap.layer, RetryRecap.layer)),
);
