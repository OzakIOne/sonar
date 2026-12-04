import { Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Clock, Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { groupHistoryByDay, type HistoryDayLabel } from "../lib/history.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";
import { TrackList } from "./track-list.ts";

const t = createTranslator("fr");

const HISTORY_PAGE_SIZE = 50;
const HYDRATION_CONCURRENCY = 6;

const HistoryEntry = Schema.Struct({
  playId: Schema.String,
  playedAt: Schema.String,
  track: Track,
});

const HistoryPlaysPage = Schema.Struct({
  entries: Schema.Array(HistoryEntry),
  total: Schema.Number,
  fetched: Schema.Number,
  nextOffset: Schema.Number,
  fetchedAt: Schema.Number,
});

const decodeHistoryPage = (value: unknown) =>
  Schema.decodeUnknownEffect(HistoryPlaysPage)(value).pipe(
    Effect.mapError(
      (issue) => new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 }),
    ),
  );

const trackById = (trackId: string) =>
  Effect.tryPromise(() => api.library.track(trackId)).pipe(Effect.option);

const fetchHistoryPage = Effect.fn("History.fetchPage")(function* (offset: number) {
  const plays = yield* fetchFailure(() =>
    api.scrobbles.list({ sort: "-playedAt", limit: HISTORY_PAGE_SIZE, offset }),
  );
  const trackIds = [...new Set(plays.items.map((play) => play.trackId))];
  const tracks = yield* Effect.forEach(trackIds, trackById, {
    concurrency: HYDRATION_CONCURRENCY,
  });
  const found = tracks.flatMap((track) => (Option.isSome(track) ? [track.value] : []));
  const entries = plays.items.flatMap((play) => {
    const track = found.find((candidate) => candidate.id === play.trackId);
    return track === undefined ? [] : [{ playId: play.id, playedAt: play.playedAt, track }];
  });
  const fetchedAt = yield* Clock.currentTimeMillis;
  return yield* decodeHistoryPage({
    entries,
    total: plays.total,
    fetched: plays.items.length,
    nextOffset: offset + plays.items.length,
    fetchedAt,
  });
});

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
  static readonly layer = this.toLayer((_, cursor) =>
    fetchHistoryPage(Option.getOrElse(cursor, () => 0)),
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
              props: { tracks: [...day.tracks], label: dayLabel(day.label), showAlbum: true },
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
