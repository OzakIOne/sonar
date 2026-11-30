import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { SonarClient } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import { api } from "../lib/client.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";

const FacetName = Schema.Literals([
  "genre",
  "mood",
  "contexte",
  "energie",
  "langue",
  "epoque",
  "version",
  "bpm",
  "custom",
]);

export const TagSchema = Schema.Struct({
  id: Schema.String,
  facet: FacetName,
  slug: Schema.String,
  name: Schema.String,
  color: Schema.NullOr(Schema.String),
  hidden: Schema.Boolean,
  valueType: Schema.Literals(["enum", "number", "date", "text"]),
  parents: Schema.Array(Schema.String),
  aliases: Schema.Array(Schema.String),
  createdAt: Schema.String,
});

export const FacetSchema = Schema.Struct({
  name: FacetName,
  valueType: Schema.Literals(["enum", "number", "date", "text"]),
  multiValued: Schema.Boolean,
  tagCount: Schema.Number,
});

type Tag = typeof TagSchema.Type;

const errorText = (error: unknown): string =>
  error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Échec";

const listTags = (client: SonarClient) => client.tags.list({ limit: 200, sort: "facet" });

const decodeTags = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(TagSchema))(items);

const decodeFailure = (error: unknown): ApiFailure =>
  error instanceof ApiFailure
    ? error
    : new ApiFailure({
        code: "invalid_response",
        detail: error instanceof Error ? error.message : "Réponse invalide",
        status: 0,
      });

const decodeFacets = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(FacetSchema))(items);

export class ListTags extends Query.Service<ListTags>()("tags/ListTags", {
  args: {},
  success: Schema.Struct({ items: Schema.Array(TagSchema) }),
  error: ApiFailure,
  staleTime: "5 seconds",
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => listTags(api)).pipe(
      Effect.flatMap((page) => decodeTags(page.items)),
      Effect.map((items) => ({ items })),
      Effect.mapError(decodeFailure),
    ),
  );
}

export class ListFacets extends Query.Service<ListFacets>()("tags/ListFacets", {
  args: {},
  success: Schema.Struct({ items: Schema.Array(FacetSchema) }),
  error: ApiFailure,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.tags.facets()).pipe(
      Effect.flatMap((list) => decodeFacets(list.items)),
      Effect.map((items) => ({ items })),
      Effect.mapError(decodeFailure),
    ),
  );
}

export const TagsMessage = UiSchema.TaggedEnum({
  ClickedTag: { tag: TagSchema },
  UpdatedName: { name: Schema.String },
  UpdatedColor: { color: Schema.String },
  UpdatedAlias: { alias: Schema.String },
  UpdatedParentId: { parentId: Schema.String },
  UpdatedNewFacet: { facet: FacetName },
  UpdatedNewSlug: { slug: Schema.String },
  UpdatedNewName: { name: Schema.String },
  ClickedSave: {},
  ClickedAddAlias: {},
  ClickedRemoveAlias: { value: Schema.String },
  ClickedAddParent: {},
  ClickedRemoveParent: { tagId: Schema.String },
  ClickedRemoveTag: {},
  SubmittedCreate: {},
  SucceededTagUpdate: { tag: TagSchema },
  SucceededTagDelete: {},
  FailedTagAction: { message: Schema.String },
  SucceededCreateTag: { tag: TagSchema },
  FailedCreateTag: { message: Schema.String },
});

export const TagsModel = Schema.Struct({
  selected: Schema.NullOr(TagSchema),
  message: Schema.String,
  notice: Schema.String,
  name: Schema.String,
  color: Schema.String,
  alias: Schema.String,
  parentId: Schema.String,
  newFacet: FacetName,
  newSlug: Schema.String,
  newName: Schema.String,
});

type Model = typeof TagsModel.Type;

const cleared = (tag: Tag): Model => ({
  selected: tag,
  message: "",
  notice: "",
  name: tag.name,
  color: tag.color === null ? "" : tag.color,
  alias: "",
  parentId: "",
  newFacet: "genre",
  newSlug: "",
  newName: "",
});

const TagAction = Schema.Literals([
  "updateName",
  "addAlias",
  "removeAlias",
  "addParent",
  "removeParent",
  "remove",
]);

type TagAction = typeof TagAction.Type;

