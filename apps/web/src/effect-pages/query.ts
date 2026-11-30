import { Command, Component, Query, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { MessageKey } from "@sonar/i18n";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";

const t = createTranslator("fr");

const translate = (
  key: MessageKey,
  params: Readonly<Record<string, string | number>> = {},
): string => t(key, params);

const examples = [
  "genre:rap-fr",
  "energie>=4",
  "special:untagged",
  "-genre:pop",
  "sort:-playCount",
];

const artistRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  role: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const tagSchema = Schema.Struct({
  id: Schema.String,
  facet: Schema.Literals([
    "genre",
    "mood",
    "contexte",
    "energie",
    "langue",
    "epoque",
    "version",
    "bpm",
    "custom",
  ]),
  slug: Schema.String,
  name: Schema.String,
  color: Schema.NullOr(Schema.String),
  hidden: Schema.Boolean,
  valueType: Schema.Literals(["enum", "number", "date", "text"]),
  parents: Schema.mutable(Schema.Array(Schema.String)),
  aliases: Schema.mutable(Schema.Array(Schema.String)),
  createdAt: Schema.String,
});

const assertionVia = Schema.Struct({
  type: Schema.Literals(["track", "album", "artist"]),
  id: Schema.String,
});

const assertionSchema = Schema.Struct({
  tag: tagSchema,
  value: Schema.NullOr(Schema.Union([Schema.String, Schema.Number])),
  source: Schema.Literals(["manual", "auto", "import"]),
  inherited: Schema.Boolean,
  via: Schema.NullOr(assertionVia),
});

const trackSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  albumId: Schema.String,
  albumTitle: Schema.String,
  coverId: Schema.NullOr(Schema.String),
  artists: Schema.mutable(Schema.Array(artistRef)),
  trackNo: Schema.NullOr(Schema.Number),
  discNo: Schema.NullOr(Schema.Number),
  durationMs: Schema.Number,
  addedAt: Schema.String,
  releaseDate: Schema.NullOr(Schema.String),
  isrc: Schema.NullOr(Schema.String),
  mbid: Schema.NullOr(Schema.String),
  path: Schema.String,
  format: Schema.Literals(["flac", "m4a", "mp3", "opus", "ogg", "wav"]),
  bitRate: Schema.NullOr(Schema.Number),
  sampleRate: Schema.NullOr(Schema.Number),
  channels: Schema.NullOr(Schema.Number),
  sizeBytes: Schema.Number,
  explicit: Schema.Boolean,
  playCount: Schema.Number,
  lastPlayedAt: Schema.NullOr(Schema.String),
  tags: Schema.mutable(Schema.Array(assertionSchema)),
  version: Schema.optionalKey(
    Schema.NullOr(
      Schema.Literals([
        "original",
        "remix",
        "live",
        "edit",
        "sped-up",
        "slowed",
        "instrumental",
        "acapella",
        "extended",
      ]),
    ),
  ),
});

const queryResultSchema = Schema.Struct({
  query: Schema.String,
  sort: Schema.String,
  items: Schema.Array(trackSchema),
  total: Schema.Number,
  limit: Schema.Number,
  offset: Schema.Number,
  special: Schema.optional(Schema.Array(Schema.String)),
});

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

const decodeInto =
  <Decoded extends Schema.Top>(schema: Decoded) =>
  (value: unknown): Effect.Effect<Decoded["Type"], ApiFailure, Decoded["DecodingServices"]> =>
    Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError(decodeFailure));

const defaultQuery = "sort:title";

const submittedQuery = (query: string | undefined): string => {
  const trimmed = query?.trim();
  return trimmed === undefined || trimmed.length === 0 ? defaultQuery : trimmed;
};

const patchQuery = (query: string) =>
  Router.patchSearch(
    AppRoute,
    AppRoute.Query({ search: { query: query.length === 0 ? undefined : query } }),
    { query: query.length === 0 ? undefined : query },
    { history: "replace" },
  ).pipe(Command.asNoop);

const errorText = (error: ApiFailure): string => `${error.code} — ${error.detail}`;

const failureOf = <Value>(result: AsyncResult.AsyncResult<Value, ApiFailure>): ApiFailure | null =>
  Option.getOrNull(AsyncResult.error(result));

