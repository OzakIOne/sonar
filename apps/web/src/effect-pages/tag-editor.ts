import { Command, Component, Query, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { SonarClient } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";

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

const AssertionSchema = Schema.Struct({
  tag: TagSchema,
  value: Schema.NullOr(Schema.Union([Schema.String, Schema.Number])),
  source: Schema.Literals(["manual", "auto", "import"]),
  inherited: Schema.Boolean,
  via: Schema.NullOr(Schema.Struct({ type: Schema.String, id: Schema.String })),
});

export const TagTarget = Schema.Struct({
  type: Schema.Literals(["track", "album", "artist"]),
  id: Schema.String,
});

export const TagEditorProps = Schema.Struct({ target: TagTarget });

type TagTarget = typeof TagTarget.Type;
type Tag = typeof TagSchema.Type;
type Assertion = typeof AssertionSchema.Type;

export const TagEditorMessage = UiSchema.TaggedEnum({
  LoadedAssertions: { assertions: Schema.Array(AssertionSchema) },
  UpdatedChoice: { choice: Schema.String },
  ClickedAdd: {},
  ClickedRemoveChoice: { tagId: Schema.String },
  ClickedSave: {},
  SucceededSaveTags: { assertions: Schema.Array(AssertionSchema) },
  FailedSaveTags: { message: Schema.String },
});

export const TagEditorModel = Schema.Struct({
  manual: Schema.Array(Schema.String),
  choice: Schema.String,
  message: Schema.String,
  notice: Schema.String,
});

const errorText = (error: unknown): string =>
  error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Échec";

const manualIds = (assertions: ReadonlyArray<Assertion>): ReadonlyArray<string> =>
  assertions
    .filter((view) => !view.inherited && view.source === "manual")
    .map((view) => view.tag.id);

const listForTarget = (client: SonarClient, target: TagTarget) => {
  if (target.type === "album") return client.tags.forAlbum(target.id, false);
  if (target.type === "artist") return client.tags.forArtist(target.id, false);
  return client.tags.forTrack(target.id);
};

const replaceForTarget = (
  client: SonarClient,
  target: TagTarget,
  assertions: ReadonlyArray<{ tagId: string; value: string | number | null }>,
) => {
  if (target.type === "album") return client.tags.replaceForAlbum(target.id, assertions);
  if (target.type === "artist") return client.tags.replaceForArtist(target.id, assertions);
  return client.tags.replaceForTrack(target.id, assertions);
};

const decodeAssertions = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(AssertionSchema))(items);

const decodeTags = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(TagSchema))(items);

export class ListAssertions extends Query.Service<ListAssertions>()("tagEditor/ListAssertions", {
  args: { target: TagTarget },
  success: Schema.Struct({ items: Schema.Array(AssertionSchema) }),
  staleTime: "0 millis",
}) {
  static readonly layer = this.toLayer(({ target }) =>
    Effect.promise(() => listForTarget(api, target)).pipe(
      Effect.flatMap((page) => decodeAssertions(page.items)),
      Effect.map((items) => ({ items })),
      Effect.orDie,
    ),
  );
}