const FacetNames = {
  genre: "genre",
  mood: "mood",
  contexte: "contexte",
  energie: "energie",
  langue: "langue",
  epoque: "epoque",
  version: "version",
  bpm: "bpm",
  custom: "custom",
} satisfies Record<string, typeof FacetName.Type>;

const facetOf = (value: string): typeof FacetName.Type =>
  Object.hasOwn(FacetNames, value) ? FacetNames[value as keyof typeof FacetNames] : "genre";

export class UpdateTag extends Command.Service<UpdateTag>()("tags/UpdateTag", {
  args: {
    action: TagAction,
    tagId: Schema.String,
    name: Schema.String,
    color: Schema.NullOr(Schema.String),
    alias: Schema.String,
    parents: Schema.Array(Schema.String),
  },
  success: TagsMessage,
  mode: "queue",
  invalidates: () => [ListTags.entry({})],
}) {
  static readonly layer = this.toLayer(({ action, tagId, name, color, alias, parents }) => {
    const write = (): Promise<Tag> => {
      switch (action) {
        case "updateName":
          return api.tags.update(tagId, { name, color });
        case "addAlias":
          return api.tags.addAlias(tagId, alias);
        case "removeAlias":
          return api.tags.removeAlias(tagId, alias).then(() => api.tags.tag(tagId));
        case "addParent":
        case "removeParent":
          return api.tags.replaceParents(tagId, parents);
        case "remove":
          return api.tags.remove(tagId).then(() => api.tags.tag(tagId));
      }
    };
    return action === "remove"
      ? Effect.promise(() => api.tags.remove(tagId)).pipe(
          Effect.match({
            onSuccess: () => TagsMessage.SucceededTagDelete(),
            onFailure: (error) => TagsMessage.FailedTagAction({ message: errorText(error) }),
          }),
        )
      : Effect.promise(() => write()).pipe(
          Effect.match({
            onSuccess: (tag) => TagsMessage.SucceededTagUpdate({ tag }),
            onFailure: (error) => TagsMessage.FailedTagAction({ message: errorText(error) }),
          }),
        );
  });
}

export class CreateTag extends Command.Service<CreateTag>()("tags/CreateTag", {
  args: { facet: FacetName, slug: Schema.String, name: Schema.String },
  success: TagsMessage,
  mode: "queue",
  invalidates: () => [ListTags.entry({})],
}) {
  static readonly layer = this.toLayer(({ facet, slug, name }) =>
    Effect.promise(() => api.tags.create({ facet, slug, name })).pipe(
      Effect.match({
        onSuccess: (tag) => TagsMessage.SucceededCreateTag({ tag }),
        onFailure: (error) => TagsMessage.FailedCreateTag({ message: errorText(error) }),
      }),
    ),
  );
}

const TagsPageDef = Html.component({
  name: "TagsPage",
  model: TagsModel,
  message: TagsMessage,
  queries: {
    tags: { query: ListTags, args: () => ({}) },
    facets: { query: ListFacets, args: () => ({}) },
  },
});

const write = (
  model: Model,
  action: TagAction,
  overrides: Partial<Parameters<typeof UpdateTag.make>[0]>,
) =>
  model.selected === null
    ? null
    : UpdateTag.make({
        action,
        tagId: model.selected.id,
        name: model.selected.name,
        color: model.selected.color,
        alias: "",
        parents: model.selected.parents,
        ...overrides,
      });

