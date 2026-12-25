import type { MessageKey } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { Route } from "sigil/router";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration } from "../lib/format.ts";
import { showToast } from "../lib/toast.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { type ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import {
  AcquisitionProvider,
  AcquisitionRequest,
  AcquisitionStatus,
  DiscoverResult,
} from "./schemas.ts";
import { DiscogsExplorer } from "./discogs-explorer.ts";
import { Recommendations } from "./recommendations.ts";
import type { SelectionScope } from "./scoped-play.ts";
import { WeeklyMix } from "./weekly-mix.ts";
import { t } from "../lib/locale.ts";

const discoverKeys = Route.keys<{
  search: string;
  acquisitions: void;
}>();

const DiscoverResultsPage = Schema.Struct({ items: Schema.Array(DiscoverResult) });
const AcquisitionListPage = Schema.Struct({ items: Schema.Array(AcquisitionRequest) });

type AcquisitionStatusValue = typeof AcquisitionStatus.Type;

const styles = {
  form: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  section: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  sectionHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    paddingBlock: "2",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  title: css.class({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1",
  }),
  duration: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    color: "fgMuted",
  }),
};

const isSettledAcquisition = (status: AcquisitionStatusValue): boolean =>
  status === "done" || status === "failed" || status === "canceled";

const statusKeys: Readonly<Record<AcquisitionStatusValue, MessageKey>> = {
  queued: "discover.status.queued",
  resolving: "discover.status.resolving",
  downloading: "discover.status.downloading",
  importing: "discover.status.importing",
  done: "discover.status.done",
  failed: "discover.status.failed",
  canceled: "discover.status.canceled",
};

const statusLabel = (status: AcquisitionStatusValue): string => t(statusKeys[status]);

export const SearchDiscoverQuery = Query.make({
  name: "catalogue/SearchDiscover",
  arg: Schema.Struct({ q: Schema.String }),
  lookup: ({ q }) => {
    const trimmed = q.trim();
    if (trimmed.length === 0) return Effect.succeed({ items: [] });
    return fetchFailure(() => api.discovery.search({ q: trimmed, limit: 25 })).pipe(
      Effect.flatMap((page) => decodeInto(DiscoverResultsPage)({ items: page.items })),
    );
  },
  keys: ({ q }) => [discoverKeys("search", q.trim())],
  staleTime: 30_000,
});

const ListAcquisitionsQuery = Query.make({
  name: "catalogue/ListAcquisitions",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.acquisition.list({ limit: 20 })).pipe(
      Effect.flatMap((page) => decodeInto(AcquisitionListPage)({ items: page.items })),
    ),
  keys: () => [discoverKeys("acquisitions")],
  staleTime: 5_000,
});

const resultKey = (provider: string, providerId: string): string => `${provider}:${providerId}`;

const searchFormMachine = valueMachine({
  name: "discover-search",
  schema: Schema.Struct({ query: Schema.String, submitted: Schema.String }),
  initial: { query: "", submitted: "" },
  events: {
    UpdatedQuery: { query: Schema.String },
    Submitted: {},
  },
  on: {
    UpdatedQuery: (state, { query }) => ({ ...state, query }),
    Submitted: (state) => ({ ...state, submitted: state.query.trim() }),
  },
});

const AcquireState = State({
  Idle: {},
  Acquiring: { provider: AcquisitionProvider, providerId: Schema.String },
});

const AcquireEvent = Event({
  Acquire: { provider: AcquisitionProvider, providerId: Schema.String },
  $Done: {},
});

const acquireMachine = Machine.make({
  name: "discover-acquire",
  state: AcquireState,
  event: AcquireEvent,
  initial: AcquireState.Idle,
})
  .on(AcquireState.Idle, AcquireEvent.Acquire, ({ event }) =>
    AcquireState.Acquiring({ provider: event.provider, providerId: event.providerId }),
  )
  .on(AcquireState.Acquiring, AcquireEvent.$Done, () => AcquireState.Idle)
  .task(AcquireState.Acquiring, ({ state }) =>
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity;
      return yield* fetchFailure(() =>
        api.acquisition.create({ provider: state.provider, providerId: state.providerId }),
      ).pipe(
        Effect.matchEffect({
          onSuccess: (outcome) => {
            if ("errorCode" in outcome && outcome.errorCode !== "duplicate") {
              return showToast({ message: t("discover.failed"), tone: "danger" }).pipe(
                Effect.as(AcquireEvent.$Done),
              );
            }
            const duplicate = "errorCode" in outcome;
            return reactivity.invalidate([discoverKeys("acquisitions")]).pipe(
              Effect.andThen(
                showToast({
                  message: duplicate ? t("discover.duplicate") : t("discover.sent"),
                  tone: duplicate ? "neutral" : "success",
                }),
              ),
              Effect.as(AcquireEvent.$Done),
            );
          },
          onFailure: () =>
            showToast({ message: t("discover.failed"), tone: "danger" }).pipe(
              Effect.as(AcquireEvent.$Done),
            ),
        }),
      );
    }),
  );

const failureOf = <Value>(
  result: AsyncResult.AsyncResult<Value, ApiFailure>,
): ApiFailure | undefined =>
  AsyncResult.isFailure(result) ? Option.getOrUndefined(AsyncResult.error(result)) : undefined;

