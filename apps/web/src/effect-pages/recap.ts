import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schedule, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, Show } from "sigil/render";
import { Route } from "sigil/router";
import { libraryRoute, recapRoute } from "../app-route.ts";
import { css } from "../design.ts";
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
import { showToast } from "../lib/toast.ts";
import { PageHead, ui } from "./page-kit.ts";
import { type ApiFailure, fetchFailure, trackOrMissing } from "./queries.ts";

const t = createTranslator("fr");

const recapKeys = Route.keys<{ year: number }>();

const PLAYS_PAGE_SIZE = 200;
const HYDRATION_CONCURRENCY = 6;
const RATE_LIMIT_RETRIES = 4;

const styles = {
  layout: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "4",
    alignItems: "flex-start",
  }),
  card: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "4",
    padding: "6",
    borderRadius: "lg",
    backgroundColor: "surface1",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    width: "full",
    maxWidth: "560px",
  }),
  brand: css.class({
    margin: "0",
    fontSize: "xs",
    fontWeight: "semibold",
    color: "accent",
    textTransform: "uppercase",
    letterSpacing: "0.08em",
  }),
  year: css.class({
    margin: "0",
    fontSize: "2xl",
    fontWeight: "bold",
    lineHeight: 1.1,
  }),
  figures: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "4",
    margin: "0",
  }),
  label: css.class({
    margin: "0",
    fontSize: "xs",
    color: "fgMuted",
  }),
  figure: css.class({
    margin: "0",
    fontSize: "xl",
    fontWeight: "semibold",
  }),
  list: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
};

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

const GetRecapQuery = Query.make({
  name: "recap/GetRecap",
  arg: Schema.Struct({ year: Schema.Number }),
  lookup: ({ year }) => {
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
  },
  keys: ({ year }) => [recapKeys("year", year)],
  staleTime: 300_000,
});

const ExportState = State({
  Idle: {},
  Exporting: { mode: Schema.Literals(["download", "share"]), recap: Recap },
});

const ExportEvent = Event({
  Download: { recap: Recap },
  Share: { recap: Recap },
  $Done: {},
});

const exportMachine = Machine.make({
  name: "recap-export",
  state: ExportState,
  event: ExportEvent,
  initial: ExportState.Idle,
})
  .on(ExportState.Idle, ExportEvent.Download, ({ event }) =>
    ExportState.Exporting({ mode: "download", recap: event.recap }),
  )
  .on(ExportState.Idle, ExportEvent.Share, ({ event }) =>
    ExportState.Exporting({ mode: "share", recap: event.recap }),
  )
  .on(ExportState.Exporting, ExportEvent.$Done, () => ExportState.Idle)
  .task(ExportState.Exporting, ({ state }) =>
    (state.mode === "download" ? downloadRecapCard(state.recap) : shareRecapCard(state.recap)).pipe(
      Effect.matchEffect({
        onSuccess: () => Effect.succeed(ExportEvent.$Done),
        onFailure: () =>
          showToast({ message: t("recap.exportFailed"), tone: "danger" }).pipe(
            Effect.as(ExportEvent.$Done),
          ),
      }),
    ),
  );

const shareSupported = canShareRecapImage();

const YearLink = (options: {
  readonly year: number;
  readonly label: string;
  readonly direction: "previous" | "next";
}) =>
  h.a(
    {
      href: recapRoute.href({ search: { year: String(options.year) } }),
      class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
      "aria-label": `${options.label} ${options.year}`,
    },
    options.direction === "previous" ? `← ${options.year}` : `${options.year} →`,
  );

const RecapList = (options: {
  readonly id: string;
  readonly title: string;
  readonly rows: ReadonlyArray<{
    readonly key: string;
    readonly primary: string;
    readonly secondary: string;
  }>;
}) =>
  h.section(
    { class: `recap-card-list ${styles.list}`, "aria-labelledby": options.id },
    h.h2({ id: options.id, class: `recap-card-label ${styles.label}` }, options.title),
    h.ol(
      ...options.rows.map((row) =>
        h.li(
          h.span({ class: "recap-card-primary" }, row.primary),
          row.secondary.length > 0
            ? h.span({ class: `recap-card-secondary ${ui.muted}` }, ` · ${row.secondary}`)
            : null,
        ),
      ),
    ),
  );

