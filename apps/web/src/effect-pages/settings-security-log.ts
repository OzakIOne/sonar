import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { For, Show, component } from "sigil/render";
import { computed, fromStream, watch } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure } from "./queries.ts";
import { SecurityEvent, SecurityEventList } from "./schemas.ts";
import { securityEventSentence } from "./settings-security-format.ts";
import { securityRefresh } from "./settings-security-refresh.ts";
import { t } from "../lib/locale.ts";

const titleId = "security-log-title";
const PAGE_SIZE = 20;

const styles = {
  list: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  row: css.class({
    padding: "2",
    borderRadius: "sm",
    backgroundColor: "surface2",
    fontSize: "xs",
    lineHeight: 1.5,
    overflowWrap: "anywhere",
  }),
  actions: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
  moreError: css.class({ margin: "0", fontSize: "xs", color: "danger" }),
};

type SecurityEventValue = typeof SecurityEvent.Type;

const mergeEvents = (
  existing: ReadonlyArray<SecurityEventValue>,
  incoming: ReadonlyArray<SecurityEventValue>,
): ReadonlyArray<SecurityEventValue> => {
  const seen = new Set(existing.map((event) => event.id));
  const merged = [...existing];
  for (const event of incoming) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    merged.push(event);
  }
  return merged;
};

const LogState = State({
  Loading: {},
  Failed: {},
  Ready: {
    events: Schema.Array(SecurityEvent),
    total: Schema.Number,
    nextOffset: Schema.Number,
    hasMore: Schema.Boolean,
    moreFailed: Schema.Boolean,
  },
  LoadingMore: {
    events: Schema.Array(SecurityEvent),
    total: Schema.Number,
    nextOffset: Schema.Number,
  },
});

const LogEvent = Event({
  LoadMore: {},
  Retry: {},
  Refresh: {},
  $LoadedInitial: { page: SecurityEventList },
  $FailedInitial: {},
  $LoadedMore: { page: SecurityEventList },
  $FailedMore: {},
});

const fetchPage = (offset: number) =>
  fetchFailure(() => api.security.events({ limit: PAGE_SIZE, offset })).pipe(
    Effect.flatMap(decodeInto(SecurityEventList)),
  );

const makeLogMachine = () =>
  Machine.make({
    name: "settings-security-log",
    state: LogState,
    event: LogEvent,
    initial: () => LogState.Loading,
  })
    .task(LogState.Loading, () =>
      fetchPage(0).pipe(
        Effect.match({
          onSuccess: (page) => LogEvent.$LoadedInitial({ page }),
          onFailure: () => LogEvent.$FailedInitial,
        }),
      ),
    )
    .on(LogState.Loading, LogEvent.$LoadedInitial, ({ event }) =>
      LogState.Ready({
        events: event.page.items,
        total: event.page.total,
        nextOffset: event.page.offset + event.page.items.length,
        hasMore:
          event.page.items.length > 0 &&
          event.page.offset + event.page.items.length < event.page.total,
        moreFailed: false,
      }),
    )
    .on(LogState.Loading, LogEvent.$FailedInitial, () => LogState.Failed)
    .on(LogState.Failed, LogEvent.Retry, () => LogState.Loading)
    .on(LogState.Ready, LogEvent.LoadMore, ({ state }) =>
      state.hasMore
        ? LogState.LoadingMore({
            events: state.events,
            total: state.total,
            nextOffset: state.nextOffset,
          })
        : state,
    )
    .task(LogState.LoadingMore, ({ state }) =>
      fetchPage(state.nextOffset).pipe(
        Effect.match({
          onSuccess: (page) => LogEvent.$LoadedMore({ page }),
          onFailure: () => LogEvent.$FailedMore,
        }),
      ),
    )
    .on(LogState.LoadingMore, LogEvent.$LoadedMore, ({ state, event }) => {
      const nextOffset = event.page.offset + event.page.items.length;
      return LogState.Ready({
        events: mergeEvents(state.events, event.page.items),
        total: event.page.total,
        nextOffset,
        hasMore: event.page.items.length > 0 && nextOffset < event.page.total,
        moreFailed: false,
      });
    })
    .on(LogState.LoadingMore, LogEvent.$FailedMore, ({ state }) =>
      LogState.Ready({
        events: state.events,
        total: state.total,
        nextOffset: state.nextOffset,
        hasMore: true,
        moreFailed: true,
      }),
    )
    .on(
      [LogState.Loading, LogState.Failed, LogState.Ready, LogState.LoadingMore],
      LogEvent.Refresh,
      () => LogState.Loading,
    );

export const SettingsSecurityLog = component(() =>
  Effect.gen(function* () {
    const machine = yield* useMachine(makeLogMachine());
    const generation = yield* fromStream(securityRefresh.changes, securityRefresh.current());
    let lastGeneration = generation();
    watch(() => {
      const next = generation();
      if (next === lastGeneration) return;
      lastGeneration = next;
      machine.send.Refresh();
    });

    const events = computed(() => {
      const state = machine.state();
      return state._tag === "Ready" || state._tag === "LoadingMore" ? state.events : [];
    });
    const loading = computed(() => machine.matches("Loading"));
    const failed = computed(() => machine.matches("Failed"));
    const hasEvents = computed(() => events().length > 0);
    const empty = computed(() => {
      const state = machine.state();
      return state._tag === "Ready" && state.events.length === 0;
    });
    const hasMore = computed(() => {
      const state = machine.state();
      if (state._tag === "LoadingMore") return true;
      return state._tag === "Ready" && state.hasMore;
    });
    const moreFailed = computed(() => {
      const state = machine.state();
      return state._tag === "Ready" && state.moreFailed;
    });
    const loadingMore = computed(() => machine.matches("LoadingMore"));

    const eventRow = (event: SecurityEventValue) =>
      h.li({ class: styles.row }, securityEventSentence(event));

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": titleId,
      },
      h.h3({ id: titleId }, t("settings.security.logTitle")),
      h.p({ class: `muted ${ui.muted}` }, t("settings.security.logHint")),
      Show({
        when: loading,
        children: () => SkeletonRows(3),
      }),
      Show({
        when: failed,
        children: () =>
          LoadError({
            message: t("settings.security.logLoadFailed"),
            onRetry: () => machine.send.Retry(),
          }),
      }),
      Show({
        when: empty,
        children: () => h.p({ class: `muted ${ui.muted}` }, t("settings.security.logEmpty")),
      }),
      Show({
        when: hasEvents,
        children: () => [
          h.ul(
            { class: styles.list, "aria-labelledby": titleId },
            For({
              each: events,
              key: (event) => event.id,
              children: eventRow,
            }),
          ),
          Show({
            when: moreFailed,
            children: () =>
              h.p(
                { class: `field-error ${styles.moreError}`, role: "alert" },
                t("settings.security.logMoreFailed"),
              ),
          }),
          Show({
            when: hasMore,
            children: () =>
              h.div(
                { class: styles.actions },
                h.button(
                  {
                    type: "button",
                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                    disabled: loadingMore,
                    onClick: () => machine.send.LoadMore(),
                  },
                  t("settings.security.logLoadMore"),
                ),
              ),
          }),
        ],
      }),
    );
  }),
);
