import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration } from "../lib/format.ts";
import { ShowToast } from "../lib/toast.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";

const t = createTranslator("fr");

const DiscoverResultSchema = Schema.Struct({
  provider: Schema.String,
  providerId: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  album: Schema.NullOr(Schema.String),
  durationMs: Schema.Number,
  isrc: Schema.NullOr(Schema.String),
  year: Schema.NullOr(Schema.Number),
  coverUrl: Schema.NullOr(Schema.String),
  qualityHint: Schema.NullOr(Schema.String),
});

const AcquisitionRequestSchema = Schema.Struct({
  id: Schema.String,
  requestedBy: Schema.String,
  provider: Schema.String,
  providerId: Schema.String,
  query: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  artist: Schema.NullOr(Schema.String),
  album: Schema.NullOr(Schema.String),
  status: Schema.String,
  progress: Schema.Number,
  jobId: Schema.NullOr(Schema.String),
  trackId: Schema.NullOr(Schema.String),
  errorCode: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

const DiscoverResultsPage = Schema.Struct({ items: Schema.Array(DiscoverResultSchema) });
const AcquisitionListPage = Schema.Struct({ items: Schema.Array(AcquisitionRequestSchema) });

const isSettledAcquisition = (status: string): boolean =>
  status === "done" || status === "failed" || status === "canceled";

const statusKeys: Readonly<Record<string, MessageKey>> = {
  queued: "discover.status.queued",
  resolving: "discover.status.resolving",
  downloading: "discover.status.downloading",
  importing: "discover.status.importing",
  done: "discover.status.done",
  failed: "discover.status.failed",
  canceled: "discover.status.canceled",
};

const statusLabel = (status: string): string => {
  const key = statusKeys[status];
  return key === undefined ? status : t(key);
};

const decodeFailure = (error: unknown): ApiFailure =>
  error instanceof ApiFailure
    ? error
    : new ApiFailure({
        code: "invalid_response",
        detail: error instanceof Error ? error.message : "",
        status: 0,
      });

export class SearchDiscover extends Query.Service<SearchDiscover>()("catalogue/SearchDiscover", {
  args: { q: Schema.String },
  success: DiscoverResultsPage,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ q }) => {
    const trimmed = q.trim();
    if (trimmed.length === 0) return Effect.succeed({ items: [] });
    return fetchFailure(() => api.discovery.search({ q: trimmed, limit: 25 })).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(DiscoverResultsPage)({ items: page.items }),
      ),
      Effect.mapError(decodeFailure),
    );
  });
}

class ListAcquisitions extends Query.Service<ListAcquisitions>()("catalogue/ListAcquisitions", {
  args: {},
  success: AcquisitionListPage,
  error: ApiFailure,
  staleTime: "5 seconds",
  refetchInterval: (result) =>
    result._tag === "Success" &&
    result.value.items.some((item) => !isSettledAcquisition(item.status))
      ? "500 millis"
      : undefined,
  persist: true,
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.acquisition.list({ limit: 20 })).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(AcquisitionListPage)({ items: page.items }),
      ),
      Effect.mapError(decodeFailure),
    ),
  );
}

class RetryDiscoverSearch extends Command.Service<RetryDiscoverSearch>()(
  "catalogue/RetryDiscoverSearch",
  {
    args: { q: Schema.String },
    invalidates: ({ q }) => [SearchDiscover.entry({ q })],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const resultKey = (provider: string, providerId: string): string => `${provider}:${providerId}`;

export const DiscoverPageMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String },
  SubmittedSearch: {},
  ClickedRetry: {},
  ClickedAcquire: { provider: Schema.String, providerId: Schema.String },
  SucceededCreateRequest: {
    duplicate: Schema.Boolean,
  },
  FailedCreateRequest: {},
});

const DiscoverPageModel = Schema.Struct({
  query: Schema.String,
  submitted: Schema.String,
  busy: Schema.String,
});

export class AcquireTrack extends Command.Service<AcquireTrack>()("catalogue/AcquireTrack", {
  args: { provider: Schema.String, providerId: Schema.String },
  success: DiscoverPageMessage,
  mode: "switch",
  invalidates: () => [ListAcquisitions.entry({})],
}) {
  static readonly layer = this.toLayer(({ provider, providerId }) =>
    fetchFailure(() => api.acquisition.create({ provider, providerId })).pipe(
      Effect.match({
        onSuccess: (outcome) => {
          if (outcome.errorCode === "duplicate" && outcome.trackId !== undefined) {
            return DiscoverPageMessage.SucceededCreateRequest({ duplicate: true });
          }
          if (outcome.requestId === undefined) {
            return DiscoverPageMessage.FailedCreateRequest();
          }
          return DiscoverPageMessage.SucceededCreateRequest({ duplicate: false });
        },
        onFailure: () => DiscoverPageMessage.FailedCreateRequest(),
      }),
    ),
  );
}

const failureOf = (result: AsyncResult.AsyncResult<unknown, ApiFailure>): ApiFailure | undefined =>
  AsyncResult.isFailure(result) ? Option.getOrUndefined(AsyncResult.error(result)) : undefined;

