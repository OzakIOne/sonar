import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { SonarClient } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ApiFailure, apiFailure, fetchFailure } from "./queries.ts";

export const PlaylistSchema = Schema.Struct({
  id: Schema.String,
  ownerId: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  mode: Schema.Literals(["manual", "auto", "hybrid"]),
  rule: Schema.NullOr(Schema.String),
  frozen: Schema.Boolean,
  coverId: Schema.NullOr(Schema.String),
  itemCount: Schema.Number,
  durationMs: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  sortHint: Schema.String,
});

const modeLabel = { manual: "manuelle", auto: "automatique", hybrid: "hybride" } as const;

const modeOf = (value: string): (typeof PlaylistSchema.Type)["mode"] =>
  value === "auto" ? "auto" : value === "hybrid" ? "hybrid" : "manual";

const errorText = (error: unknown): string => {
  if (error instanceof SonarApiError) return `${error.code} — ${error.detail}`;
  if (error instanceof ApiFailure) return `${error.code} — ${error.detail}`;
  return "Erreur inattendue";
};

const listPlaylists = (client: SonarClient) =>
  client.playlists.list({ limit: 100, sort: "-updatedAt" });

const decodePlaylists = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(PlaylistSchema))(items);

export class ListPlaylists extends Query.Service<ListPlaylists>()("playlists/ListPlaylists", {
  args: {},
  success: Schema.Struct({ items: Schema.Array(PlaylistSchema) }),
  error: ApiFailure,
  staleTime: "5 seconds",
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => listPlaylists(api)).pipe(
      Effect.flatMap((page) => decodePlaylists(page.items)),
      Effect.map((items) => ({ items })),
      Effect.mapError(apiFailure),
    ),
  );
}

export const PlaylistsMessage = UiSchema.TaggedEnum({
  UpdatedName: { name: Schema.String },
  UpdatedMode: { mode: Schema.Literals(["manual", "auto", "hybrid"]) },
  UpdatedRule: { rule: Schema.String },
  SubmittedCreate: {},
  SucceededCreatePlaylist: {},
  FailedCreatePlaylist: { message: Schema.String },
});

export const PlaylistsModel = Schema.Struct({
  name: Schema.String,
  mode: Schema.Literals(["manual", "auto", "hybrid"]),
  rule: Schema.String,
  message: Schema.String,
});

export class CreatePlaylist extends Command.Service<CreatePlaylist>()("playlists/CreatePlaylist", {
  args: {
    name: Schema.String,
    mode: Schema.Literals(["manual", "auto", "hybrid"]),
    rule: Schema.NullOr(Schema.String),
  },
  success: PlaylistsMessage,
  mode: "queue",
  invalidates: () => [ListPlaylists.entry({})],
}) {
  static readonly layer = this.toLayer(({ name, mode, rule }) =>
    Effect.promise(() => api.playlists.create({ name, mode, rule, sortHint: "manual" })).pipe(
      Effect.match({
        onSuccess: () => PlaylistsMessage.SucceededCreatePlaylist(),
        onFailure: (error) => PlaylistsMessage.FailedCreatePlaylist({ message: errorText(error) }),
      }),
    ),
  );
}

const PlaylistsPageDef = Html.component({
  name: "PlaylistsPage",
  restore: false,
  model: PlaylistsModel,
  message: PlaylistsMessage,
  queries: { playlists: { query: ListPlaylists, args: () => ({}) } },
});

export const PlaylistsPage = PlaylistsPageDef.make({
  init: () => ({ name: "", mode: "manual", rule: "", message: "" }),
  update: {
    UpdatedName: ($, { name }) => $.evolve({ name }),
    UpdatedMode: ($, { mode }) => $.evolve({ mode }),
    UpdatedRule: ($, { rule }) => $.evolve({ rule }),
    SubmittedCreate: ($) =>
      $.model.name.trim().length === 0
        ? $.model
        : $.evolve({ message: "" }).run(
            CreatePlaylist.make({
              name: $.model.name.trim(),
              mode: $.model.mode,
              rule: $.model.mode === "manual" ? null : $.model.rule.trim(),
            }),
          ),
    SucceededCreatePlaylist: ($) => $.evolve({ name: "", rule: "", mode: "manual" }),
    FailedCreatePlaylist: ($, { message }) => $.evolve({ message }),
  },
  view: (h, model) =>
    h.section(
      h.h1("Playlists"),
      h.p
        .class("sub")
        .children(
          "Le mode et la règle sont affichés : une playlist auto reste une requête, pas une copie.",
        ),
      model.message.length > 0 && h.p.class("error").children(model.message),
      h.form
        .class("panel", "inline-form", "create-playlist")
        .on("submit", PlaylistsMessage.SubmittedCreate())
        .children(
          h.input
            .attr("placeholder", "Nom de la playlist")
            .value(model.name)
            .on("input", ({ value }) => PlaylistsMessage.UpdatedName({ name: value })),
          h.select
            .attr("aria-label", "Mode")
            .value(model.mode)
            .on("change", ({ value }) => PlaylistsMessage.UpdatedMode({ mode: modeOf(value) }))
            .children(
              h.option.attr("value", "manual").children(modeLabel.manual),
              h.option.attr("value", "auto").children(modeLabel.auto),
              h.option.attr("value", "hybrid").children(modeLabel.hybrid),
            ),
          h.input
            .attr("placeholder", "règle DSL (auto/hybride)")
            .value(model.rule)
            .disabled(model.mode === "manual")
            .on("input", ({ value }) => PlaylistsMessage.UpdatedRule({ rule: value })),
          h.button.attr("type", "submit").class("primary").children("Créer"),
        ),
      h.div.class("panel").children(
        AsyncResult.match(h.queries.playlists, {
          onInitial: () => h.p.class("muted").children("Chargement…"),
          onFailure: (failure) =>
            h.p.class("muted").children(
              model.message.length > 0
                ? ""
                : Option.match(AsyncResult.error(failure), {
                    onNone: () => "Erreur inattendue",
                    onSome: (error) => errorText(error),
                  }),
            ),
          onSuccess: ({ value }) =>
            value.items.map((playlist) =>
              h.a
                .attr("href", `/playlists/${playlist.id}`)
                .class("row")
                .children(
                  h.span
                    .class("chip")
                    .attr("data-kind", playlist.mode === "manual" ? "gen" : "ctx")
                    .children(modeLabel[playlist.mode]),
                  h.div
                    .class("title")
                    .children(
                      h.span(playlist.name),
                      h.small(
                        `${playlist.itemCount} pistes · ${playlist.rule === null ? "sans règle" : playlist.rule}`,
                      ),
                    ),
                  h.span
                    .class("mono", "muted")
                    .children(`${Math.round(playlist.durationMs / 1000)}s`),
                ),
            ),
        }),
        model.message.length === 0 &&
          AsyncResult.isSuccess(h.queries.playlists) &&
          h.queries.playlists.value.items.length === 0
          ? h.p.class("muted").children("Aucune playlist.")
          : [],
      ),
    ),
}).pipe(
  Component.provide(
    Query.layer().pipe(Layer.merge(ListPlaylists.layer), Layer.merge(CreatePlaylist.layer)),
  ),
);
