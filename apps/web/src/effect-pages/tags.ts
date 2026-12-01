import { Command, Component, Mount, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { SonarClient } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { countLabel, facetLabel, plural } from "../lib/format.ts";
import { ShowToast } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { guardedBlock } from "./navigation-guard.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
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

type FacetNameValue = typeof FacetName.Type;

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

const FacetSchema = Schema.Struct({
  name: FacetName,
  valueType: Schema.Literals(["enum", "number", "date", "text"]),
  multiValued: Schema.Boolean,
  tagCount: Schema.Number,
});

type Tag = typeof TagSchema.Type;

const facetOf = (value: string): FacetNameValue =>
  Option.getOrElse(Schema.decodeUnknownOption(FacetName)(value), () => "genre");

const shortHash = (value: string): string => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

const slugify = (name: string): string => {
  const normalized = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized.length > 0 ? normalized : `tag-${shortHash(name.trim())}`;
};

const errorText = (error: unknown): string => {
  if (error instanceof SonarApiError) {
    if (error.code === "slug_conflict" || error.code === "alias_conflict") {
      return t("taxonomy.error.conflict");
    }
    if (error.code === "parent_cycle") return t("taxonomy.error.cycle");
  }
  return t("taxonomy.error.generic");
};

export const runTagRequest = <Value, Success, Failure>(options: {
  readonly run: () => Promise<Value>;
  readonly onSuccess: (value: Value) => Success;
  readonly onFailure: (message: string) => Failure;
}): Effect.Effect<Success | Failure> =>
  Effect.tryPromise({ try: options.run, catch: (cause) => cause }).pipe(
    Effect.match({
      onSuccess: options.onSuccess,
      onFailure: (error) => options.onFailure(errorText(error)),
    }),
  );

const listTags = (client: SonarClient) => client.tags.list({ limit: 200, sort: "facet" });

const decodeTags = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(TagSchema))(items);

const decodeFailure = (error: unknown): ApiFailure =>
  error instanceof ApiFailure
    ? error
    : new ApiFailure({
        code: "invalid_response",
        detail: error instanceof Error ? error.message : "",
        status: 0,
      });

const decodeFacets = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(FacetSchema))(items);