const unauthorized = (error: ApiFailure | null): boolean => error !== null && error.status === 401;

export class RunQuery extends Query.Service<RunQuery>()("query/RunQuery", {
  args: { query: Schema.String, limit: Schema.Number },
  success: queryResultSchema,
  error: ApiFailure,
  staleTime: "10 seconds",
}) {
  static readonly layer = this.toLayer(({ query, limit }) =>
    fetchFailure(() => api.views.run({ query, limit })).pipe(
      Effect.flatMap(decodeInto(queryResultSchema)),
    ),
  );
}

export class ListViews extends Query.Service<ListViews>()("query/ListViews", {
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
  UpdatedQuery: { query: Schema.String },
  SubmittedQuery: {},
  ClickedExample: { example: Schema.String },
  ClickedPlay: { index: Schema.Number },
  UpdatedViewName: { viewName: Schema.String },
  SubmittedSaveView: {},
  ClickedLoadView: { query: Schema.String },
  ClickedRemoveView: { viewId: Schema.String },
  SucceededSaveView: {},
  FailedSaveView: { message: Schema.String },
  SucceededRemoveView: {},
});

export const QueryModel = Schema.Struct({
  query: Schema.String,
  submitted: Schema.String,
  viewName: Schema.String,
  message: Schema.String,
});

export class SaveView extends Command.Service<SaveView>()("query/SaveView", {
  args: { name: Schema.String, query: Schema.String },
  success: QueryMessage,
  mode: "queue",
  invalidates: () => [ListViews.entry({})],
}) {
  static readonly layer = this.toLayer(({ name, query }) =>
    Effect.promise(() => api.views.create({ name, query })).pipe(
      Effect.as(QueryMessage.SucceededSaveView()),
      Effect.catchCause(() =>
        Effect.succeed(QueryMessage.FailedSaveView({ message: "Sauvegarde impossible" })),
      ),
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
    Effect.promise(() => api.views.remove(viewId)).pipe(
      Effect.match({
        onSuccess: () => QueryMessage.SucceededRemoveView(),
        onFailure: () => QueryMessage.SucceededRemoveView(),
      }),
    ),
  );
}

class PlayQueryResult extends Command.Service<PlayQueryResult>()("query/PlayQueryResult", {
  args: { tracks: Schema.Array(Schema.Unknown), start: Schema.Number },
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ tracks, start }) =>
    Effect.sync(() => {
      playQueue(Schema.decodeUnknownSync(Schema.Array(trackSchema))(tracks), start);
    }),
  );
}

