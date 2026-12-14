import { createTranslator } from "@sonar/i18n";
import { Dialog } from "@sigil/kit";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { Router } from "sigil/router";
import { computed, watch } from "sigil/signal";
import { tagsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, facetLabel, plural } from "../lib/format.ts";
import { autoAliasesForTag, slugifyTag } from "../lib/tag-helpers.ts";
import { matchesSearchText } from "../lib/text-filter.ts";
import { showToast, Toasts } from "../lib/toast.ts";
import { EmptyState, LoadError, LoadMoreButton, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { ApiFailure, decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { Facet as FacetSchema, FacetName, Tag as TagSchema } from "./schemas.ts";

const t = createTranslator("fr");

type FacetNameValue = typeof FacetName.Type;
type Tag = typeof TagSchema.Type;

const tagsPageSize = 100;

const styles = {
  twoCol: css.class({
    display: "grid",
    gridTemplateColumns: "minmax(260px, 340px) minmax(0, 1fr)",
    gap: "4",
    alignItems: "start",
    mobile: { gridTemplateColumns: "1fr" },
  }),
  inlineForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  rowButton: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    width: "full",
    paddingInline: "2",
    paddingBlock: "2",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
  }),
  rowSelected: css.class({
    backgroundColor: "accentSoft",
  }),
  rowTitle: css.class({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1",
  }),
  editorColumn: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "4",
  }),
  editorCard: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "4",
  }),
  editorSection: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  chips: css.class({
    display: "flex",
    flexWrap: "wrap",
    gap: "2",
  }),
  colorInput: css.class({
    width: "120px",
  }),
  dialogActions: css.class({
    display: "flex",
    justifyContent: "flex-end",
    gap: "2",
    marginTop: "4",
  }),
};

const facetOf = (value: string): FacetNameValue =>
  Option.getOrElse(Schema.decodeUnknownOption(FacetName)(value), () => "genre");

const errorText = (error: ApiFailure): string => {
  if (error.code === "slug_conflict" || error.code === "alias_conflict") {
    return t("taxonomy.error.conflict");
  }
  if (error.code === "parent_cycle") return t("taxonomy.error.cycle");
  return t("taxonomy.error.generic");
};

export const runTagRequest = <Value, Success, Failure>(options: {
  readonly run: () => Promise<Value>;
  readonly onSuccess: (value: Value) => Success;
  readonly onFailure: (message: string) => Failure;
}): Effect.Effect<Success | Failure> =>
  fetchFailure(options.run).pipe(
    Effect.match({
      onSuccess: options.onSuccess,
      onFailure: (error) => options.onFailure(errorText(error)),
    }),
  );

const fetchTagsPage = (offset: number) =>
  fetchFailure(() => api.tags.list({ limit: tagsPageSize, offset, sort: "facet" })).pipe(
    Effect.flatMap((page) =>
      decodeInto(Schema.Array(TagSchema))(page.items).pipe(
        Effect.map((items) => ({ items, total: page.total })),
      ),
    ),
  );

const ListFacetsQuery = Query.make({
  name: "tags/ListFacets",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.tags.facets()).pipe(
      Effect.flatMap((list) => decodeInto(Schema.Array(FacetSchema))(list.items)),
      Effect.map((items) => ({ items })),
    ),
  keys: () => [sonarKeys("tags")],
  staleTime: 60_000,
});

const appendUniqueTags = (
  existing: ReadonlyArray<Tag>,
  incoming: ReadonlyArray<Tag>,
): ReadonlyArray<Tag> => {
  const seen = new Set(existing.map((tag) => tag.id));
  const merged = [...existing];
  for (const tag of incoming) {
    if (!seen.has(tag.id)) {
      seen.add(tag.id);
      merged.push(tag);
    }
  }
  return merged;
};

const TagsDataState = State({
  Loading: {},
  Failed: { error: ApiFailure },
  Ready: { items: Schema.Array(TagSchema), total: Schema.Number },
  LoadingMore: { items: Schema.Array(TagSchema), total: Schema.Number },
});