export class ListTags extends Query.Service<ListTags>()("tagEditor/ListTags", {
  args: {},
  success: Schema.Struct({ items: Schema.Array(TagSchema) }),
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(() =>
    Effect.promise(() => api.tags.list({ limit: 200, sort: "facet" })).pipe(
      Effect.flatMap((page) => decodeTags(page.items)),
      Effect.map((items) => ({ items })),
      Effect.orDie,
    ),
  );
}

export class ReplaceTags extends Command.Service<ReplaceTags>()("tagEditor/ReplaceTags", {
  args: {
    target: TagTarget,
    assertions: Schema.Array(
      Schema.Struct({ tagId: Schema.String, value: Schema.NullOr(Schema.String) }),
    ),
  },
  success: TagEditorMessage,
  mode: "switch",
  invalidates: (args) => [ListAssertions.entry({ target: args.target })],
}) {
  static readonly layer = this.toLayer(({ target, assertions }) =>
    Effect.promise(() => replaceForTarget(api, target, assertions)).pipe(
      Effect.flatMap((page) => decodeAssertions(page.items)),
      Effect.match({
        onSuccess: (views) => TagEditorMessage.SucceededSaveTags({ assertions: views }),
        onFailure: (error) => TagEditorMessage.FailedSaveTags({ message: errorText(error) }),
      }),
    ),
  );
}

const TagEditorDef = Html.component({
  name: "TagEditor",
  restore: (model) => ({ ...model, choice: "", message: "", notice: "" }),
  props: TagEditorProps,
  model: TagEditorModel,
  message: TagEditorMessage,
  queries: {
    assertions: {
      query: ListAssertions,
      args: ({ props }) => ({ target: props.target }),
      onChange: (result) =>
        TagEditorMessage.LoadedAssertions({
          assertions: AsyncResult.isSuccess(result) ? result.value.items : [],
        }),
    },
    tags: { query: ListTags, args: () => ({}) },
  },
});

const tagName = (tags: ReadonlyArray<Tag>, tagId: string): string =>
  tags.find((tag) => tag.id === tagId)?.name ?? tagId.slice(0, 8);

const unsaved = (model: typeof TagEditorModel.Type): boolean =>
  model.manual.length > 0 || model.choice.length > 0;

export const TagEditor = TagEditorDef.make({
  init: () => ({ manual: [], choice: "", message: "", notice: "" }),
  update: {
    LoadedAssertions: ($, { assertions }) => $.evolve({ manual: manualIds(assertions) }),
    UpdatedChoice: ($, { choice }) => $.evolve({ choice }),
    ClickedAdd: ($) => {
      const tagId = $.model.choice;
      if (tagId.length === 0 || $.model.manual.includes(tagId)) return $.model;
      return $.evolve({ manual: [...$.model.manual, tagId], choice: "" });
    },
    ClickedRemoveChoice: ($, { tagId }) =>
      $.evolve({ manual: $.model.manual.filter((value) => value !== tagId) }),
    ClickedSave: ($) =>
      $.evolve({ message: "", notice: "" }).run(
        ReplaceTags.make({
          target: $.props.target,
          assertions: $.model.manual.map((tagId) => ({ tagId, value: null })),
        }),
      ),
    SucceededSaveTags: ($, { assertions }) =>
      $.evolve({ manual: manualIds(assertions), notice: "Tags enregistrés." }),
    FailedSaveTags: ($, { message }) => $.evolve({ message }),
  },
  subscriptions: ({ model }) => [unsaved(model) && Router.blocked("draft")],
  view: (h, model) => {
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value.items : [];
    const assertions = AsyncResult.isSuccess(h.queries.assertions)
      ? h.queries.assertions.value.items
      : [];

    return h.div.class("tag-editor").children(
      h.div.class("chips").children(
        assertions.map((view) =>
          h.span
            .class("chip")
            .attr("data-kind", view.tag.facet === "contexte" ? "ctx" : "gen")
            .children(
              view.tag.name,
              view.source !== "manual" && ` · ${view.source}`,
              view.inherited && view.via !== null && ` · hérité (${view.via.type})`,
            ),
        ),
        assertions.length === 0 && h.span.class("muted").children("Aucun tag."),
      ),
      h.div.class("chips").children(
        model.manual.map((tagId) =>
          h.button
            .attr("type", "button")
            .class("chip")
            .on("click", TagEditorMessage.ClickedRemoveChoice({ tagId }))
            .children(`${tagName(tags, tagId)} ×`),
        ),
      ),
      h.div.class("inline-form").children(
        h.select
          .class("select")
          .attr("aria-label", "Tag")
          .value(model.choice)
          .on("change", ({ value }) => TagEditorMessage.UpdatedChoice({ choice: value }))
          .children(
            h.option.attr("value", "").children("Choisir un tag"),
            tags
              .filter((tag) => !model.manual.includes(tag.id))
              .map((tag) => h.option.attr("value", tag.id).children(`${tag.facet} · ${tag.name}`)),
          ),
        h.button
          .attr("type", "button")
          .class("link")
          .on("click", TagEditorMessage.ClickedAdd())
          .children("Ajouter"),
        h.button
          .attr("type", "button")
          .class("btn btn-primary btn-sm")
          .on("click", TagEditorMessage.ClickedSave())
          .children("Enregistrer"),
      ),
      model.notice.length > 0 && h.p.class("muted").children(model.notice),
      model.message.length > 0 && h.p.class("error").children(model.message),
    );
  },
}).pipe(Component.provide(Layer.mergeAll(ListAssertions.layer, ListTags.layer, ReplaceTags.layer)));