export const DiscoverPage = component((props: { readonly scope: SelectionScope | null }) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const form = yield* useMachine(searchFormMachine);
    const acquire = yield* useMachine(acquireMachine);

    const queryText = form.select((state) => state.query);
    const submitted = form.select((state) => state.submitted);
    const busyKey = acquire.select((state) =>
      state._tag === "Acquiring" ? resultKey(state.provider, state.providerId) : "",
    );

    const resultsQuery = yield* SearchDiscoverQuery.use(() => ({ q: submitted() }));
    const requestsQuery = yield* ListAcquisitionsQuery.use(() => ({}));

    const searchError = computed(() => failureOf(resultsQuery()));
    const requests = computed(() => {
      const current = requestsQuery();
      return AsyncResult.isSuccess(current) ? current.value.items : [];
    });

    const onRetry = () => {
      const current = submitted();
      if (current.length > 0) {
        void run(reactivity.invalidate([discoverKeys("search", current)]));
      }
    };

    return h.section(
      { class: ui.page },
      PageHead({ title: t("discover.title") }),
      props.scope === null ? null : WeeklyMix(props.scope),
      props.scope === null ? null : Recommendations(props.scope),
      DiscogsExplorer(),
      h.form(
        {
          class: `panel query discover-form ${ui.card} ${styles.form}`,
          onSubmit: (event) => {
            event.preventDefault();
            form.send.Submitted();
          },
        },
        h.input({
          class: `input ${ui.input}`,
          type: "search",
          placeholder: t("discover.search.placeholder"),
          "aria-label": t("discover.search.label"),
          value: queryText,
          onInput: (event) => form.send.UpdatedQuery({ query: event.currentTarget.value }),
        }),
        h.button(
          { type: "submit", class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}` },
          t("discover.search.submit"),
        ),
      ),
      Show({
        when: () => submitted().length === 0,
        children: () => EmptyState({ text: t("discover.empty") }),
        fallback: Show({
          when: () => searchError() !== undefined,
          children: () =>
            Show({
              when: () => searchError()?.code === "provider_unavailable",
              children: () => EmptyState({ text: t("discover.noProvider") }),
              fallback: LoadError({
                message: t("error.loadFailed"),
                onRetry,
              }),
            }),
          fallback: Show({
            when: () => {
              const current = resultsQuery();
              return AsyncResult.isSuccess(current) ? current.value.items : null;
            },
            fallback: SkeletonRows(6),
            children: (items) =>
              Show({
                when: () => items().length === 0,
                children: () =>
                  EmptyState({ text: t("discover.noResults", { query: submitted() }) }),
                fallback: h.div(
                  { class: `discover-section ${styles.section}` },
                  h.div(
                    { class: `section-head ${styles.sectionHead}` },
                    h.h2({ class: ui.sectionTitle }, t("discover.results")),
                    h.span({ class: `muted ${ui.muted}` }, () =>
                      countLabel({ count: items().length, noun: "results" }),
                    ),
                  ),
                  h.div(
                    { class: `panel ${ui.card}` },
                    For({
                      each: items,
                      key: (result) => resultKey(result.provider, result.providerId),
                      children: (result) => {
                        const key = resultKey(result.provider, result.providerId);
                        const subtitle = [result.artist, result.album]
                          .filter((part): part is string => part !== null && part.trim().length > 0)
                          .join(" — ");
                        return h.div(
                          { class: `row ${styles.row}` },
                          h.span(
                            {
                              class: `chip ${ui.badge}`,
                              "data-kind": result.provider === "local" ? "ctx" : "gen",
                            },
                            result.provider,
                          ),
                          h.div(
                            { class: `title ${styles.title}` },
                            h.span(result.title),
                            subtitle.length > 0 ? h.small({ class: ui.muted }, subtitle) : null,
                          ),
                          h.span(
                            { class: `mono muted ${styles.duration}` },
                            formatDuration(result.durationMs / 1000),
                          ),
                          h.button(
                            {
                              type: "button",
                              class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                              "aria-label": t("discover.addLabel", { title: result.title }),
                              disabled: () => busyKey().length > 0,
                              onClick: () =>
                                acquire.send.Acquire({
                                  provider: result.provider,
                                  providerId: result.providerId,
                                }),
                            },
                            () => (busyKey() === key ? t("discover.adding") : t("discover.add")),
                          ),
                        );
                      },
                    }),
                  ),
                ),
              }),
          }),
        }),
      }),
      Show({
        when: () => requests().length > 0,
        children: () =>
          h.div(
            { class: `discover-section ${styles.section}` },
            h.div(
              { class: `section-head ${styles.sectionHead}` },
              h.h2({ class: ui.sectionTitle }, t("discover.requests")),
            ),
            h.div(
              { class: `panel ${ui.card}` },
              For({
                each: requests,
                key: (request) => request.id,
                children: (request) => {
                  const subtitle = [
                    request.artist !== null && request.artist.length > 0
                      ? request.artist
                      : undefined,
                    !isSettledAcquisition(request.status)
                      ? `${Math.round(request.progress * 100)} %`
                      : undefined,
                  ]
                    .filter((part) => part !== undefined)
                    .join(" · ");
                  return h.div(
                    { class: `row ${styles.row}` },
                    h.span(
                      {
                        class: `chip ${ui.badge}`,
                        "data-kind": request.status === "done" ? "gen" : "ctx",
                      },
                      statusLabel(request.status),
                    ),
                    h.div(
                      { class: `title ${styles.title}` },
                      h.span(request.title ?? request.providerId),
                      subtitle.length > 0 ? h.small({ class: ui.muted }, subtitle) : null,
                    ),
                  );
                },
              }),
            ),
          ),
      }),
    );
  }),
);
