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

const TagValue = Schema.NullOr(Schema.Union([Schema.String, Schema.Number]));

const ManualAssertion = Schema.Struct({
  tagId: Schema.String,
  value: TagValue,
});

const TagSchema = Schema.Struct({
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
  value: TagValue,
  source: Schema.Literals(["manual", "auto", "import"]),
  inherited: Schema.Boolean,
  via: Schema.NullOr(Schema.Struct({ type: Schema.String, id: Schema.String })),
});

const TagTarget = Schema.Struct({
  type: Schema.Literals(["track", "album", "artist"]),
  id: Schema.String,
});

const TagEditorProps = Schema.Struct({ target: TagTarget });

type TagTarget = typeof TagTarget.Type;
type Assertion = typeof AssertionSchema.Type;
type ManualAssertion = typeof ManualAssertion.Type;

export const TagEditorMessage = UiSchema.TaggedEnum({
  LoadedAssertions: { assertions: Schema.Array(AssertionSchema) },
  IgnoredAssertions: {},
  PickedTag: { tagId: Schema.String },
  ClickedRemoveTag: { tagId: Schema.String },
  SucceededSaveTags: { assertions: Schema.Array(AssertionSchema) },
  FailedSaveTags: {},
  DiscardedDraft: {},
});

const TagEditorModel = Schema.Struct({
  manual: Schema.Array(ManualAssertion),
  saved: Schema.Array(ManualAssertion),
  rollback: Schema.NullOr(Schema.Array(ManualAssertion)),
});

const manualEntries = (assertions: ReadonlyArray<Assertion>): ReadonlyArray<ManualAssertion> => {
  const seen = new Set<string>();
  const entries: Array<ManualAssertion> = [];
  for (const view of assertions) {
    if (view.inherited || view.source !== "manual" || seen.has(view.tag.id)) continue;
    seen.add(view.tag.id);
    entries.push({ tagId: view.tag.id, value: view.value });
  }
  return entries;
};

const sameEntries = (
  left: ReadonlyArray<ManualAssertion>,
  right: ReadonlyArray<ManualAssertion>,
): boolean =>
  left.length === right.length &&
  left.every((entry) =>
    right.some((other) => other.tagId === entry.tagId && other.value === entry.value),
  );

export const unsaved = (model: typeof TagEditorModel.Type): boolean =>
  !sameEntries(model.manual, model.saved);

const formatTagLabel = (name: string, value: string | number | null): string =>
  value === null ? name : `${name} · ${String(value)}`;

const listForTarget = (client: SonarClient, target: TagTarget) => {
  if (target.type === "album") return client.tags.forAlbum(target.id, false);
  if (target.type === "artist") return client.tags.forArtist(target.id, false);
  return client.tags.forTrack(target.id);
};

const replaceForTarget = (
  client: SonarClient,
  target: TagTarget,
  assertions: ReadonlyArray<ManualAssertion>,
) => {
  if (target.type === "album") return client.tags.replaceForAlbum(target.id, assertions);
  if (target.type === "artist") return client.tags.replaceForArtist(target.id, assertions);
  return client.tags.replaceForTrack(target.id, assertions);
};

const decodeAssertions = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(AssertionSchema))(items);

export const trackTagsInvalidation = Query.Tag("sonar/track-tags");

