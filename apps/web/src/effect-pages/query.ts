import { Command, Component, Query, Router, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration, formatTotalDuration, versionLabel } from "../lib/format.ts";
import { playQueue } from "../lib/player.ts";
import { isApple } from "../lib/shortcuts.ts";
import { ShowToast } from "../lib/toast.ts";
import { CoverArt } from "./cover-art.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";
import { QueryError, QueryFailure, RunQuery } from "./run-query.ts";
import { Track } from "./schemas.ts";

const t = createTranslator("fr");

const queryFieldId = "query-page-input";
const queryErrorId = "query-page-error";
const viewNameFieldId = "query-view-name";

const submitShortcutLabel = isApple ? "⌘↩" : "Ctrl+↩";

const sortKeys: Readonly<Record<string, MessageKey>> = {
  title: "rules.sort.title",
  "-title": "rules.sort.-title",
  artist: "rules.sort.artist",
  "-artist": "rules.sort.-artist",
  album: "rules.sort.album",
  "-album": "rules.sort.-album",
  addedAt: "rules.sort.addedAt",
  "-addedAt": "rules.sort.-addedAt",
  releaseDate: "rules.sort.releaseDate",
  "-releaseDate": "rules.sort.-releaseDate",
  durationMs: "rules.sort.durationMs",
  "-durationMs": "rules.sort.-durationMs",
  playCount: "rules.sort.playCount",
  "-playCount": "rules.sort.-playCount",
};

const sortLabel = (sort: string): string => {
  const key = sortKeys[sort];
  return key === undefined ? sort : t(key);
};

const examples = [
  { query: "genre:rap-fr", label: "rules.example.rap" },
  { query: "energie>=4", label: "rules.example.energy" },
  { query: "special:untagged", label: "rules.example.untagged" },
  { query: "-genre:pop", label: "rules.example.noPop" },
  { query: "sort:-playCount", label: "rules.example.popular" },
] as const;

const savedViewSchema = Schema.Struct({
  id: Schema.String,
  ownerId: Schema.optional(Schema.String),
  name: Schema.String,
  query: Schema.String,
  sort: Schema.optional(Schema.NullOr(Schema.String)),
  createdAt: Schema.optional(Schema.String),
  updatedAt: Schema.optional(Schema.String),
});

const decodeFailure = (issue: { readonly message: string }): ApiFailure =>
  new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 });

const defaultQuery = "sort:title";

const submittedQuery = (query: string | undefined): string => {
  const trimmed = query?.trim();
  return trimmed === undefined || trimmed.length === 0 ? defaultQuery : trimmed;
};

const urlQueryOf = (query: string): string | null => (query.length === 0 ? null : query);

const patchQuery = (query: string) => {
  const value = urlQueryOf(query) ?? undefined;
  return Router.patchSearch(
    AppRoute,
    AppRoute.Query({ search: { query: value } }),
    { query: value },
    { history: "replace" },
  ).pipe(Command.asNoop);
};

const unauthorized = (result: AsyncResult.AsyncResult<unknown, ApiFailure>): boolean => {
  const error = Option.getOrNull(AsyncResult.error(result));
  return error !== null && error.status === 401;
};

const totalSeconds = (items: ReadonlyArray<{ readonly durationMs: number }>): number =>
  items.reduce((sum, item) => sum + item.durationMs, 0) / 1000;

class ListViews extends Query.Service<ListViews>()("query/ListViews", {
  args: {},
  success: Schema.Struct({ items: Schema.Array(savedViewSchema) }),
  error: ApiFailure,
  staleTime: "0 millis",
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.views.list()).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(Schema.Array(savedViewSchema))(page.items).pipe(
          Effect.mapError(decodeFailure),
        ),
      ),
      Effect.map((items) => ({ items })),
    ),
  );
}

export const QueryMessage = UiSchema.TaggedEnum({
  SyncedUrlQuery: { query: Schema.NullOr(Schema.String) },
  UpdatedQuery: { query: Schema.String },
  SubmittedQuery: {},
  ClickedExample: { example: Schema.String },
  ClickedPlay: { index: Schema.Number },
  UpdatedViewName: { viewName: Schema.String },
  SubmittedSaveView: {},
  ClickedLoadView: { query: Schema.String },
  ClickedRemoveView: { viewId: Schema.String },
  SucceededSaveView: {},
  FailedSaveView: {},
  SucceededRemoveView: {},
  FailedRemoveView: {},
});

