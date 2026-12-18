import { createTranslator } from "@sonar/i18n";
import { Cache, Clock, Effect, Option, Schema } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { For, component } from "sigil/render";
import { computed } from "sigil/signal";
import { libraryRoute, recapRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { groupHistoryByDay, type HistoryDayLabel } from "../lib/history.ts";
import { LinkButton, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { fetchFailure, trackOrMissing } from "./queries.ts";
import { Track } from "./schemas.ts";
import { TrackList } from "./track-list.ts";
import { TrackSelectionBar, useTrackSelection } from "./track-selection.ts";

const t = createTranslator("fr");

const HISTORY_PAGE_SIZE = 50;
const HYDRATION_CONCURRENCY = 6;
const TRACK_CACHE_CAPACITY = 500;

const styles = {
  day: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  dayTitle: css.class({
    margin: "0",
    fontSize: "md",
    fontWeight: "semibold",
    color: "fg",
  }),
};

const HistoryPlay = Schema.Struct({
  playId: Schema.String,
  playedAt: Schema.String,
  track: Track,
});

type HistoryPlay = typeof HistoryPlay.Type;

const HistoryPageData = Schema.Struct({
  entries: Schema.Array(HistoryPlay),
  total: Schema.Number,
  fetched: Schema.Number,
  nextOffset: Schema.Number,
  fetchedAt: Schema.Number,
});

type HistoryPageData = typeof HistoryPageData.Type;

const HistoryState = State({
  Loading: {},
  Failed: {},
  Ready: {
    entries: Schema.Array(HistoryPlay),
    total: Schema.Number,
    nextOffset: Schema.Number,
    fetchedAt: Schema.Number,
    hasMore: Schema.Boolean,
    moreFailed: Schema.Boolean,
  },
  LoadingMore: {
    entries: Schema.Array(HistoryPlay),
    total: Schema.Number,
    nextOffset: Schema.Number,
    fetchedAt: Schema.Number,
  },
});

const HistoryEvent = Event({
  LoadMore: {},
  Retry: {},
  $LoadedInitial: { page: HistoryPageData },
  $FailedInitial: {},
  $LoadedMore: { page: HistoryPageData },
  $FailedMore: {},
});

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

const mergeEntries = (
  existing: ReadonlyArray<HistoryPlay>,
  incoming: ReadonlyArray<HistoryPlay>,
): ReadonlyArray<HistoryPlay> => {
  const seen = new Set(existing.map((entry) => entry.playId));
  const merged = [...existing];
  for (const entry of incoming) {
    if (!seen.has(entry.playId)) {
      seen.add(entry.playId);
      merged.push(entry);
    }
  }
  return merged;
};

export const HistoryPage = component(() =>
  Effect.gen(function* () {
    const tracks = yield* Cache.make({
      lookup: trackOrMissing,
      capacity: TRACK_CACHE_CAPACITY,
      timeToLive: "5 minutes",
    });

    const fetchPage = Effect.fn("History.fetchPage")(function* (offset: number) {
      const plays = yield* fetchFailure(() =>
        api.scrobbles.list({ sort: "-playedAt", limit: HISTORY_PAGE_SIZE, offset }),
      );
      const trackIds = [...new Set(plays.items.map((play) => play.trackId))];
      const found = yield* Effect.forEach(
        trackIds,
        (trackId) =>
          Cache.get(tracks, trackId).pipe(Effect.tapError(() => Cache.invalidate(tracks, trackId))),
        { concurrency: HYDRATION_CONCURRENCY },
      );
      const byId = new Map(
        found.flatMap((track) => (Option.isSome(track) ? [[track.value.id, track.value]] : [])),
      );
      const entries = plays.items.flatMap((play) => {
        const track = byId.get(play.trackId);
        return track === undefined ? [] : [{ playId: play.id, playedAt: play.playedAt, track }];
      });
      const fetchedAt = yield* Clock.currentTimeMillis;
      return {
        entries,
        total: plays.total,
        fetched: plays.items.length,
        nextOffset: offset + plays.items.length,
        fetchedAt,
      };
    });

    const machine = Machine.make({
      name: "history-page",
      state: HistoryState,
      event: HistoryEvent,
      initial: () => HistoryState.Loading,
    })
      .task(HistoryState.Loading, () =>
        fetchPage(0).pipe(
          Effect.match({
            onSuccess: (page) => HistoryEvent.$LoadedInitial({ page }),
            onFailure: () => HistoryEvent.$FailedInitial,
          }),
        ),
      )
      .on(HistoryState.Loading, HistoryEvent.$LoadedInitial, ({ event }) =>
        HistoryState.Ready({
          entries: event.page.entries,
          total: event.page.total,
          nextOffset: event.page.nextOffset,
          fetchedAt: event.page.fetchedAt,
          hasMore: event.page.fetched > 0 && event.page.nextOffset < event.page.total,
          moreFailed: false,
        }),
      )
      .on(HistoryState.Loading, HistoryEvent.$FailedInitial, () => HistoryState.Failed)
      .on(HistoryState.Failed, HistoryEvent.Retry, () => HistoryState.Loading)
      .on(HistoryState.Ready, HistoryEvent.LoadMore, ({ state }) =>
        state.hasMore
          ? HistoryState.LoadingMore({
              entries: state.entries,
              total: state.total,
              nextOffset: state.nextOffset,
              fetchedAt: state.fetchedAt,
            })
          : state,
      )
      .task(HistoryState.LoadingMore, ({ state }) =>
        fetchPage(state.nextOffset).pipe(
          Effect.match({
            onSuccess: (page) => HistoryEvent.$LoadedMore({ page }),
            onFailure: () => HistoryEvent.$FailedMore,
          }),
        ),
      )
      .on(HistoryState.LoadingMore, HistoryEvent.$LoadedMore, ({ state, event }) =>
        HistoryState.Ready({
          entries: mergeEntries(state.entries, event.page.entries),
          total: event.page.total,
          nextOffset: event.page.nextOffset,
          fetchedAt: state.fetchedAt,
          hasMore: event.page.fetched > 0 && event.page.nextOffset < event.page.total,
          moreFailed: false,
        }),
      )
      .on(HistoryState.LoadingMore, HistoryEvent.$FailedMore, ({ state }) =>
        HistoryState.Ready({
          entries: state.entries,
          total: state.total,
          nextOffset: state.nextOffset,
          fetchedAt: state.fetchedAt,
          hasMore: true,
          moreFailed: true,
        }),
      );

    const handle = yield* useMachine(machine);
    const selection = yield* useTrackSelection();

    const days = computed(() => {
      const current = handle.state();
      if (current._tag !== "Ready" && current._tag !== "LoadingMore") return [];
      return groupHistoryByDay({
        entries: current.entries,
        now: new Date(current.fetchedAt),
      });
    });

    const showLoadMore = computed(() => {
      const current = handle.state();
      if (current._tag === "LoadingMore") return true;
      return current._tag === "Ready" && current.hasMore;
    });

    return h.section(
      { class: `history ${ui.page}` },
      PageHead({
        title: t("history.title"),
        actions: LinkButton({ href: recapRoute.href(), label: t("recap.entry"), primary: false }),
      }),
      () => {
        const current = handle.state();
        if (current._tag === "Failed") {
          return h.div(
            { class: `empty-state ${ui.emptyState}`, role: "alert" },
            h.strong(t("history.error")),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                onClick: () => handle.send.Retry(),
              },
              t("history.retry"),
            ),
          );
        }
        if (current._tag === "Loading") {
          return SkeletonRows(6);
        }
        if (days().length === 0) {
          return h.div(
            { class: `empty-state ${ui.emptyState}` },
            h.strong(t("history.emptyTitle")),
            h.p(t("history.emptyBody")),
            h.a(
              {
                href: libraryRoute.href(),
                class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
              },
              t("history.emptyCta"),
            ),
          );
        }
        return null;
      },
      For({
        each: days,
        key: (day) => day.key,
        children: (day) =>
          h.section(
            {
              class: `history-day ${styles.day}`,
              "aria-labelledby": `history-day-${day.key}`,
            },
            h.h2({ id: `history-day-${day.key}`, class: styles.dayTitle }, dayLabel(day.label)),
            TrackList({
              tracks: () => days().find((candidate) => candidate.key === day.key)?.tracks ?? [],
              label: dayLabel(day.label),
              showAlbum: true,
              listShortcuts: false,
              selection,
            }),
          ),
      }),
      () =>
        showLoadMore()
          ? h.div(
              { class: `library-more ${ui.libraryMore}` },
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                  disabled: () => handle.matches("LoadingMore"),
                  onClick: () => handle.send.LoadMore(),
                },
                () =>
                  handle.matches("LoadingMore") ? t("history.loading") : t("history.loadMore"),
              ),
            )
          : null,
      TrackSelectionBar({ selection, tracks: () => days().flatMap((day) => day.tracks) }),
    );
  }),
);