class ListAssertions extends Query.Service<ListAssertions>()("tagEditor/ListAssertions", {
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
    assertions: Schema.Array(ManualAssertion),
  },
  success: TagEditorMessage,
  mode: "switch",
  invalidates: (args) => [ListAssertions.entry({ target: args.target }), trackTagsInvalidation],
}) {
  static readonly layer = this.toLayer(({ target, assertions }) =>
    Effect.tryPromise({
      try: () => replaceForTarget(api, target, assertions),
      catch: (cause) => cause,
    }).pipe(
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
  restore: (model) => ({ manual: model.saved, saved: model.saved, rollback: null }),
  props: TagEditorProps,
  model: TagEditorModel,
  message: TagEditorMessage,
  queries: {
    assertions: {
      query: ListAssertions,
      args: ({ props }) => ({ target: props.target }),
      onChange: (result) =>
        AsyncResult.isSuccess(result)
          ? TagEditorMessage.LoadedAssertions({ assertions: result.value.items })
          : TagEditorMessage.IgnoredAssertions(),
    },
    tags: { query: FacetTags, args: () => ({}) },
  },
});

const saveTags = (target: TagTarget, manual: ReadonlyArray<ManualAssertion>) =>
  ReplaceTags.make({ target, assertions: [...manual] });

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
  init: () => ({ manual: [], saved: [], rollback: null }),
  update: {
    LoadedAssertions: ($, { assertions }) => {
      if ($.model.rollback !== null) return $.model;
      const entries = manualEntries(assertions);
      return $.evolve({ manual: entries, saved: entries });
    },
    IgnoredAssertions: ($) => $.model,
    PickedTag: ($, { tagId }) => {
      if (
        !AsyncResult.isSuccess($.queries.assertions) ||
        tagId.length === 0 ||
        $.model.manual.some((entry) => entry.tagId === tagId)
      ) {
        return $.model;
      }
      const manual = [...$.model.manual, { tagId, value: null }];
      const rollback = $.model.rollback ?? $.model.saved;
      return $.evolve({ manual, rollback }).run(saveTags($.props.target, manual));
    },
    ClickedRemoveTag: ($, { tagId }) => {
      if (
        !AsyncResult.isSuccess($.queries.assertions) ||
        !$.model.manual.some((entry) => entry.tagId === tagId)
      ) {
        return $.model;
      }
      const manual = $.model.manual.filter((entry) => entry.tagId !== tagId);
      const rollback = $.model.rollback ?? $.model.saved;
      return $.evolve({ manual, rollback }).run(saveTags($.props.target, manual));
    },
    SucceededSaveTags: ($, { assertions }) => {
      const entries = manualEntries(assertions);
      return $.evolve({ manual: entries, saved: entries, rollback: null });
    },
    FailedSaveTags: ($) => {
      const restored = $.model.rollback ?? $.model.saved;
      return $.evolve({ manual: restored, saved: restored, rollback: null }).run(
        ShowToast.make({ message: t("tags.saveFailed"), tone: "danger" }),
      );
    },
    DiscardedDraft: ($) => {
      const restored = $.model.rollback ?? $.model.saved;
      return $.evolve({ manual: restored, saved: restored, rollback: null });
    },
  },
  subscriptions: ({ model, props }) => [
    unsaved(model) &&
      guardedBlock({
        key: `tag-editor:${props.target.type}:${props.target.id}`,
        onDiscard: TagEditorMessage.DiscardedDraft(),
      }),
  ],
  view: (h, model) => {
    const tagsResult = h.queries.tags;
    const assertionsResult = h.queries.assertions;
    const tags = AsyncResult.isSuccess(tagsResult) ? tagsResult.value.items : [];
    const assertions = AsyncResult.isSuccess(assertionsResult) ? assertionsResult.value.items : [];
    const assertionsFailed = AsyncResult.isFailure(assertionsResult);
    const catalogEmpty = AsyncResult.isSuccess(tagsResult) && tags.length === 0;
    const pickerDisabled =
      assertionsFailed || !AsyncResult.isSuccess(assertionsResult) || catalogEmpty;
    const nameOf = (tagId: string): string =>
      tags.find((tag) => tag.id === tagId)?.name ??
      assertions.find((view) => view.tag.id === tagId)?.tag.name ??
      "…";
    const manualIds = new Set(model.manual.map((entry) => entry.tagId));
    const shown = new Set(manualIds);
    const others = assertions.filter((view) => {
      if (shown.has(view.tag.id)) return false;
      shown.add(view.tag.id);
      return true;
    });
    const available = tags.filter((tag) => !manualIds.has(tag.id) && tag.hidden !== true);

    return h.div.class("tag-editor").children(
      assertionsFailed && h.p.class("error").attr("role", "alert").children(t("tags.loadFailed")),
      h.div.class("chips", "tag-editor-chips").children(
        model.manual.map((entry) => {
          const name = nameOf(entry.tagId);
          return h.button
            .key(entry.tagId)
            .attr("type", "button")
            .class("chip", "chip--removable")
            .disabled(assertionsFailed)
            .attr("aria-label", t("tags.remove", { tag: name }))
            .on("click", TagEditorMessage.ClickedRemoveTag({ tagId: entry.tagId }))
            .children(
              formatTagLabel(name, entry.value),
              h.span.attr("aria-hidden", "true").children("×"),
            );
        }),
        others.map((view) =>
          h.span
            .key(`${view.tag.id}:${view.source}:${String(view.inherited)}`)
            .class("chip")
            .attr("data-kind", view.tag.facet === "contexte" ? "ctx" : undefined)
            .children(
              formatTagLabel(view.tag.name, view.value),
              view.inherited
                ? h.small.children(` · ${viaLabel(view.via) ?? ""}`)
                : view.source !== "manual" &&
                    h.small.children(
                      ` · ${t(view.source === "auto" ? "tags.provenance.auto" : "tags.provenance.import")}`,
                    ),
            ),
        ),
        !assertionsFailed &&
          model.manual.length === 0 &&
          others.length === 0 &&
          h.span.class("muted").children(t("tags.none")),
      ),
      h.select
        .class("select", "tag-editor-picker")
        .attr("aria-label", t("tags.add"))
        .disabled(pickerDisabled)
        .value("")
        .on("change", ({ value }) => TagEditorMessage.PickedTag({ tagId: value }))
        .children(
          h.option.attr("value", "").children(`${t("tags.add")}…`),
          available.map((tag) =>
            h.option.attr("value", tag.id).children(`${facetLabel(tag.facet)} · ${tag.name}`),
          ),
        ),
      catalogEmpty && h.p.class("muted").children(t("tags.emptyCatalog")),
    );
  },
}).pipe(
  Component.provide(Layer.mergeAll(ListAssertions.layer, FacetTags.layer, ReplaceTags.layer)),
);