const QueryPageDef = Html.component({
  name: "QueryPage",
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

const describeArtists = (sources: ReadonlyArray<{ readonly name: string }>): string =>
  sources.map((source) => source.name).join(" · ");

const QueryPageNoDeps = QueryPageDef.make({
  init: ({ props }) => {
    const query = submittedQuery(props.query);
    return { query, submitted: query, viewName: "", message: "" };
  },
  update: {
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    SubmittedQuery: ($) =>
      $.evolve({ submitted: $.model.query, message: "" }).run(patchQuery($.model.query)),
    ClickedExample: ($, { example }) =>
      $.evolve({ query: example, submitted: example }).run(patchQuery(example)),
    ClickedPlay: ($, { index }) => {
      if (!AsyncResult.isSuccess($.queries.result)) return $.model;
      return $.run(PlayQueryResult.make({ tracks: $.queries.result.value.items, start: index }));
    },
    UpdatedViewName: ($, { viewName }) => $.evolve({ viewName }),
    SubmittedSaveView: ($) =>
      $.model.viewName.trim().length === 0
        ? $.model
        : $.run(SaveView.make({ name: $.model.viewName.trim(), query: $.model.query })),
    ClickedLoadView: ($, { query }) => $.evolve({ query, submitted: query }).run(patchQuery(query)),
    ClickedRemoveView: ($, { viewId }) => $.run(RemoveView.make({ viewId })),
    SucceededSaveView: ($) => $.evolve({ viewName: "" }),
    FailedSaveView: ($, { message }) => $.evolve({ message }),
    SucceededRemoveView: ($) => $.model,
  },
  view: (h, model) => {
    const viewsResult = h.queries.views;
    const views = AsyncResult.isSuccess(viewsResult) ? viewsResult.value.items : [];
    const signedOut = unauthorized(failureOf(viewsResult));

    return h.section(
      h.h1(translate("nav.query")),
      h.p
        .class("sub")
        .children(
          "DSL du contrat : ",
          h.span.class("mono").children("genre:rap-fr energie>=4 -special:favorite sort:title"),
          " — la précèdence piste > album > artiste est appliquée par le serveur.",
        ),
      signedOut &&
        h.div
          .class("panel")
          .children(
            h.p("Connecte-toi pour exécuter des requêtes."),
            h.a
              .attr("href", "/login")
              .class("btn btn-primary inline")
              .children(translate("auth.signIn")),
          ),
      !signedOut &&
        h.form
          .class("panel", "query")
          .on("submit", QueryMessage.SubmittedQuery())
          .children(
            h.input
              .attr("aria-label", "Requête")
              .class("mono")
              .value(model.query)
              .on("input", ({ value }) => QueryMessage.UpdatedQuery({ query: value }))
              .on(
                "keydown",
                ({ ctrl, key, meta }) =>
                  (ctrl || meta) && key === "Enter" ? QueryMessage.SubmittedQuery() : undefined,
                {
                  preventDefault: true,
                },
              ),
            h.button.attr("type", "submit").class("btn btn-primary").children("Exécuter"),
            h.span.class("muted", "mono").children("⌘↩"),
          ),
      !signedOut &&
        h.div
          .class("chips")
          .children(
            examples.map((example) =>
              h.button
                .attr("type", "button")
                .class("chip")
                .on("click", QueryMessage.ClickedExample({ example }))
                .children(example),
            ),
          ),
      !signedOut && model.message.length > 0 && h.p.class("error").children(model.message),
      !signedOut &&
        AsyncResult.match(h.queries.result, {
          onInitial: () => [],
          onFailure: (failure) =>
            h.p.class("error").children(
              Option.match(AsyncResult.error(failure), {
                onNone: () => "Requête invalide",
                onSome: (error) => errorText(error),
              }),
            ),
          onSuccess: ({ value }) =>
            h.div.children(
              h.p
                .class("sub")
                .children(
                  `${value.total} résultat(s) · tri `,
                  h.span.class("mono").children(value.sort),
                  " · normalisée ",
                  h.span.class("mono").children(value.query),
                ),
              h.div.class("panel").children(
                value.items.map((track, position) =>
                  h.div.class("row").children(
                    h.button
                      .attr("type", "button")
                      .class("play")
                      .attr("aria-label", `${translate("player.play")} ${track.title}`)
                      .on("click", QueryMessage.ClickedPlay({ index: position }))
                      .children("▶"),
                    h.div
                      .class("title")
                      .children(
                        h.span(track.title),
                        h.small(`${describeArtists(track.artists)} — ${track.albumTitle}`),
                      ),
                    h.span
                      .class("chip")
                      .attr("data-kind", "gen")
                      .children(track.version ?? "—"),
                  ),
                ),
              ),
            ),
        }),
      !signedOut && h.h2("Vues sauvegardées"),
      !signedOut &&
        h.form
          .class("panel", "inline-form")
          .on("submit", QueryMessage.SubmittedSaveView())
          .children(
            h.input
              .attr("placeholder", "Nom de la vue")
              .value(model.viewName)
              .on("input", ({ value }) => QueryMessage.UpdatedViewName({ viewName: value })),
            h.button
              .attr("type", "submit")
              .class("btn btn-primary")
              .children("Sauvegarder la requête"),
          ),
      !signedOut &&
        h.div.class("panel").children(
          views.length === 0 && h.p.class("muted").children("Aucune vue."),
          views.map((view) =>
            h.div.class("row").children(
              h.div
                .class("title")
                .children(h.span(view.name), h.small.class("mono").children(view.query)),
              h.button
                .attr("type", "button")
                .class("link")
                .on("click", QueryMessage.ClickedLoadView({ query: view.query }))
                .children("Charger"),
              h.button
                .attr("type", "button")
                .class("link")
                .on("click", QueryMessage.ClickedRemoveView({ viewId: view.id }))
                .children("Supprimer"),
            ),
          ),
        ),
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