const TagsDataEvent = Event({
  Reload: {},
  LoadMore: {},
  $Loaded: { items: Schema.Array(TagSchema), total: Schema.Number },
  $Failed: { error: ApiFailure },
  $LoadedMore: { items: Schema.Array(TagSchema), total: Schema.Number },
  $FailedMore: {},
});

const tagsDataMachine = Machine.make({
  name: "tags-data",
  state: TagsDataState,
  event: TagsDataEvent,
  initial: TagsDataState.Loading,
})
  .reenter(TagsDataState.Loading, TagsDataEvent.Reload, () => TagsDataState.Loading)
  .onAny(TagsDataEvent.Reload, () => TagsDataState.Loading)
  .on(TagsDataState.Loading, TagsDataEvent.$Loaded, ({ event }) =>
    TagsDataState.Ready({ items: event.items, total: event.total }),
  )
  .on(TagsDataState.Loading, TagsDataEvent.$Failed, ({ event }) =>
    TagsDataState.Failed({ error: event.error }),
  )
  .on(TagsDataState.Ready, TagsDataEvent.LoadMore, ({ state }) =>
    state.items.length < state.total
      ? TagsDataState.LoadingMore({ items: state.items, total: state.total })
      : state,
  )
  .on(TagsDataState.LoadingMore, TagsDataEvent.$LoadedMore, ({ state, event }) =>
    TagsDataState.Ready({
      items: appendUniqueTags(state.items, event.items),
      total: event.total,
    }),
  )
  .on(TagsDataState.LoadingMore, TagsDataEvent.$FailedMore, ({ state }) =>
    TagsDataState.Ready({ items: state.items, total: state.total }),
  )
  .task(TagsDataState.Loading, () =>
    fetchTagsPage(0).pipe(
      Effect.match({
        onSuccess: ({ items, total }) => TagsDataEvent.$Loaded({ items, total }),
        onFailure: (error) => TagsDataEvent.$Failed({ error }),
      }),
    ),
  )
  .task(TagsDataState.LoadingMore, ({ state }) =>
    fetchTagsPage(state.items.length).pipe(
      Effect.match({
        onSuccess: ({ items, total }) => TagsDataEvent.$LoadedMore({ items, total }),
        onFailure: () => TagsDataEvent.$FailedMore,
      }),
    ),
  );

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

const TagAction = Schema.Literals([
  "updateName",
  "addAlias",
  "removeAlias",
  "addParent",
  "removeParent",
  "remove",
]);

const UpdateState = State({
  Idle: {},
  Busy: {
    action: TagAction,
    tagId: Schema.String,
    name: Schema.String,
    color: Schema.NullOr(Schema.String),
    alias: Schema.String,
    parents: Schema.Array(Schema.String),
  },
});

const UpdateEvent = Event({
  Run: {
    action: TagAction,
    tagId: Schema.String,
    name: Schema.String,
    color: Schema.NullOr(Schema.String),
    alias: Schema.String,
    parents: Schema.Array(Schema.String),
  },
  $Done: {},
});

const CreateState = State({
  Idle: {},
  Creating: { facet: FacetName, slug: Schema.String, name: Schema.String },
});

const CreateEvent = Event({
  Submit: { facet: FacetName, slug: Schema.String, name: Schema.String },
  $Done: {},
});