const QueryModel = Schema.Struct({
  query: Schema.String,
  submitted: Schema.String,
  syncedUrl: Schema.NullOr(Schema.String),
  viewName: Schema.String,
  savingView: Schema.Boolean,
  saveViewFailed: Schema.Boolean,
});

export class SaveView extends Command.Service<SaveView>()("query/SaveView", {
  args: { name: Schema.String, query: Schema.String },
  success: QueryMessage,
  mode: "queue",
  invalidates: () => [ListViews.entry({})],
}) {
  static readonly layer = this.toLayer(({ name, query }) =>
    Effect.tryPromise(() => api.views.create({ name, query })).pipe(
      Effect.match({
        onSuccess: () => QueryMessage.SucceededSaveView(),
        onFailure: () => QueryMessage.FailedSaveView(),
      }),
    ),
  );
}

export class RemoveView extends Command.Service<RemoveView>()("query/RemoveView", {
  args: { viewId: Schema.String },
  success: QueryMessage,
  mode: "queue",
  invalidates: () => [ListViews.entry({})],
}) {
  static readonly layer = this.toLayer(({ viewId }) =>
    Effect.tryPromise(() => api.views.remove(viewId)).pipe(
      Effect.match({
        onSuccess: () => QueryMessage.SucceededRemoveView(),
        onFailure: () => QueryMessage.FailedRemoveView(),
      }),
    ),
  );
}

class PlayQueryResult extends Command.Service<PlayQueryResult>()("query/PlayQueryResult", {
  args: { tracks: Schema.Array(Track), start: Schema.Number },
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ tracks, start }) =>
    Effect.sync(() => {
      playQueue(tracks, start);
    }),
  );
}

const QueryPageDef = Html.component({
  name: "QueryPage",
  restore: (model, props) => {
    const urlQuery = props.query ?? null;
    const query = submittedQuery(props.query);
    return {
      ...model,
      query: model.syncedUrl === urlQuery ? model.query : query,
      submitted: model.syncedUrl === urlQuery ? model.submitted : query,
      syncedUrl: urlQuery,
      savingView: false,
      saveViewFailed: false,
    };
  },
  props: Schema.Struct({ query: Schema.optional(Schema.String) }),
  model: QueryModel,
  message: QueryMessage,
  queries: {
    result: {
      query: RunQuery,
      dropPrevious: true,
      args: ({ model }) => ({ query: model.submitted, limit: 100 }),
    },
    views: { query: ListViews, args: () => ({}) },
  },
});

const subtitleOf = (track: {
  readonly artists: ReadonlyArray<{ readonly name: string }>;
  readonly albumTitle: string;
}): string =>
  [
    track.artists
      .map((artist) => artist.name.trim())
      .filter((name) => name.length > 0)
      .join(", "),
    track.albumTitle.trim(),
  ]
    .filter((part) => part.length > 0)
    .join(" — ");

const queryFailureOf = (
  result: AsyncResult.AsyncResult<unknown, QueryFailure>,
): QueryFailure | null =>
  AsyncResult.isFailure(result) ? Option.getOrNull(AsyncResult.error(result)) : null;

