import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { SonarClient } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { facetLabel } from "../lib/format.ts";
import { ShowToast } from "../lib/toast.ts";
import { guardedBlock } from "./navigation-guard.ts";
import { ApiFailure, FacetTags, fetchFailure } from "./queries.ts";

const t = createTranslator("fr");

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
type Assertion = typeof AssertionSchema.Type;

export const TagEditorMessage = UiSchema.TaggedEnum({
  LoadedAssertions: { assertions: Schema.Array(AssertionSchema) },
  PickedTag: { tagId: Schema.String },
  ClickedRemoveTag: { tagId: Schema.String },
  SucceededSaveTags: { assertions: Schema.Array(AssertionSchema) },
  FailedSaveTags: {},
  DiscardedDraft: {},
});

export const TagEditorModel = Schema.Struct({
  manual: Schema.Array(Schema.String),
  saved: Schema.Array(Schema.String),
});

const manualIds = (assertions: ReadonlyArray<Assertion>): ReadonlyArray<string> => [
  ...new Set(
    assertions
      .filter((view) => !view.inherited && view.source === "manual")
      .map((view) => view.tag.id),
  ),
];

const sameSet = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean =>
  left.length === right.length && left.every((value) => right.includes(value));

export const unsaved = (model: typeof TagEditorModel.Type): boolean =>
  !sameSet(model.manual, model.saved);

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

export const trackTagsInvalidation = Query.Tag("sonar/track-tags");

export class ListAssertions extends Query.Service<ListAssertions>()("tagEditor/ListAssertions", {
  args: { target: TagTarget },
  success: Schema.Struct({ items: Schema.Array(AssertionSchema) }),
  error: ApiFailure,
  staleTime: "0 millis",
}) {
  static readonly layer = this.toLayer(({ target }) =>
    fetchFailure(() => listForTarget(api, target)).pipe(
      Effect.flatMap((page) =>
        decodeAssertions(page.items).pipe(
          Effect.mapError(
            (issue) =>
              new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 }),
          ),
        ),
      ),
      Effect.map((items) => ({ items })),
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
  invalidates: (args) => [ListAssertions.entry({ target: args.target }), trackTagsInvalidation],
}) {
  static readonly layer = this.toLayer(({ target, assertions }) =>
    Effect.tryPromise(() => replaceForTarget(api, target, assertions)).pipe(
      Effect.flatMap((page) => decodeAssertions(page.items)),
      Effect.match({
        onSuccess: (views) => TagEditorMessage.SucceededSaveTags({ assertions: views }),
        onFailure: () => TagEditorMessage.FailedSaveTags(),
      }),
    ),
  );
}

const TagEditorDef = Html.component({
  name: "TagEditor",
  restore: (model) => ({ manual: model.saved, saved: model.saved }),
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
    tags: { query: FacetTags, args: () => ({}) },
  },
});

const saveTags = (target: TagTarget, manual: ReadonlyArray<string>) =>
  ReplaceTags.make({ target, assertions: manual.map((tagId) => ({ tagId, value: null })) });

const sourceKey = {
  album: "tags.source.album",
  artist: "tags.source.artist",
  track: "tags.source.track",
} as const;

const viaLabel = (via: Assertion["via"]): string | undefined => {
  if (via === null) return undefined;
  if (via.type === "album" || via.type === "artist" || via.type === "track")
    return t("tags.inherited", { source: t(sourceKey[via.type]) });
  return undefined;
};

export const TagEditor = TagEditorDef.make({
  init: () => ({ manual: [], saved: [] }),
  update: {
    LoadedAssertions: ($, { assertions }) => {
      const ids = manualIds(assertions);
      return $.evolve({ manual: ids, saved: ids });
    },
    PickedTag: ($, { tagId }) => {
      if (tagId.length === 0 || $.model.manual.includes(tagId)) return $.model;
      const manual = [...$.model.manual, tagId];
      return $.evolve({ manual }).run(saveTags($.props.target, manual));
    },
    ClickedRemoveTag: ($, { tagId }) => {
      if (!$.model.manual.includes(tagId)) return $.model;
      const manual = $.model.manual.filter((value) => value !== tagId);
      return $.evolve({ manual }).run(saveTags($.props.target, manual));
    },
    SucceededSaveTags: ($, { assertions }) => {
      const ids = manualIds(assertions);
      return $.evolve({ manual: ids, saved: ids });
    },
    FailedSaveTags: ($) =>
      $.evolve({ manual: $.model.saved }).run(
        ShowToast.make({ message: t("tags.saveFailed"), tone: "danger" }),
      ),
    DiscardedDraft: ($) => $.evolve({ manual: $.model.saved }),
  },
  subscriptions: ({ model, props }) => [
    unsaved(model) &&
      guardedBlock({
        key: `tag-editor:${props.target.type}:${props.target.id}`,
        onDiscard: TagEditorMessage.DiscardedDraft(),
      }),
  ],
  view: (h, model) => {
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value.items : [];
    const assertions = AsyncResult.isSuccess(h.queries.assertions)
      ? h.queries.assertions.value.items
      : [];
    const nameOf = (tagId: string): string =>
      tags.find((tag) => tag.id === tagId)?.name ??
      assertions.find((view) => view.tag.id === tagId)?.tag.name ??
      "…";
    const shown = new Set(model.manual);
    const others = assertions.filter((view) => {
      if (shown.has(view.tag.id)) return false;
      shown.add(view.tag.id);
      return true;
    });
    const available = tags.filter((tag) => !model.manual.includes(tag.id) && tag.hidden !== true);

    return h.div.class("tag-editor").children(
      h.div.class("chips", "tag-editor-chips").children(
        model.manual.map((tagId) =>
          h.button
            .attr("type", "button")
            .class("chip", "chip--removable")
            .attr("aria-label", t("tags.remove", { tag: nameOf(tagId) }))
            .on("click", TagEditorMessage.ClickedRemoveTag({ tagId }))
            .children(nameOf(tagId), h.span.attr("aria-hidden", "true").children("×")),
        ),
        others.map((view) =>
          h.span
            .class("chip")
            .attr("data-kind", view.tag.facet === "contexte" ? "ctx" : undefined)
            .children(
              view.tag.name,
              view.inherited
                ? h.small.children(` · ${viaLabel(view.via) ?? ""}`)
                : view.source !== "manual" &&
                    h.small.children(
                      ` · ${t(view.source === "auto" ? "tags.provenance.auto" : "tags.provenance.import")}`,
                    ),
            ),
        ),
        model.manual.length === 0 &&
          others.length === 0 &&
          h.span.class("muted").children(t("tags.none")),
      ),
      h.select
        .class("select", "tag-editor-picker")
        .attr("aria-label", t("tags.add"))
        .value("")
        .on("change", ({ value }) => TagEditorMessage.PickedTag({ tagId: value }))
        .children(
          h.option.attr("value", "").children(`${t("tags.add")}…`),
          available.map((tag) =>
            h.option.attr("value", tag.id).children(`${facetLabel(tag.facet)} · ${tag.name}`),
          ),
        ),
    );
  },
}).pipe(
  Component.provide(Layer.mergeAll(ListAssertions.layer, FacetTags.layer, ReplaceTags.layer)),
);