export const TagsPage = component((props: { readonly q?: string | undefined }) =>
  Effect.gen(function* () {
    const routerOpt = yield* Effect.serviceOption(Router);
    const reactivity = yield* Reactivity.Reactivity;
    const toasts = yield* Toasts;
    const run = yield* FiberSet.makeRuntime();

    const tagsData = yield* useMachine(tagsDataMachine);
    const facetsResult = yield* ListFacetsQuery.use(() => ({}));
    const deleteDialog = yield* Dialog.use({ modal: true });

    const editorMachine = valueMachine({
      name: "tags-editor",
      schema: Schema.Struct({
        selected: Schema.NullOr(TagSchema),
        creating: Schema.Boolean,
        message: Schema.String,
        editError: Schema.String,
        createError: Schema.String,
        name: Schema.String,
        color: Schema.String,
        alias: Schema.String,
        filter: Schema.String,
        parentFilter: Schema.String,
        parentId: Schema.String,
        newFacet: FacetName,
        newName: Schema.String,
      }),
      initial: {
        selected: null,
        creating: false,
        message: "",
        editError: "",
        createError: "",
        name: "",
        color: "",
        alias: "",
        filter: props.q ?? "",
        parentFilter: "",
        parentId: "",
        newFacet: "genre",
        newName: "",
      },
      events: {
        SelectTag: { tag: TagSchema },
        OpenCreate: {},
        UpdatedName: { name: Schema.String },
        UpdatedColor: { color: Schema.String },
        UpdatedAlias: { alias: Schema.String },
        UpdatedFilter: { filter: Schema.String },
        UpdatedParentFilter: { parentFilter: Schema.String },
        UpdatedParentId: { parentId: Schema.String },
        UpdatedNewFacet: { facet: FacetName },
        UpdatedNewName: { name: Schema.String },
        SetEditError: { error: Schema.String },
        SetCreateError: { error: Schema.String },
        SetMessage: { message: Schema.String },
        ClearedDeleted: {},
        CreatedTag: { tag: TagSchema },
      },
      on: {
        SelectTag: (state, { tag }) => ({
          ...state,
          selected: tag,
          creating: false,
          message: "",
          editError: "",
          createError: "",
          name: tag.name,
          color: tag.color === null ? "" : tag.color,
          alias: "",
          parentFilter: "",
          parentId: "",
        }),
        OpenCreate: (state) => ({ ...state, creating: true, createError: "" }),
        UpdatedName: (state, { name }) => ({ ...state, name, editError: "" }),
        UpdatedColor: (state, { color }) => ({ ...state, color }),
        UpdatedAlias: (state, { alias }) => ({ ...state, alias }),
        UpdatedFilter: (state, { filter }) => ({ ...state, filter }),
        UpdatedParentFilter: (state, { parentFilter }) => ({ ...state, parentFilter }),
        UpdatedParentId: (state, { parentId }) => ({ ...state, parentId }),
        UpdatedNewFacet: (state, { facet }) => ({ ...state, newFacet: facet }),
        UpdatedNewName: (state, { name }) => ({ ...state, newName: name, createError: "" }),
        SetEditError: (state, { error }) => ({ ...state, editError: error }),
        SetCreateError: (state, { error }) => ({ ...state, createError: error }),
        SetMessage: (state, { message }) => ({ ...state, message }),
        ClearedDeleted: (state) => ({
          ...state,
          selected: null,
          editError: "",
          name: "",
          color: "",
        }),
        CreatedTag: (state, { tag }) => ({
          ...state,
          selected: tag,
          creating: false,
          message: "",
          editError: "",
          createError: "",
          name: tag.name,
          color: tag.color === null ? "" : tag.color,
          alias: "",
          parentFilter: "",
          parentId: "",
          newName: "",
        }),
      },
    });

    const editor = yield* useMachine(editorMachine);

    const updateMachine = Machine.make({
      name: "tags-update",
      state: UpdateState,
      event: UpdateEvent,
      initial: UpdateState.Idle,
    })
      .on(UpdateState.Idle, UpdateEvent.Run, ({ event }) =>
        UpdateState.Busy({
          action: event.action,
          tagId: event.tagId,
          name: event.name,
          color: event.color,
          alias: event.alias,
          parents: event.parents,
        }),
      )
      .on(UpdateState.Busy, UpdateEvent.$Done, () => UpdateState.Idle)
      .task(UpdateState.Busy, ({ state }) =>
        Effect.gen(function* () {
          const action = state.action;
          if (action === "remove") {
            const deleted = editor.value().selected;
            const outcome = yield* runTagRequest({
              run: () => api.tags.remove(state.tagId),
              onSuccess: () => ({ ok: true as const }),
              onFailure: (message) => ({ ok: false as const, message }),
            });
            if (outcome.ok) {
              editor.send.ClearedDeleted();
              tagsData.send.Reload();
              yield* reactivity.invalidate([sonarKeys("tags")]);
              if (deleted !== null) {
                yield* toasts.show({
                  message: t("taxonomy.deleted"),
                  tone: "success",
                  action: {
                    label: t("queue.undo"),
                    onAction: fetchFailure(() =>
                      api.tags.create({
                        facet: deleted.facet,
                        slug: deleted.slug,
                        name: deleted.name,
                        ...(deleted.color !== null ? { color: deleted.color } : {}),
                      }),
                    ).pipe(
                      Effect.andThen(Effect.sync(() => tagsData.send.Reload())),
                      Effect.andThen(reactivity.invalidate([sonarKeys("tags")])),
                      Effect.ignore,
                    ),
                  },
                });
              } else {
                yield* showToast({ message: t("taxonomy.deleted"), tone: "success" });
              }
            } else {
              editor.send.SetMessage({ message: outcome.message });
            }
            return UpdateEvent.$Done;
          }

          const write = (): Promise<Tag> => {
            switch (action) {
              case "updateName":
                return api.tags.update(state.tagId, { name: state.name, color: state.color });
              case "addAlias":
                return api.tags.addAlias(state.tagId, state.alias);
              case "removeAlias":
                return api.tags
                  .removeAlias(state.tagId, state.alias)
                  .then(() => api.tags.tag(state.tagId));
              case "addParent":
              case "removeParent":
                return api.tags.replaceParents(state.tagId, state.parents);
              default: {
                const _exhaustive: never = action;
                return _exhaustive;
              }
            }
          };

          const outcome = yield* runTagRequest({
            run: write,
            onSuccess: (tag) => ({ ok: true as const, tag }),
            onFailure: (message) => ({ ok: false as const, message }),
          });
          if (outcome.ok) {
            editor.send.SelectTag({ tag: outcome.tag });
            tagsData.send.Reload();
            yield* reactivity.invalidate([sonarKeys("tags")]);
            yield* showToast({ message: t("taxonomy.saved"), tone: "success" });
          } else {
            editor.send.SetMessage({ message: outcome.message });
          }
          return UpdateEvent.$Done;
        }),
      );

    const createMachine = Machine.make({
      name: "tags-create",
      state: CreateState,
      event: CreateEvent,
      initial: CreateState.Idle,
    })
      .on(CreateState.Idle, CreateEvent.Submit, ({ event }) =>
        CreateState.Creating({ facet: event.facet, slug: event.slug, name: event.name }),
      )
      .on(CreateState.Creating, CreateEvent.$Done, () => CreateState.Idle)
      .task(CreateState.Creating, ({ state }) =>
        Effect.gen(function* () {
          const aliases = autoAliasesForTag(state.name, state.slug);
          const outcome = yield* runTagRequest({
            run: () =>
              api.tags.create({
                facet: state.facet,
                slug: state.slug,
                name: state.name,
                ...(aliases.length > 0 ? { aliases: [...aliases] } : {}),
              }),
            onSuccess: (tag) => ({ ok: true as const, tag }),
            onFailure: (message) => ({ ok: false as const, message }),
          });
          if (outcome.ok) {
            editor.send.CreatedTag({ tag: outcome.tag });
            tagsData.send.Reload();
            yield* reactivity.invalidate([sonarKeys("tags")]);
            yield* showToast({
              message: t("taxonomy.created", { name: outcome.tag.name }),
              tone: "success",
            });
          } else {
            editor.send.SetCreateError({ error: outcome.message });
          }
          return CreateEvent.$Done;
        }),
      );

    const updater = yield* useMachine(updateMachine);
    const creator = yield* useMachine(createMachine);

    const updating = () => updater.matches("Busy");
    const creatingBusy = () => creator.matches("Creating");

    const selected = editor.select((s) => s.selected);
    const creating = editor.select((s) => s.creating);
    const message = editor.select((s) => s.message);
    const editError = editor.select((s) => s.editError);
    const createError = editor.select((s) => s.createError);
    const name = editor.select((s) => s.name);
    const color = editor.select((s) => s.color);
    const alias = editor.select((s) => s.alias);
    const filter = editor.select((s) => s.filter);
    const parentFilter = editor.select((s) => s.parentFilter);
    const parentId = editor.select((s) => s.parentId);
    const newFacet = editor.select((s) => s.newFacet);
    const newName = editor.select((s) => s.newName);

    const tags = computed<ReadonlyArray<Tag>>(() => {
      const s = tagsData.state();
      return s._tag === "Ready" || s._tag === "LoadingMore" ? s.items : [];
    });
    const total = computed(() => {
      const s = tagsData.state();
      return s._tag === "Ready" || s._tag === "LoadingMore" ? s.total : 0;
    });
    const loadingMore = () => tagsData.matches("LoadingMore");

    const facetOptions = computed(() => {
      const res = facetsResult();
      return AsyncResult.isSuccess(res) && res.value.items.length > 0
        ? res.value.items.map((facet) => facet.name)
        : defaultFacets;
    });

    const failed = computed(
      () => tagsData.matches("Failed") || AsyncResult.isFailure(facetsResult()),
    );
    const loading = computed(() => !failed() && tagsData.matches("Loading"));

    const filteredTags = computed(() =>
      tags().filter((tag) =>
        matchesSearchText(
          `${tag.name} ${facetLabel(tag.facet)} ${tag.slug} ${tag.aliases.join(" ")}`,
          filter(),
        ),
      ),
    );

    const patchSearch = (nextFilter: string) => {
      if (Option.isNone(routerOpt)) return;
      const q = nextFilter.trim().length > 0 ? nextFilter : undefined;
      void run(
        routerOpt.value.navigate(tagsRoute, {
          search: q !== undefined ? { q } : {},
          replace: true,
        }),
      );
    };

    const submitCreate = () => {
      const trimmedName = newName().trim();
      if (trimmedName.length === 0) {
        editor.send.SetCreateError({ error: t("taxonomy.new.nameRequired") });
        return;
      }
      editor.send.SetMessage({ message: "" });
      editor.send.SetCreateError({ error: "" });
      creator.send.Submit({
        facet: newFacet(),
        slug: slugifyTag(trimmedName),
        name: trimmedName,
      });
    };

    const runUpdate = (
      action: typeof TagAction.Type,
      overrides?: Partial<{
        readonly name: string;
        readonly color: string | null;
        readonly alias: string;
        readonly parents: ReadonlyArray<string>;
      }>,
    ) => {
      const tag = selected();
      if (tag === null) return;
      editor.send.SetMessage({ message: "" });
      updater.send.Run({
        action,
        tagId: tag.id,
        name: overrides?.name ?? tag.name,
        color:
          overrides !== undefined && "color" in overrides ? (overrides.color ?? null) : tag.color,
        alias: overrides?.alias ?? "",
        parents: overrides?.parents ? [...overrides.parents] : [...tag.parents],
      });
    };

    const CreateForm = (autoFocus: boolean) => {
      let inputEl: HTMLInputElement | undefined;
      if (autoFocus) {
        watch(() => {
          if (creating() && inputEl !== undefined) {
            inputEl.focus();
          }
        });
      }
      return h.form(
        {
          class: `panel tags-create ${ui.card} ${ui.stack}`,
          novalidate: true,
          onSubmit: (event) => {
            event.preventDefault();
            submitCreate();
          },
        },
        h.h2({ class: ui.sectionTitle }, t("taxonomy.new")),
        h.div(
          { class: `inline-form ${styles.inlineForm}` },
          h.select(
            {
              class: `select ${ui.select}`,
              name: "facet",
              "aria-label": t("taxonomy.new.facet"),
              value: newFacet,
              onChange: (event) =>
                editor.send.UpdatedNewFacet({ facet: facetOf(event.currentTarget.value) }),
            },
            For({
              each: facetOptions,
              key: (facet) => facet,
              children: (facet) => h.option({ value: facet }, facetLabel(facet)),
            }),
          ),
          h.input({
            class: `input ${ui.input}`,
            placeholder: t("taxonomy.new.namePlaceholder"),
            "aria-label": t("taxonomy.new.name"),
            "aria-invalid": () => (createError().length > 0 ? "true" : undefined),
            value: newName,
            ref: (el) => {
              inputEl = el;
              if (autoFocus) {
                queueMicrotask(() => el.focus());
              }
            },
            onInput: (event) => editor.send.UpdatedNewName({ name: event.currentTarget.value }),
          }),
          h.button(
            {
              type: "submit",
              class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
              disabled: creatingBusy,
            },
            t("taxonomy.new.submit"),
          ),
        ),
        Show({
          when: () => createError().length > 0,
          children: () => h.p({ class: `field-error ${ui.error}`, role: "alert" }, createError),
        }),
      );
    };

    return h.section(
      { class: ui.page },
      PageHead({
        title: t("taxonomy.title"),
        meta: () =>
          tags().length > 0
            ? countLabel({ count: tags().length, noun: "tags" })
            : t("taxonomy.intro"),
      }),
      Show({
        when: () => message().length > 0,
        children: () => h.p({ class: `error ${ui.error}`, role: "alert" }, message),
      }),
      Show({
        when: failed,
        children: () =>
          LoadError({
            message: t("taxonomy.loadFailed"),
            onRetry: () => {
              tagsData.send.Reload();
              void run(reactivity.invalidate([sonarKeys("tags")]));
            },
          }),
        fallback: Show({
          when: loading,
          children: () => SkeletonRows(6),
          fallback: Show({
            when: () => tags().length === 0,
            children: () =>
              h.div(
                { class: `tags-empty-wrap ${ui.stack}` },
                EmptyState({
                  text: t("taxonomy.empty"),
                  action: Show({
                    when: () => !creating(),
                    children: () =>
                      h.button(
                        {
                          type: "button",
                          class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                          onClick: () => editor.send.OpenCreate(),
                        },
                        t("taxonomy.new.submit"),
                      ),
                  }),
                }),
                Show({
                  when: creating,
                  children: () => CreateForm(true),
                }),
              ),
            fallback: h.div(
              { class: `two-col tags-layout ${styles.twoCol}` },
              h.div(
                { class: `panel ${ui.card} ${ui.stack}` },
                h.input({
                  class: `input ${ui.input}`,
                  type: "search",
                  placeholder: t("taxonomy.searchPlaceholder"),
                  "aria-label": t("taxonomy.searchPlaceholder"),
                  value: filter,
                  onInput: (event) => {
                    const nextFilter = event.currentTarget.value;
                    editor.send.UpdatedFilter({ filter: nextFilter });
                    patchSearch(nextFilter);
                  },
                }),
                Show({
                  when: () => filteredTags().length === 0,
                  children: () =>
                    h.p({ class: `muted small ${ui.muted}` }, t("taxonomy.searchEmpty")),
                  fallback: For({
                    each: filteredTags,
                    key: (tag) => tag.id,
                    children: (tag) => {
                      const meta = () => tagRowMeta(tag, tags());
                      return h.button(
                        {
                          type: "button",
                          class: [
                            "row",
                            "row-button",
                            styles.rowButton,
                            () => selected()?.id === tag.id && "selected",
                            () => selected()?.id === tag.id && styles.rowSelected,
                          ],
                          onClick: () => editor.send.SelectTag({ tag }),
                        },
                        h.span(
                          {
                            class: `chip ${ui.badge}`,
                            "data-kind": tag.facet === "contexte" ? "ctx" : "gen",
                          },
                          facetLabel(tag.facet),
                        ),
                        h.div(
                          { class: `title ${styles.rowTitle}` },
                          h.span(tag.name),
                          Show({
                            when: () => meta().length > 0,
                            children: () => h.small({ class: ui.muted }, meta),
                          }),
                        ),
                      );
                    },
                  }),
                }),
                LoadMoreButton({
                  loaded: () => tags().length,
                  total,
                  loading: loadingMore,
                  onLoadMore: () => tagsData.send.LoadMore(),
                }),
              ),
              h.div(
                { class: `tags-editor ${styles.editorColumn}` },
                Show({
                  when: selected,
                  fallback: h.div(
                    { class: `panel muted ${ui.card} ${ui.muted}` },
                    t("taxonomy.pick"),
                  ),
                  children: (activeTag) =>
                    h.div(
                      { class: `panel tags-editor-card ${ui.card} ${styles.editorCard}` },
                      h.h2({ class: ui.sectionTitle }, () =>
                        t("taxonomy.edit", { name: activeTag().name }),
                      ),
                      h.div(
                        { class: `inline-form ${styles.inlineForm}` },
                        h.input({
                          class: `input ${ui.input}`,
                          "aria-label": t("taxonomy.edit.name"),
                          "aria-invalid": () => (editError().length > 0 ? "true" : undefined),
                          value: name,
                          onInput: (event) =>
                            editor.send.UpdatedName({ name: event.currentTarget.value }),
                        }),
                        h.input({
                          class: `input tags-color-input ${ui.input} ${styles.colorInput}`,
                          "aria-label": t("taxonomy.edit.color"),
                          placeholder: "#7c9cff",
                          value: color,
                          onInput: (event) =>
                            editor.send.UpdatedColor({ color: event.currentTarget.value }),
                        }),
                        h.button(
                          {
                            type: "button",
                            class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                            disabled: updating,
                            onClick: () => {
                              const trimmedName = name().trim();
                              if (trimmedName.length === 0) {
                                editor.send.SetEditError({ error: t("taxonomy.new.nameRequired") });
                                return;
                              }
                              editor.send.SetEditError({ error: "" });
                              const trimmedColor = color().trim();
                              runUpdate("updateName", {
                                name: trimmedName,
                                color: trimmedColor.length > 0 ? trimmedColor : null,
                              });
                            },
                          },
                          t("taxonomy.edit.save"),
                        ),
                      ),
                      Show({
                        when: () => editError().length > 0,
                        children: () =>
                          h.p({ class: `field-error ${ui.error}`, role: "alert" }, editError),
                      }),
                      h.div(
                        { class: `tags-editor-section ${styles.editorSection}` },
                        h.h3(t("taxonomy.aliases")),
                        h.p({ class: `muted ${ui.muted}` }, t("taxonomy.aliases.hint")),
                        h.div(
                          { class: `chips ${styles.chips}` },
                          For({
                            each: () => activeTag().aliases,
                            key: (value) => value,
                            children: (value) =>
                              h.button(
                                {
                                  type: "button",
                                  class: `chip ${ui.badge}`,
                                  disabled: updating,
                                  "aria-label": t("taxonomy.aliases.remove", { alias: value }),
                                  onClick: () => runUpdate("removeAlias", { alias: value }),
                                },
                                `${value} ×`,
                              ),
                          }),
                          Show({
                            when: () => activeTag().aliases.length === 0,
                            children: () =>
                              h.span({ class: `muted ${ui.muted}` }, t("taxonomy.aliases.none")),
                          }),
                        ),
                        h.div(
                          { class: `inline-form ${styles.inlineForm}` },
                          h.input({
                            class: `input ${ui.input}`,
                            placeholder: t("taxonomy.aliases.placeholder"),
                            "aria-label": t("taxonomy.aliases.placeholder"),
                            value: alias,
                            onInput: (event) =>
                              editor.send.UpdatedAlias({ alias: event.currentTarget.value }),
                          }),
                          h.button(
                            {
                              type: "button",
                              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                              disabled: updating,
                              onClick: () => {
                                const trimmedAlias = alias().trim();
                                if (trimmedAlias.length === 0) return;
                                runUpdate("addAlias", { alias: trimmedAlias });
                              },
                            },
                            t("taxonomy.aliases.add"),
                          ),
                        ),
                      ),
                      h.div(
                        { class: `tags-editor-section ${styles.editorSection}` },
                        h.h3(t("taxonomy.parents")),
                        h.p({ class: `muted ${ui.muted}` }, t("taxonomy.parents.hint")),
                        h.div(
                          { class: `chips ${styles.chips}` },
                          For({
                            each: () => activeTag().parents,
                            key: (parent) => parent,
                            children: (parent) => {
                              const parentName =
                                tags().find((candidate) => candidate.id === parent)?.name ?? parent;
                              return h.button(
                                {
                                  type: "button",
                                  class: `chip ${ui.badge}`,
                                  disabled: updating,
                                  "aria-label": t("taxonomy.parents.remove", {
                                    parent: parentName,
                                  }),
                                  onClick: () =>
                                    runUpdate("removeParent", {
                                      parents: activeTag().parents.filter(
                                        (existing) => existing !== parent,
                                      ),
                                    }),
                                },
                                `${parentName} ×`,
                              );
                            },
                          }),
                          Show({
                            when: () => activeTag().parents.length === 0,
                            children: () =>
                              h.span({ class: `muted ${ui.muted}` }, t("taxonomy.parents.none")),
                          }),
                        ),
                        h.div(
                          { class: `inline-form ${styles.inlineForm}` },
                          h.input({
                            class: `input ${ui.input}`,
                            type: "search",
                            placeholder: t("taxonomy.mergeFilter"),
                            "aria-label": t("taxonomy.mergeFilter"),
                            value: parentFilter,
                            onInput: (event) =>
                              editor.send.UpdatedParentFilter({
                                parentFilter: event.currentTarget.value,
                              }),
                          }),
                          h.select(
                            {
                              class: `select ${ui.select}`,
                              "aria-label": t("taxonomy.parents.pick"),
                              value: parentId,
                              onChange: (event) =>
                                editor.send.UpdatedParentId({
                                  parentId: event.currentTarget.value,
                                }),
                            },
                            h.option({ value: "" }, t("taxonomy.parents.pick")),
                            For({
                              each: () => {
                                const current = activeTag();
                                const needle = parentFilter();
                                return tags().filter(
                                  (candidate) =>
                                    candidate.id !== current.id &&
                                    !current.parents.includes(candidate.id) &&
                                    matchesSearchText(
                                      `${candidate.name} ${facetLabel(candidate.facet)} ${candidate.slug}`,
                                      needle,
                                    ),
                                );
                              },
                              key: (candidate) => candidate.id,
                              children: (candidate) =>
                                h.option(
                                  { value: candidate.id },
                                  `${facetLabel(candidate.facet)} · ${candidate.name}`,
                                ),
                            }),
                          ),
                          h.button(
                            {
                              type: "button",
                              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                              disabled: updating,
                              onClick: () => {
                                const picked = parentId();
                                const current = activeTag();
                                if (picked.length === 0 || current.parents.includes(picked)) return;
                                runUpdate("addParent", {
                                  parents: Array.from(new Set([...current.parents, picked])),
                                });
                              },
                            },
                            t("taxonomy.parents.add"),
                          ),
                        ),
                      ),
                      h.div(
                        { class: "tags-editor-footer" },
                        h.button(
                          {
                            type: "button",
                            class: `btn btn-danger btn-sm ${ui.btn} ${ui.btnDanger} ${ui.btnSm}`,
                            disabled: updating,
                            onClick: () => deleteDialog.setOpen(true),
                          },
                          t("taxonomy.delete"),
                        ),
                      ),
                    ),
                }),
                CreateForm(false),
              ),
            ),
          }),
        }),
      }),
      Show({
        when: () => deleteDialog.open() && selected() !== null,
        children: () => [
          h.div({ class: ui.dialogBackdrop, bind: deleteDialog.backdrop }),
          h.div(
            { class: ui.dialogContent, bind: deleteDialog.content },
            h.h2({ class: ui.sectionTitle, bind: deleteDialog.title }, () =>
              t("taxonomy.delete.title", { name: selected()?.name ?? "" }),
            ),
            h.p(
              { class: ui.muted, bind: deleteDialog.description },
              t("taxonomy.delete.description"),
            ),
            h.div(
              { class: styles.dialogActions },
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                  bind: deleteDialog.closeTrigger,
                },
                t("ui.confirm.cancel"),
              ),
              h.button(
                {
                  type: "button",
                  class: `btn btn-danger ${ui.btn} ${ui.btnDanger}`,
                  onClick: () => {
                    deleteDialog.setOpen(false);
                    runUpdate("remove");
                  },
                },
                t("taxonomy.delete.confirm"),
              ),
            ),
          ),
        ],
      }),
    );
  }),
);