const QueryPageNoDeps = QueryPageDef.make({
  init: ({ props }) => {
    const query = submittedQuery(props.query);
    return {
      query,
      submitted: query,
      syncedUrl: props.query ?? null,
      viewName: "",
      savingView: false,
      saveViewFailed: false,
    };
  },
  update: {
    SyncedUrlQuery: ($, { query }) => {
      if (query === $.model.syncedUrl) return $.model;
      const next = submittedQuery(query ?? undefined);
      return $.evolve({
        query: next,
        submitted: next,
        syncedUrl: query,
        saveViewFailed: false,
      });
    },
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    SubmittedQuery: ($) =>
      $.evolve({
        submitted: $.model.query,
        syncedUrl: urlQueryOf($.model.query),
        saveViewFailed: false,
      }).run(patchQuery($.model.query)),
    ClickedExample: ($, { example }) =>
      $.evolve({
        query: example,
        submitted: example,
        syncedUrl: urlQueryOf(example),
        saveViewFailed: false,
      }).run(patchQuery(example)),
    ClickedPlay: ($, { index }) => {
      if (!AsyncResult.isSuccess($.queries.result)) return $.model;
      return $.run(PlayQueryResult.make({ tracks: $.queries.result.value.items, start: index }));
    },
    UpdatedViewName: ($, { viewName }) => $.evolve({ viewName, saveViewFailed: false }),
    SubmittedSaveView: ($) => {
      const name = $.model.viewName.trim();
      if (name.length === 0 || $.model.savingView) return $.model;
      const query = $.model.query.trim().length > 0 ? $.model.query.trim() : $.model.submitted;
      return $.evolve({ savingView: true, saveViewFailed: false }).run(
        SaveView.make({ name, query }),
      );
    },
    ClickedLoadView: ($, { query }) =>
      $.evolve({
        query,
        submitted: query,
        syncedUrl: urlQueryOf(query),
        saveViewFailed: false,
      }).run(patchQuery(query)),
    ClickedRemoveView: ($, { viewId }) => $.run(RemoveView.make({ viewId })),
    SucceededSaveView: ($) =>
      $.evolve({ viewName: "", savingView: false, saveViewFailed: false }).run(
        ShowToast.make({ message: t("rules.page.viewSaved"), tone: "success" }),
      ),
    FailedSaveView: ($) => $.evolve({ savingView: false, saveViewFailed: true }),
    SucceededRemoveView: ($) =>
      $.run(ShowToast.make({ message: t("rules.page.viewRemoved"), tone: "neutral" })),
    FailedRemoveView: ($) =>
      $.run(ShowToast.make({ message: t("rules.page.removeFailed"), tone: "danger" })),
  },
  subscriptions: ({ props }) => [
    Subscription.make("query/url-query", props.query ?? null, (query) =>
      Stream.make(QueryMessage.SyncedUrlQuery({ query })),
    ),
  ],
  view: (h, model) => {
    const viewsResult = h.queries.views;
    const views = AsyncResult.isSuccess(viewsResult) ? viewsResult.value.items : [];
    const signedOut = unauthorized(viewsResult);
    const result = h.queries.result;
    const failure = queryFailureOf(result);

    const head = h.header
      .class("page-head")
      .children(
        h.div.children(
          h.h1(t("rules.page.title")),
          h.p.children(
            t("rules.page.subtitle"),
            h.code
              .class("mono", "query-subtitle-example")
              .children(t("rules.page.subtitleExample")),
          ),
          h.p.class("query-precedence").children(t("rules.page.precedence")),
        ),
      );

    if (signedOut) {
      return h.section
        .class("query-page")
        .children(
          head,
          h.div
            .class("empty-state")
            .children(
              h.strong(t("rules.page.signIn")),
              h.a.attr("href", "/login").class("btn btn-primary").children(t("auth.signIn")),
            ),
        );
    }

    const queryForm = h.form
      .class("query", "query-form")
      .on("submit", QueryMessage.SubmittedQuery())
      .children(
        h.label.class("visually-hidden").attr("for", queryFieldId).children(t("rules.page.input")),
        h.input
          .class("input", "mono")
          .attrs({
            id: queryFieldId,
            autocomplete: "off",
            spellcheck: "false",
            autocapitalize: "off",
            "aria-invalid": failure === null ? undefined : "true",
            "aria-describedby": failure === null ? undefined : queryErrorId,
          })
          .value(model.query)
          .on("input", ({ value }) => QueryMessage.UpdatedQuery({ query: value }))
          .on(
            "keydown",
            ({ ctrl, key, meta }) =>
              (ctrl || meta) && key === "Enter" ? QueryMessage.SubmittedQuery() : undefined,
            { preventDefault: true },
          ),
        h.button.attr("type", "submit").class("btn btn-primary").children(t("rules.page.run")),
        h.kbd
          .class("kbd", "query-shortcut")
          .attr("aria-hidden", "true")
          .children(submitShortcutLabel),
      );

    const exampleChips = h.div
      .class("chips", "query-examples")
      .attr("aria-label", t("rules.page.examples"))
      .children(
        examples.map((example) =>
          h.button
            .key(example.query)
            .attr("type", "button")
            .class("chip")
            .attr("aria-pressed", model.submitted.trim() === example.query ? "true" : "false")
            .attr("title", example.query)
            .on("click", QueryMessage.ClickedExample({ example: example.query }))
            .children(t(example.label)),
        ),
      );

    const resultsView = AsyncResult.match(result, {
      onInitial: () =>
        h.div
          .class("skeleton-list")
          .attr("aria-busy", "true")
          .children(Array.from({ length: 6 }, () => h.div.class("skeleton", "skeleton-row"))),
      onFailure: () => [],
      onSuccess: ({ value }) =>
        value.items.length === 0
          ? h.div.class("empty-state").children(h.strong(t("rules.page.noResults")))
          : h.div.class("query-results").children(
              h.div.class("query-meta").children(
                h.p
                  .class("query-meta-summary")
                  .children(
                    [
                      countLabel({ count: value.total, noun: "tracks" }),
                      value.items.length >= value.total
                        ? formatTotalDuration(totalSeconds(value.items))
                        : null,
                      t("rules.page.sortedBy", { sort: sortLabel(value.sort) }),
                    ]
                      .filter((part) => part !== null)
                      .join(" · "),
                  ),
                h.button
                  .attr("type", "button")
                  .class("btn btn-secondary btn-sm")
                  .on("click", QueryMessage.ClickedPlay({ index: 0 }))
                  .children(t("rules.page.playAll")),
              ),
              h.div.class("playlist-rows").children(
                value.items.map((track, position) => {
                  const subtitle = subtitleOf(track);
                  return h.div
                    .key(track.id)
                    .class("row", "playlist-row")
                    .children(
                      h.button
                        .attr("type", "button")
                        .class("playlist-row-cover")
                        .attr("aria-label", t("rules.page.play", { title: track.title }))
                        .on("click", QueryMessage.ClickedPlay({ index: position }))
                        .children(
                          CoverArt(h, {
                            kind: "album",
                            id: track.albumId,
                            coverId: track.coverId,
                            title: track.albumTitle,
                            size: "sm",
                          }),
                        ),
                      h.div
                        .class("title")
                        .children(
                          h.span.attr("title", track.title).children(track.title),
                          subtitle.length > 0 && h.small.attr("title", subtitle).children(subtitle),
                        ),
                      track.version !== undefined &&
                        track.version !== null &&
                        track.version !== "original" &&
                        h.span
                          .class("chip")
                          .attr("data-kind", "gen")
                          .children(versionLabel(track.version)),
                      h.span
                        .class("playlist-row-duration", "mono")
                        .children(formatDuration(track.durationMs / 1000)),
                    );
                }),
              ),
            ),
    });

    const viewsSection = h.section.class("query-views").children(
      h.h2(t("rules.page.views")),
      h.form
        .class("inline-form", "query-save-view")
        .on("submit", QueryMessage.SubmittedSaveView())
        .children(
          h.label
            .class("visually-hidden")
            .attr("for", viewNameFieldId)
            .children(t("rules.page.viewName")),
          h.input
            .class("input")
            .attrs({
              id: viewNameFieldId,
              placeholder: t("rules.page.viewName"),
              autocomplete: "off",
              "aria-invalid": model.saveViewFailed ? "true" : undefined,
            })
            .value(model.viewName)
            .on("input", ({ value }) => QueryMessage.UpdatedViewName({ viewName: value })),
          h.button
            .attr("type", "submit")
            .class("btn btn-secondary")
            .disabled(model.savingView || model.viewName.trim().length === 0)
            .children(t("rules.page.saveView")),
        ),
      model.saveViewFailed &&
        h.p.class("field-error").attr("role", "alert").children(t("rules.page.saveFailed")),
      views.length === 0
        ? h.div.class("empty-state", "query-views-empty").children(h.p(t("rules.page.viewsEmpty")))
        : h.div.class("query-view-list").children(
            views.map((view) =>
              h.div
                .key(view.id)
                .class("row", "query-view-row")
                .children(
                  h.div
                    .class("title")
                    .children(h.span(view.name), h.small.class("mono").children(view.query)),
                  h.div.class("query-view-actions").children(
                    h.button
                      .attr("type", "button")
                      .class("btn btn-ghost btn-sm")
                      .on("click", QueryMessage.ClickedLoadView({ query: view.query }))
                      .children(t("rules.page.openView")),
                    h.button
                      .attr("type", "button")
                      .class("btn btn-ghost btn-sm")
                      .on("click", QueryMessage.ClickedRemoveView({ viewId: view.id }))
                      .children(t("rules.page.removeView")),
                  ),
                ),
            ),
          ),
    );

    return h.section
      .class("query-page")
      .children(
        head,
        queryForm,
        failure !== null && QueryError(h, { failure, text: model.submitted, id: queryErrorId }),
        exampleChips,
        resultsView,
        viewsSection,
      );
  },
});

export const QueryPage = QueryPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      RunQuery.layer,
      ListViews.layer,
      SaveView.layer,
      RemoveView.layer,
      PlayQueryResult.layer,
    ),
  ),
);