const DiscoverPageNoDeps = Html.component({
  name: "DiscoverPage",
  restore: (model) => ({ ...model, busy: "" }),
  model: DiscoverPageModel,
  message: DiscoverPageMessage,
  queries: {
    results: {
      query: SearchDiscover,
      debounce: "0 millis",
      args: ({ model }) => ({ q: model.submitted.trim() }),
    },
    requests: { query: ListAcquisitions, args: () => ({}) },
  },
}).make({
  init: () => ({ query: "", submitted: "", busy: "" }),
  update: {
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    SubmittedSearch: ($) => $.evolve({ submitted: $.model.query.trim() }),
    ClickedRetry: ($) =>
      $.model.submitted.length === 0
        ? $.model
        : $.run(RetryDiscoverSearch.make({ q: $.model.submitted })),
    ClickedAcquire: ($, { provider, providerId }) => {
      const result = (
        AsyncResult.isSuccess($.queries.results) ? $.queries.results.value.items : []
      ).find((item) => item.provider === provider && item.providerId === providerId);
      if (result === undefined) return $.model;
      return $.evolve({ busy: resultKey(result.provider, result.providerId) }).run(
        AcquireTrack.make({ provider: result.provider, providerId: result.providerId }),
      );
    },
    SucceededCreateRequest: ($, { duplicate }) =>
      $.evolve({ busy: "" }).run(
        ShowToast.make({
          message: duplicate ? t("discover.duplicate") : t("discover.sent"),
          tone: duplicate ? "neutral" : "success",
        }),
      ),
    FailedCreateRequest: ($) =>
      $.evolve({ busy: "" }).run(
        ShowToast.make({
          message: t("discover.failed"),
          tone: "danger",
        }),
      ),
  },
  view: (h, model) => {
    const trimmed = model.submitted.trim();
    const resultsQuery = h.queries.results;
    const searchError = failureOf(resultsQuery);
    const requests = AsyncResult.isSuccess(h.queries.requests)
      ? h.queries.requests.value.items
      : [];

    const resultsBody = () => {
      if (trimmed.length === 0) {
        return EmptyState(h, { text: t("discover.empty") });
      }
      if (searchError !== undefined) {
        return searchError.code === "provider_unavailable"
          ? EmptyState(h, { text: t("discover.noProvider") })
          : LoadError(h, {
              message: t("error.loadFailed"),
              retry: DiscoverPageMessage.ClickedRetry(),
            });
      }
      if (!AsyncResult.isSuccess(resultsQuery)) {
        return SkeletonRows(h, 6);
      }
      const items = resultsQuery.value.items;
      if (items.length === 0) {
        return EmptyState(h, { text: t("discover.noResults", { query: trimmed }) });
      }
      return h.div.class("discover-section").children(
        h.div
          .class("section-head")
          .children(
            h.h2(t("discover.results")),
            h.span.class("muted").children(countLabel({ count: items.length, noun: "results" })),
          ),
        h.div.class("panel").children(
          items.map((result) => {
            const key = resultKey(result.provider, result.providerId);
            const subtitle = [result.artist, result.album]
              .filter((part): part is string => part !== null && part.trim().length > 0)
              .join(" — ");
            return h.div
              .key(key)
              .class("row")
              .children(
                h.span
                  .class("chip")
                  .attr("data-kind", result.provider === "local" ? "ctx" : "gen")
                  .children(result.provider),
                h.div
                  .class("title")
                  .children(h.span(result.title), subtitle.length > 0 && h.small(subtitle)),
                h.span.class("mono muted").children(formatDuration(result.durationMs / 1000)),
                h.button
                  .attr("type", "button")
                  .class("btn btn-primary btn-sm")
                  .attr("aria-label", t("discover.addLabel", { title: result.title }))
                  .disabled(model.busy.length > 0)
                  .on(
                    "click",
                    DiscoverPageMessage.ClickedAcquire({
                      provider: result.provider,
                      providerId: result.providerId,
                    }),
                  )
                  .children(model.busy === key ? t("discover.adding") : t("discover.add")),
              );
          }),
        ),
      );
    };

    return h.section(
      PageHead(h, { title: t("discover.title") }),
      h.form
        .class("panel query discover-form")
        .on("submit", () => DiscoverPageMessage.SubmittedSearch())
        .children(
          h.input
            .class("input")
            .attr("type", "search")
            .attr("placeholder", t("discover.search.placeholder"))
            .attr("aria-label", t("discover.search.label"))
            .value(model.query)
            .on("input", ({ value }) => DiscoverPageMessage.UpdatedQuery({ query: value })),
          h.button
            .attr("type", "submit")
            .class("btn btn-primary")
            .children(t("discover.search.submit")),
        ),
      resultsBody(),
      requests.length > 0 &&
        h.div.class("discover-section").children(
          h.div.class("section-head").children(h.h2(t("discover.requests"))),
          h.div.class("panel").children(
            requests.map((request) => {
              const subtitle = [
                request.artist !== null && request.artist.length > 0 ? request.artist : undefined,
                !isSettledAcquisition(request.status)
                  ? `${Math.round(request.progress * 100)} %`
                  : undefined,
              ]
                .filter((part) => part !== undefined)
                .join(" · ");
              return h.div
                .class("row")
                .key(request.id)
                .children(
                  h.span
                    .class("chip")
                    .attr("data-kind", request.status === "done" ? "gen" : "ctx")
                    .children(statusLabel(request.status)),
                  h.div
                    .class("title")
                    .children(
                      h.span(request.title ?? request.providerId),
                      subtitle.length > 0 && h.small(subtitle),
                    ),
                );
            }),
          ),
        ),
    );
  },
});

export const DiscoverPage = DiscoverPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      SearchDiscover.layer,
      ListAcquisitions.layer,
      AcquireTrack.layer,
      RetryDiscoverSearch.layer,
    ),
  ),
);
