import { Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Cache, Clock, Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { groupHistoryByDay, type HistoryDayLabel } from "../lib/history.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";
import { TrackList } from "./track-list.ts";

const t = createTranslator("fr");

const HISTORY_PAGE_SIZE = 50;
const HYDRATION_CONCURRENCY = 6;
const TRACK_CACHE_CAPACITY = 500;

const HistoryPlay = Schema.Struct({
  playId: Schema.String,
  playedAt: Schema.String,
  track: Track,
});

const HistoryPlaysPage = Schema.Struct({
  entries: Schema.Array(HistoryPlay),
  total: Schema.Number,
  fetched: Schema.Number,
  nextOffset: Schema.Number,
  fetchedAt: Schema.Number,
});

const trackOrMissing = (trackId: string) =>
  fetchFailure(() => api.library.track(trackId)).pipe(
    Effect.map(Option.some),
    Effect.catchIf(
      (failure) => failure.status === 404,
      () => Effect.succeed(Option.none()),
    ),
  );

class ListHistory extends Query.InfiniteService<ListHistory>()("history/ListHistory", {
  args: {},
  page: HistoryPlaysPage,
  items: (page) => page.entries,
  key: (entry) => entry.playId,
  error: ApiFailure,
  cursor: Schema.Number,
  next: (lastPage) =>
    lastPage.fetched > 0 && lastPage.nextOffset < lastPage.total
      ? Option.some(lastPage.nextOffset)
      : Option.none(),
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tracks = yield* Cache.make({
        lookup: trackOrMissing,
        capacity: TRACK_CACHE_CAPACITY,
        timeToLive: "5 minutes",
      });
      return Effect.fn("History.fetchPage")(function* (_: object, cursor: Option.Option<number>) {
        const offset = Option.getOrElse(cursor, () => 0);
        const plays = yield* fetchFailure(() =>
          api.scrobbles.list({ sort: "-playedAt", limit: HISTORY_PAGE_SIZE, offset }),
        );
        const trackIds = [...new Set(plays.items.map((play) => play.trackId))];
        const found = yield* Effect.forEach(
          trackIds,
          (trackId) =>
            Cache.get(tracks, trackId).pipe(
              Effect.tapError(() => Cache.invalidate(tracks, trackId)),
            ),
          { concurrency: HYDRATION_CONCURRENCY },
        );
        const byId = new Map(
          found.flatMap((track) => (Option.isSome(track) ? [[track.value.id, track.value]] : [])),
        );
        const entries = plays.items.flatMap((play) => {
          const track = byId.get(play.trackId);
          return track === undefined ? [] : [{ playId: play.id, playedAt: play.playedAt, track }];
        });
        return {
          entries,
          total: plays.total,
          fetched: plays.items.length,
          nextOffset: offset + plays.items.length,
          fetchedAt: yield* Clock.currentTimeMillis,
        };
      });
    }),
  );
}

const HistoryPageMessage = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedRetry: {},
});

type HistoryResult = AsyncResult.AsyncResult<
  Component.InfiniteData<typeof ListHistory>,
  ApiFailure
>;

const moreTag = (result: HistoryResult): "End" | "Available" | "Loading" | "Failed" =>
  AsyncResult.isSuccess(result) ? result.value.more._tag : "End";

const dayFormat = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

const dayLabel = (label: HistoryDayLabel): string => {
  if (label.kind === "today") return t("history.today");
  if (label.kind === "yesterday") return t("history.yesterday");
  return dayFormat.format(label.date);
};

const skeletonRows = <Msg>(h: Html.H<Msg>) =>
  h.div
    .class("skeleton-list")
    .attr("aria-hidden", "true")
    .children(Array.from({ length: 6 }, () => h.div.class("skeleton", "skeleton-row")));

const HistoryPageNoDeps = Html.component({
  name: "HistoryPage",
  restore: false,
  model: Schema.Struct({}),
  message: HistoryPageMessage,
  queries: {
    plays: { query: ListHistory, args: () => ({}) },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedLoadMore: ($) =>
      moreTag($.queries.plays) === "Available" ? $.loadMore("plays") : $.reset("plays"),
    ClickedRetry: ($) => $.reset("plays"),
  },
  view: (h) => {
    const result = h.queries.plays;
    const phase = AsyncResult.isFailure(result)
      ? "error"
      : AsyncResult.isSuccess(result)
        ? "ready"
        : "loading";
    const entries = AsyncResult.isSuccess(result) ? result.value.items : [];
    const fetchedAt = AsyncResult.isSuccess(result) ? (result.value.pages[0]?.fetchedAt ?? 0) : 0;
    const days = groupHistoryByDay({ entries, now: new Date(fetchedAt) });
    const more = moreTag(result);
    return h.section.class("history").children(
      h.header.class("page-head").children(h.div(h.h1(t("history.title")))),
      phase === "error" &&
        h.div
          .class("empty-state")
          .attr("role", "alert")
          .children(
            h.strong(t("history.error")),
            h.button
              .attr("type", "button")
              .class("btn", "btn-secondary")
              .on("click", HistoryPageMessage.ClickedRetry())
              .children(t("history.retry")),
          ),
      phase === "loading" && skeletonRows(h),
      phase === "ready" &&
        days.length === 0 &&
        h.div
          .class("empty-state")
          .children(
            h.strong(t("history.emptyTitle")),
            h.p(t("history.emptyBody")),
            h.a
              .attr("href", "/library")
              .class("btn", "btn-primary")
              .children(t("history.emptyCta")),
          ),
      days.map((day) =>
        h.section
          .key(day.key)
          .class("history-day")
          .attr("aria-labelledby", `history-day-${day.key}`)
          .children(
            h.h2.attr("id", `history-day-${day.key}`).children(dayLabel(day.label)),
            TrackList(h, {
              key: `history-${day.key}`,
              props: {
                tracks: [...day.tracks],
                label: dayLabel(day.label),
                showAlbum: true,
                listShortcuts: false,
              },
            }),
          ),
      ),
      phase === "ready" &&
        (more === "Available" || more === "Loading" || more === "Failed") &&
        h.div.class("library-more").children(
          h.button
            .attr("type", "button")
            .class("btn", "btn-secondary")
            .disabled(more === "Loading")
            .on("click", HistoryPageMessage.ClickedLoadMore())
            .children(more === "Loading" ? t("history.loading") : t("history.loadMore")),
        ),
    );
  },
});

export const HistoryPage = HistoryPageNoDeps.pipe(Component.provide(ListHistory.layer));