class ListTags extends Query.Service<ListTags>()("tags/ListTags", {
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

class ListFacets extends Query.Service<ListFacets>()("tags/ListFacets", {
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

class RetryTags extends Command.Service<RetryTags>()("tags/RetryTags", {
  args: {},
  invalidates: () => [ListTags.entry({}), ListFacets.entry({})],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export const TagsMessage = UiSchema.TaggedEnum({
  ClickedTag: { tag: TagSchema },
  ClickedOpenCreate: {},
  ClickedRetry: {},
  UpdatedName: { name: Schema.String },
  UpdatedColor: { color: Schema.String },
  UpdatedAlias: { alias: Schema.String },
  UpdatedParentId: { parentId: Schema.String },
  UpdatedNewFacet: { facet: FacetName },
  UpdatedNewName: { name: Schema.String },
  ClickedSave: {},
  ClickedAddAlias: {},
  ClickedRemoveAlias: { value: Schema.String },
  ClickedAddParent: {},
  ClickedRemoveParent: { tagId: Schema.String },
  ClickedRemoveTag: {},
  ConfirmedRemoveTag: {},
  CancelledRemoveTag: {},
  SubmittedCreate: {},
  SucceededTagUpdate: { tag: TagSchema },
  SucceededTagDelete: {},
  FailedTagAction: { message: Schema.String },
  SucceededCreateTag: { tag: TagSchema },
  FailedCreateTag: { message: Schema.String },
  DiscardedDraft: {},
});

const TagsModel = Schema.Struct({
  selected: Schema.NullOr(TagSchema),
  creating: Schema.Boolean,
  confirmDelete: Schema.Boolean,
  message: Schema.String,
  editError: Schema.String,
  createError: Schema.String,
  name: Schema.String,
  color: Schema.String,
  alias: Schema.String,
  parentId: Schema.String,
  newFacet: FacetName,
  newName: Schema.String,
});

type Model = typeof TagsModel.Type;

const cleared = (tag: Tag): Model => ({
  selected: tag,
  creating: false,
  confirmDelete: false,
  message: "",
  editError: "",
  createError: "",
  name: tag.name,
  color: tag.color === null ? "" : tag.color,
  alias: "",
  parentId: "",
  newFacet: "genre",
  newName: "",
});

const hasUnsavedDraft = (model: Model): boolean =>
  model.selected !== null &&
  (model.name !== model.selected.name || model.color !== (model.selected.color ?? ""));

const TagAction = Schema.Literals([
  "updateName",
  "addAlias",
  "removeAlias",
  "addParent",
  "removeParent",
  "remove",
]);

type TagAction = typeof TagAction.Type;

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
  invalidates: () => [ListTags.entry({}), ListFacets.entry({}), FacetTags.entry({})],
}) {
  static readonly layer = this.toLayer(({ action, tagId, name, color, alias, parents }) => {
    if (action === "remove") {
      return runTagRequest({
        run: () => api.tags.remove(tagId),
        onSuccess: () => TagsMessage.SucceededTagDelete(),
        onFailure: (message) => TagsMessage.FailedTagAction({ message }),
      });
    }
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
      }
    };
    return runTagRequest({
      run: write,
      onSuccess: (tag) => TagsMessage.SucceededTagUpdate({ tag }),
      onFailure: (message) => TagsMessage.FailedTagAction({ message }),
    });
  });
}

export class CreateTag extends Command.Service<CreateTag>()("tags/CreateTag", {
  args: { facet: FacetName, slug: Schema.String, name: Schema.String },
  success: TagsMessage,
  mode: "queue",
  invalidates: () => [ListTags.entry({}), ListFacets.entry({}), FacetTags.entry({})],
}) {
  static readonly layer = this.toLayer(({ facet, slug, name }) =>
    runTagRequest({
      run: () => api.tags.create({ facet, slug, name }),
      onSuccess: (tag) => TagsMessage.SucceededCreateTag({ tag }),
      onFailure: (message) => TagsMessage.FailedCreateTag({ message }),
    }),
  );
}

export const FocusCreateInput = Mount.make("FocusCreateTagInput", {}, (input: HTMLInputElement) =>
  Effect.sync(() => input.focus()).pipe(Effect.as(Component.noop)),
);

const TagsPageDef = Html.component({
  name: "TagsPage",
  restore: (model) => ({
    ...model,
    confirmDelete: false,
    message: "",
    editError: "",
    createError: "",
  }),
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

const tagRowMeta = (tag: Tag, tags: ReadonlyArray<Tag>): string => {
  const aliasPart =
    tag.aliases.length > 0
      ? plural({
          count: tag.aliases.length,
          one: "taxonomy.aliasCount.one",
          other: "taxonomy.aliasCount.other",
        })
      : undefined;
  const parentNames = tag.parents
    .map((parentId) => tags.find((candidate) => candidate.id === parentId)?.name)
    .filter((name): name is string => name !== undefined);
  const parentPart =
    parentNames.length > 0 ? t("taxonomy.partOf", { parents: parentNames.join(", ") }) : undefined;
  return [aliasPart, parentPart].filter((part) => part !== undefined).join(" · ");
};

const defaultFacets: ReadonlyArray<FacetNameValue> = [
  "genre",
  "mood",
  "contexte",
  "energie",
  "langue",
  "epoque",
  "version",
  "bpm",
  "custom",
];

const TagsPageNoDeps = TagsPageDef.make({
  init: () => ({
    selected: null,
    creating: false,
    confirmDelete: false,
    message: "",
    editError: "",
    createError: "",
    name: "",
    color: "",
    alias: "",
    parentId: "",
    newFacet: "genre",
    newName: "",
  }),
  update: {
    ClickedTag: ($, { tag }) => $.set(cleared(tag)),
    ClickedOpenCreate: ($) => $.evolve({ creating: true, createError: "" }),
    ClickedRetry: ($) => $.run(RetryTags.make({})),
    UpdatedName: ($, { name }) => $.evolve({ name, editError: "" }),
    UpdatedColor: ($, { color }) => $.evolve({ color }),
    UpdatedAlias: ($, { alias }) => $.evolve({ alias }),
    UpdatedParentId: ($, { parentId }) => $.evolve({ parentId }),
    UpdatedNewFacet: ($, { facet }) => $.evolve({ newFacet: facet }),
    UpdatedNewName: ($, { name }) => $.evolve({ newName: name, createError: "" }),
    ClickedSave: ($) => {
      const name = $.model.name.trim();
      if (name.length === 0) {
        return $.evolve({ editError: t("taxonomy.new.nameRequired") });
      }
      const command = write($.model, "updateName", {
        name,
        color: $.model.color.trim().length > 0 ? $.model.color.trim() : null,
      });
      return command === null ? $.model : $.evolve({ message: "", editError: "" }).run(command);
    },
    ClickedAddAlias: ($) => {
      const alias = $.model.alias.trim();
      if (alias.length === 0) return $.model;
      const command = write($.model, "addAlias", { alias });
      return command === null ? $.model : $.evolve({ message: "" }).run(command);
    },
    ClickedRemoveAlias: ($, { value }) => {
      const command = write($.model, "removeAlias", { alias: value });
      return command === null ? $.model : $.evolve({ message: "" }).run(command);
    },
    ClickedAddParent: ($) => {
      const tag = $.model.selected;
      if (tag === null || $.model.parentId.length === 0 || tag.parents.includes($.model.parentId)) {
        return $.model;
      }
      const parents = Array.from(new Set([...tag.parents, $.model.parentId]));
      const command = write($.model, "addParent", { parents });
      return command === null ? $.model : $.evolve({ message: "" }).run(command);
    },
    ClickedRemoveParent: ($, { tagId }) => {
      const tag = $.model.selected;
      if (tag === null) return $.model;
      const command = write($.model, "removeParent", {
        parents: tag.parents.filter((parent) => parent !== tagId),
      });
      return command === null ? $.model : $.evolve({ message: "" }).run(command);
    },
    ClickedRemoveTag: ($) =>
      $.model.selected === null ? $.model : $.evolve({ confirmDelete: true }),
    CancelledRemoveTag: ($) => $.evolve({ confirmDelete: false }),
    ConfirmedRemoveTag: ($) => {
      const command = write($.model, "remove", {});
      return command === null
        ? $.evolve({ confirmDelete: false })
        : $.evolve({ confirmDelete: false, message: "" }).run(command);
    },
    SubmittedCreate: ($) => {
      const name = $.model.newName.trim();
      if (name.length === 0) {
        return $.evolve({ createError: t("taxonomy.new.nameRequired") });
      }
      return $.evolve({ message: "", createError: "" }).run(
        CreateTag.make({
          facet: $.model.newFacet,
          slug: slugify(name),
          name,
        }),
      );
    },
    SucceededTagUpdate: ($, { tag }) =>
      $.set(cleared(tag)).run(ShowToast.make({ message: t("taxonomy.saved"), tone: "success" })),
    SucceededTagDelete: ($) =>
      $.evolve({ selected: null, confirmDelete: false, editError: "", name: "", color: "" }).run(
        ShowToast.make({ message: t("taxonomy.deleted"), tone: "success" }),
      ),
    FailedTagAction: ($, { message }) => $.evolve({ message }),
    SucceededCreateTag: ($, { tag }) =>
      $.set({ ...cleared(tag), newFacet: $.model.newFacet }).run(
        ShowToast.make({
          message: t("taxonomy.created", { name: tag.name }),
          tone: "success",
        }),
      ),
    FailedCreateTag: ($, { message }) => $.evolve({ createError: message }),
    DiscardedDraft: ($) => ($.model.selected === null ? $.model : $.set(cleared($.model.selected))),
  },
  subscriptions: ({ model }) => [
    model.selected !== null &&
      hasUnsavedDraft(model) &&
      guardedBlock({
        key: `tags:${model.selected.id}`,
        onDiscard: TagsMessage.DiscardedDraft(),
      }),
  ],
  view: (h, model) => {
    const tagsResult = h.queries.tags;
    const facetsResult = h.queries.facets;
    const tags = AsyncResult.isSuccess(tagsResult) ? tagsResult.value.items : [];
    const facetOptions =
      AsyncResult.isSuccess(facetsResult) && facetsResult.value.items.length > 0
        ? facetsResult.value.items.map((facet) => facet.name)
        : defaultFacets;
    const failed = AsyncResult.isFailure(tagsResult) || AsyncResult.isFailure(facetsResult);
    const loading = !failed && !AsyncResult.isSuccess(tagsResult);
    const selected = model.selected;
    const updating = h.isRunning(UpdateTag);
    const creating = h.isRunning(CreateTag);

    const createForm = (autoFocus: boolean) =>
      h.form
        .class("panel tags-create")
        .attr("novalidate", "")
        .on("submit", TagsMessage.SubmittedCreate())
        .children(
          h.h2(t("taxonomy.new")),
          h.div.class("inline-form").children(
            h.select
              .class("select")
              .attr("name", "facet")
              .attr("aria-label", t("taxonomy.new.facet"))
              .value(model.newFacet)
              .on("change", ({ value }) => TagsMessage.UpdatedNewFacet({ facet: facetOf(value) }))
              .children(
                facetOptions.map((facet) =>
                  h.option.key(facet).attr("value", facet).children(facetLabel(facet)),
                ),
              ),
            autoFocus
              ? h.input
                  .class("input")
                  .onMount(FocusCreateInput())
                  .attrs({
                    placeholder: t("taxonomy.new.namePlaceholder"),
                    "aria-label": t("taxonomy.new.name"),
                    "aria-invalid": model.createError.length > 0 ? "true" : undefined,
                  })
                  .value(model.newName)
                  .on("input", ({ value }) => TagsMessage.UpdatedNewName({ name: value }))
              : h.input
                  .class("input")
                  .attrs({
                    placeholder: t("taxonomy.new.namePlaceholder"),
                    "aria-label": t("taxonomy.new.name"),
                    "aria-invalid": model.createError.length > 0 ? "true" : undefined,
                  })
                  .value(model.newName)
                  .on("input", ({ value }) => TagsMessage.UpdatedNewName({ name: value })),
            h.button
              .attr("type", "submit")
              .class("btn btn-primary")
              .disabled(creating)
              .children(t("taxonomy.new.submit")),
          ),
          model.createError.length > 0 &&
            h.p.class("field-error").attr("role", "alert").children(model.createError),
        );

    const body = () => {
      if (failed) {
        return LoadError(h, {
          message: t("taxonomy.loadFailed"),
          retry: TagsMessage.ClickedRetry(),
        });
      }
      if (loading) return SkeletonRows(h, 6);
      if (tags.length === 0) {
        return h.div.class("tags-empty-wrap").children(
          EmptyState(h, {
            text: t("taxonomy.empty"),
            action:
              !model.creating &&
              h.button
                .attr("type", "button")
                .class("btn btn-primary")
                .on("click", TagsMessage.ClickedOpenCreate())
                .children(t("taxonomy.new.submit")),
          }),
          model.creating && createForm(true),
        );
      }
      return h.div.class("two-col tags-layout").children(
        h.div.class("panel").children(
          tags.map((tag) => {
            const meta = tagRowMeta(tag, tags);
            return h.button
              .key(tag.id)
              .attr("type", "button")
              .class("row", "row-button", selected !== null && selected.id === tag.id && "selected")
              .on("click", TagsMessage.ClickedTag({ tag }))
              .children(
                h.span
                  .class("chip")
                  .attr("data-kind", tag.facet === "contexte" ? "ctx" : "gen")
                  .children(facetLabel(tag.facet)),
                h.div.class("title").children(h.span(tag.name), meta.length > 0 && h.small(meta)),
              );
          }),
        ),
        h.div.class("tags-editor").children(
          selected === null
            ? h.div.class("panel muted").children(t("taxonomy.pick"))
            : h.div.class("panel tags-editor-card").children(
                h.h2(t("taxonomy.edit", { name: selected.name })),
                h.div.class("inline-form").children(
                  h.input
                    .class("input")
                    .attrs({
                      "aria-label": t("taxonomy.edit.name"),
                      "aria-invalid": model.editError.length > 0 ? "true" : undefined,
                    })
                    .value(model.name)
                    .on("input", ({ value }) => TagsMessage.UpdatedName({ name: value })),
                  h.input
                    .class("input tags-color-input")
                    .attr("aria-label", t("taxonomy.edit.color"))
                    .attr("placeholder", "#7c9cff")
                    .value(model.color)
                    .on("input", ({ value }) => TagsMessage.UpdatedColor({ color: value })),
                  h.button
                    .attr("type", "button")
                    .class("btn btn-primary")
                    .disabled(updating)
                    .on("click", TagsMessage.ClickedSave())
                    .children(t("taxonomy.edit.save")),
                ),
                model.editError.length > 0 &&
                  h.p.class("field-error").attr("role", "alert").children(model.editError),
                h.div.class("tags-editor-section").children(
                  h.h3(t("taxonomy.aliases")),
                  h.p.class("muted").children(t("taxonomy.aliases.hint")),
                  h.div.class("chips").children(
                    selected.aliases.map((value) =>
                      h.button
                        .key(value)
                        .attr("type", "button")
                        .class("chip")
                        .disabled(updating)
                        .attr("aria-label", t("taxonomy.aliases.remove", { alias: value }))
                        .on("click", TagsMessage.ClickedRemoveAlias({ value }))
                        .children(`${value} ×`),
                    ),
                    selected.aliases.length === 0 &&
                      h.span.class("muted").children(t("taxonomy.aliases.none")),
                  ),
                  h.div.class("inline-form").children(
                    h.input
                      .class("input")
                      .attr("placeholder", t("taxonomy.aliases.placeholder"))
                      .attr("aria-label", t("taxonomy.aliases.placeholder"))
                      .value(model.alias)
                      .on("input", ({ value }) => TagsMessage.UpdatedAlias({ alias: value })),
                    h.button
                      .attr("type", "button")
                      .class("btn btn-secondary btn-sm")
                      .disabled(updating)
                      .on("click", TagsMessage.ClickedAddAlias())
                      .children(t("taxonomy.aliases.add")),
                  ),
                ),
                h.div.class("tags-editor-section").children(
                  h.h3(t("taxonomy.parents")),
                  h.p.class("muted").children(t("taxonomy.parents.hint")),
                  h.div.class("chips").children(
                    selected.parents.map((parent) => {
                      const parentName =
                        tags.find((candidate) => candidate.id === parent)?.name ?? parent;
                      return h.button
                        .key(parent)
                        .attr("type", "button")
                        .class("chip")
                        .disabled(updating)
                        .attr("aria-label", t("taxonomy.parents.remove", { parent: parentName }))
                        .on("click", TagsMessage.ClickedRemoveParent({ tagId: parent }))
                        .children(`${parentName} ×`);
                    }),
                    selected.parents.length === 0 &&
                      h.span.class("muted").children(t("taxonomy.parents.none")),
                  ),
                  h.div.class("inline-form").children(
                    h.select
                      .class("select")
                      .attr("aria-label", t("taxonomy.parents.pick"))
                      .value(model.parentId)
                      .on("change", ({ value }) => TagsMessage.UpdatedParentId({ parentId: value }))
                      .children(
                        h.option.attr("value", "").children(t("taxonomy.parents.pick")),
                        tags
                          .filter(
                            (candidate) =>
                              candidate.id !== selected.id &&
                              !selected.parents.includes(candidate.id),
                          )
                          .map((candidate) =>
                            h.option
                              .key(candidate.id)
                              .attr("value", candidate.id)
                              .children(`${facetLabel(candidate.facet)} · ${candidate.name}`),
                          ),
                      ),
                    h.button
                      .attr("type", "button")
                      .class("btn btn-secondary btn-sm")
                      .disabled(updating)
                      .on("click", TagsMessage.ClickedAddParent())
                      .children(t("taxonomy.parents.add")),
                  ),
                ),
                h.div
                  .class("tags-editor-footer")
                  .children(
                    h.button
                      .attr("type", "button")
                      .class("btn btn-danger btn-sm")
                      .disabled(updating)
                      .on("click", TagsMessage.ClickedRemoveTag())
                      .children(t("taxonomy.delete")),
                  ),
              ),
          createForm(false),
        ),
      );
    };

    return h.section(
      PageHead(h, {
        title: t("taxonomy.title"),
        meta:
          tags.length > 0 ? countLabel({ count: tags.length, noun: "tags" }) : t("taxonomy.intro"),
      }),
      model.message.length > 0 && h.p.class("error").attr("role", "alert").children(model.message),
      body(),
      selected !== null &&
        ConfirmDialog(h, {
          open: model.confirmDelete,
          title: t("taxonomy.delete.title", { name: selected.name }),
          description: t("taxonomy.delete.description"),
          confirmLabel: t("taxonomy.delete.confirm"),
          tone: "danger",
          onConfirm: TagsMessage.ConfirmedRemoveTag(),
          onCancel: TagsMessage.CancelledRemoveTag(),
        }),
    );
  },
});

export const TagsPage = TagsPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      ListTags.layer,
      ListFacets.layer,
      UpdateTag.layer,
      CreateTag.layer,
      RetryTags.layer,
    ),
  ),
);