const RecapCard = (recap: Recap) =>
  h.article(
    {
      class: `recap-card ${styles.card}`,
      "aria-label": t("recap.cardLabel", { year: recap.year }),
    },
    h.p({ class: `recap-card-brand ${styles.brand}` }, t("recap.brand")),
    h.p({ class: `recap-card-year ${styles.year}` }, String(recap.year)),
    h.dl(
      { class: `recap-card-figures ${styles.figures}` },
      ...[
        { value: recap.minutes, label: t("recap.minutes") },
        { value: recap.distinctTracks, label: t("recap.tracks") },
      ].map((figure) =>
        h.div(
          h.dt({ class: `recap-card-label ${styles.label}` }, figure.label),
          h.dd({ class: `recap-card-figure ${styles.figure}` }, formatRecapNumber(figure.value)),
        ),
      ),
    ),
    recap.topTracks.length > 0
      ? RecapList({
          id: "recap-top-tracks",
          title: t("recap.topTracks"),
          rows: recap.topTracks.map((track) => ({
            key: track.trackId,
            primary: track.title,
            secondary: track.artists,
          })),
        })
      : null,
    recap.topArtists.length > 0
      ? RecapList({
          id: "recap-top-artists",
          title: t("recap.topArtists"),
          rows: recap.topArtists.map((artist) => ({
            key: artist.name,
            primary: artist.name,
            secondary: "",
          })),
        })
      : null,
    h.p({ class: `recap-card-foot ${ui.muted}` }, recapFooter(recap)),
  );

export const RecapPage = component(
  (props: { readonly year: number; readonly currentYear: number }) =>
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity;
      const run = yield* FiberSet.makeRuntime();
      const result = yield* GetRecapQuery.use(() => ({ year: props.year }));
      const exporting = yield* useMachine(exportMachine);
      const isExporting = () => exporting.matches("Exporting");

      if (globalThis.document !== undefined) {
        globalThis.document.title = `${t("recap.title", { year: props.year })} · sonar`;
      }

      const onRetry = () => {
        void run(reactivity.invalidate([recapKeys("year", props.year)]));
      };

      return h.section(
        { class: `recap ${ui.page}` },
        PageHead({
          title: t("recap.title", { year: props.year }),
          actions: [
            props.year > MIN_RECAP_YEAR
              ? YearLink({
                  year: props.year - 1,
                  label: t("recap.previousYear"),
                  direction: "previous",
                })
              : null,
            props.year < props.currentYear
              ? YearLink({
                  year: props.year + 1,
                  label: t("recap.nextYear"),
                  direction: "next",
                })
              : null,
          ],
        }),
        Show({
          when: () => AsyncResult.isFailure(result()),
          children: () =>
            h.div(
              { class: `empty-state ${ui.emptyState}`, role: "alert" },
              h.strong(t("recap.error")),
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                  onClick: onRetry,
                },
                t("recap.retry"),
              ),
            ),
          fallback: Show({
            when: () => {
              const current = result();
              return AsyncResult.isSuccess(current) ? current.value : null;
            },
            fallback: h.div(
              { class: `skeleton-list ${ui.skeletonList}`, "aria-busy": "true" },
              ...Array.from({ length: 6 }, () =>
                h.div({ class: `skeleton skeleton-row ${ui.skeletonRow}` }),
              ),
            ),
            children: (value) =>
              Show({
                when: () => value().plays === 0,
                children: () =>
                  h.div(
                    { class: `empty-state ${ui.emptyState}` },
                    h.strong(t("recap.emptyTitle", { year: props.year })),
                    h.p(t("recap.emptyBody")),
                    h.a(
                      {
                        href: libraryRoute.href(),
                        class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                      },
                      t("recap.emptyCta"),
                    ),
                  ),
                fallback: () =>
                  h.div(
                    { class: `recap-layout ${styles.layout}` },
                    RecapCard(value()),
                    h.div(
                      { class: `recap-actions ${styles.actions}` },
                      h.button(
                        {
                          type: "button",
                          class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                          disabled: isExporting,
                          onClick: () => exporting.send.Download({ recap: value() }),
                        },
                        t("recap.download"),
                      ),
                      shareSupported
                        ? h.button(
                            {
                              type: "button",
                              class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                              disabled: isExporting,
                              onClick: () => exporting.send.Share({ recap: value() }),
                            },
                            t("recap.share"),
                          )
                        : null,
                    ),
                  ),
              }),
          }),
        }),
      );
    }),
);