export const TagsPage = TagsPageDef.make({
  init: () => ({
    selected: null,
    message: "",
    notice: "",
    name: "",
    color: "",
    alias: "",
    parentId: "",
    newFacet: "genre",
    newSlug: "",
    newName: "",
  }),
  update: {
    ClickedTag: ($, { tag }) => $.set(cleared(tag)),
    UpdatedName: ($, { name }) => $.evolve({ name }),
    UpdatedColor: ($, { color }) => $.evolve({ color }),
    UpdatedAlias: ($, { alias }) => $.evolve({ alias }),
    UpdatedParentId: ($, { parentId }) => $.evolve({ parentId }),
    UpdatedNewFacet: ($, { facet }) => $.evolve({ newFacet: facet }),
    UpdatedNewSlug: ($, { slug }) => $.evolve({ newSlug: slug }),
    UpdatedNewName: ($, { name }) => $.evolve({ newName: name }),
    ClickedSave: ($) => {
      const command = write($.model, "updateName", {
        name: $.model.name.trim(),
        color: $.model.color.trim().length > 0 ? $.model.color.trim() : null,
      });
      return command === null ? $.model : $.evolve({ message: "", notice: "" }).run(command);
    },
    ClickedAddAlias: ($) => {
      if ($.model.alias.trim().length === 0) return $.model;
      const command = write($.model, "addAlias", { alias: $.model.alias.trim() });
      return command === null ? $.model : $.evolve({ message: "", notice: "" }).run(command);
    },
    ClickedRemoveAlias: ($, { value }) => {
      const command = write($.model, "removeAlias", { alias: value });
      return command === null ? $.model : $.evolve({ message: "", notice: "" }).run(command);
    },
    ClickedAddParent: ($) => {
      if ($.model.parentId.length === 0) return $.model;
      const tag = $.model.selected;
      if (tag === null) return $.model;
      const command = write($.model, "addParent", { parents: [...tag.parents, $.model.parentId] });
      return command === null ? $.model : $.evolve({ message: "", notice: "" }).run(command);
    },
    ClickedRemoveParent: ($, { tagId }) => {
      const tag = $.model.selected;
      if (tag === null) return $.model;
      const command = write($.model, "removeParent", {
        parents: tag.parents.filter((parent) => parent !== tagId),
      });
      return command === null ? $.model : $.evolve({ message: "", notice: "" }).run(command);
    },
    ClickedRemoveTag: ($) => {
      const command = write($.model, "remove", {});
      return command === null ? $.model : $.evolve({ message: "", notice: "" }).run(command);
    },
    SubmittedCreate: ($) =>
      $.evolve({ message: "" }).run(
        CreateTag.make({
          facet: $.model.newFacet,
          slug: $.model.newSlug.trim(),
          name: $.model.newName.trim(),
        }),
      ),
    SucceededTagUpdate: ($, { tag }) => $.set({ ...cleared(tag), notice: "Enregistré." }),
    SucceededTagDelete: ($) => $.evolve({ selected: null, notice: "Enregistré." }),
    FailedTagAction: ($, { message }) => $.evolve({ message }),
    SucceededCreateTag: ($, { tag }) =>
      $.set({ ...cleared(tag), newFacet: $.model.newFacet, notice: "Tag créé." }),
    FailedCreateTag: ($, { message }) => $.evolve({ message }),
  },
  view: (h, model) => {
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value.items : [];
    const facets = AsyncResult.isSuccess(h.queries.facets) ? h.queries.facets.value.items : [];
    const loadError = AsyncResult.isFailure(h.queries.tags)
      ? Option.getOrUndefined(AsyncResult.error(h.queries.tags))
      : AsyncResult.isFailure(h.queries.facets)
        ? Option.getOrUndefined(AsyncResult.error(h.queries.facets))
        : undefined;
    const selected = model.selected;

    return h.section(
      h.h1("Tags"),
      h.p
        .class("sub")
        .children(
          "Structure du contrat : facette, slug, alias, parents multiples. Les alias se résolvent en recherche, les parents en substitution transitive.",
        ),
      model.message.length > 0 && h.p.class("error").children(model.message),
      loadError !== undefined &&
        h.p.class("error").attr("role", "alert").children(`tags indisponibles — ${loadError.code}`),
      model.notice.length > 0 && h.p.class("muted").children(model.notice),
      h.div.class("two-col").children(
        h.div.class("panel").children(
          tags.map((tag) =>
            h.button
              .attr("type", "button")
              .class("row", "row-button", selected !== null && selected.id === tag.id && "selected")
              .on("click", TagsMessage.ClickedTag({ tag }))
              .children(
                h.span
                  .class("chip")
                  .attr("data-kind", tag.facet === "contexte" ? "ctx" : "gen")
                  .children(tag.facet),
                h.div
                  .class("title")
                  .children(
                    h.span(tag.name),
                    h.small(
                      `/ ${tag.slug} · ${tag.aliases.length} alias · ${tag.parents.length} parent(s)`,
                    ),
                  ),
                h.span.class("mono", "muted").children(tag.valueType),
              ),
          ),
        ),
        h.div(
          selected === null
            ? h.div.class("panel", "muted").children("Sélectionne un tag pour l'éditer.")
            : h.div.class("panel").children(
                h.h2(`Éditer « ${selected.name} »`),
                h.div.class("inline-form").children(
                  h.input
                    .attr("aria-label", "Nom")
                    .value(model.name)
                    .on("input", ({ value }) => TagsMessage.UpdatedName({ name: value })),
                  h.input
                    .attr("aria-label", "Couleur")
                    .attr("placeholder", "#7c9cff")
                    .value(model.color)
                    .on("input", ({ value }) => TagsMessage.UpdatedColor({ color: value })),
                  h.button
                    .attr("type", "button")
                    .class("btn btn-primary")
                    .on("click", TagsMessage.ClickedSave())
                    .children("Enregistrer"),
                ),
                h.h3("Alias"),
                h.div.class("chips").children(
                  selected.aliases.map((value) =>
                    h.button
                      .attr("type", "button")
                      .class("chip")
                      .on("click", TagsMessage.ClickedRemoveAlias({ value }))
                      .children(`${value} ×`),
                  ),
                  selected.aliases.length === 0 && h.span.class("muted").children("Aucun alias."),
                ),
                h.div.class("inline-form").children(
                  h.input
                    .attr("placeholder", "nouvel alias")
                    .value(model.alias)
                    .on("input", ({ value }) => TagsMessage.UpdatedAlias({ alias: value })),
                  h.button
                    .attr("type", "button")
                    .class("link")
                    .on("click", TagsMessage.ClickedAddAlias())
                    .children("Ajouter"),
                ),
                h.h3("Parents"),
                h.div.class("chips").children(
                  selected.parents.map((parent) =>
                    h.button
                      .attr("type", "button")
                      .class("chip")
                      .on("click", TagsMessage.ClickedRemoveParent({ tagId: parent }))
                      .children(
                        `${tags.find((candidate) => candidate.id === parent)?.name ?? parent} ×`,
                      ),
                  ),
                  selected.parents.length === 0 && h.span.class("muted").children("Aucun parent."),
                ),
                h.div.class("inline-form").children(
                  h.select
                    .class("select")
                    .attr("aria-label", "Choisir un parent")
                    .value(model.parentId)
                    .on("change", ({ value }) => TagsMessage.UpdatedParentId({ parentId: value }))
                    .children(
                      h.option.attr("value", "").children("Choisir un parent"),
                      tags
                        .filter((candidate) => candidate.id !== selected.id)
                        .map((candidate) =>
                          h.option
                            .attr("value", candidate.id)
                            .children(`${candidate.facet} · ${candidate.name}`),
                        ),
                    ),
                  h.button
                    .attr("type", "button")
                    .class("link")
                    .on("click", TagsMessage.ClickedAddParent())
                    .children("Ajouter"),
                ),
                h.p(
                  h.button
                    .attr("type", "button")
                    .class("link", "danger")
                    .on("click", TagsMessage.ClickedRemoveTag())
                    .children("Supprimer ce tag"),
                ),
              ),
          h.form
            .class("panel")
            .on("submit", TagsMessage.SubmittedCreate())
            .children(
              h.h2("Nouveau tag"),
              h.div.class("inline-form").children(
                h.select
                  .class("select")
                  .attr("name", "facet")
                  .attr("aria-label", "Facette")
                  .value(model.newFacet)
                  .on("change", ({ value }) =>
                    TagsMessage.UpdatedNewFacet({ facet: facetOf(value) }),
                  )
                  .children(
                    facets.map((facet) => h.option.attr("value", facet.name).children(facet.name)),
                  ),
                h.input
                  .attr("placeholder", "slug")
                  .value(model.newSlug)
                  .on("input", ({ value }) => TagsMessage.UpdatedNewSlug({ slug: value })),
                h.input
                  .attr("placeholder", "nom")
                  .value(model.newName)
                  .on("input", ({ value }) => TagsMessage.UpdatedNewName({ name: value })),
                h.button.attr("type", "submit").class("btn btn-primary").children("Créer"),
              ),
            ),
        ),
      ),
    );
  },
}).pipe(
  Component.provide(
    Query.layer().pipe(
      Layer.merge(ListTags.layer),
      Layer.merge(ListFacets.layer),
      Layer.merge(UpdateTag.layer),
      Layer.merge(CreateTag.layer),
    ),
  ),
);
