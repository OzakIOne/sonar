import { Dialog } from "@sigil/kit";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Machine, useMachine, valueMachine } from "sigil/machine";
import { component, For, Show } from "sigil/render";
import { Router } from "sigil/router";
import { computed, watch } from "sigil/signal";
import { tagsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, facetLabel } from "../lib/format.ts";
import { autoAliasesForTag, slugifyTag } from "../lib/tag-helpers.ts";
import { matchesSearchText } from "../lib/text-filter.ts";
import { showToast, Toasts } from "../lib/toast.ts";
import { EmptyState, LoadError, LoadMoreButton, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { fetchFailure, sonarKeys } from "./queries.ts";
import { FacetName, Tag as TagSchema } from "./schemas.ts";
import { t } from "../lib/locale.ts";
import { TagGraphView } from "./tag-graph.ts";
import {
  CreateEvent,
  CreateState,
  defaultFacets,
  facetOf,
  ListFacetsQuery,
  runTagRequest,
  type Tag,
  TagAction,
  tagRowMeta,
  tagsDataMachine,
  UpdateEvent,
  UpdateState,
} from "./tags-machines.ts";

export { runTagRequest };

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
    _selected: { backgroundColor: "accentSoft" },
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
    maxWidth: "120px",
  }),
  dialogActions: css.class({
    display: "flex",
    justifyContent: "flex-end",
    gap: "2",
    marginTop: "4",
  }),
  viewSwitch: css.class({
    display: "inline-flex",
    padding: "1",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface1",
    gap: "1",
  }),
  viewTab: css.class({
    paddingInline: "3",
    paddingBlock: "1",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fgMuted",
    fontSize: "sm",
    fontWeight: "medium",
    cursor: "pointer",
    _hover: { color: "fg" },
  }),
  viewTabActive: css.class({
    backgroundColor: "accentSoft",
    color: "fg",
  }),
};

export const TagsPage = component(
  (props: {
    readonly q?: string | undefined;
    readonly view?: string | undefined;
    readonly tag?: string | undefined;
  }) =>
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
                if (graphFocusTagId() === state.tagId) viewState.send.ClearFocusTag();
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

      const initialViewMode: "list" | "graph" = props.view === "graph" ? "graph" : "list";
      const viewMachine = valueMachine({
        name: "tags-view",
        schema: Schema.Struct({
          mode: Schema.Literals(["list", "graph"]),
          focusTagId: Schema.NullOr(Schema.String),
        }),
        initial: {
          mode: initialViewMode,
          focusTagId: props.tag ?? null,
        },
        events: {
          SetMode: { mode: Schema.Literals(["list", "graph"]) },
          SetFocusTag: { tagId: Schema.NullOr(Schema.String) },
          ClearFocusTag: {},
        },
        on: {
          SetMode: (state, { mode }) => ({ ...state, mode }),
          SetFocusTag: (state, { tagId }) => ({ ...state, mode: "graph", focusTagId: tagId }),
          ClearFocusTag: (state) => ({ ...state, focusTagId: null }),
        },
      });
      const viewState = yield* useMachine(viewMachine);
      const viewMode = computed(() => viewState.value().mode);
      const graphFocusTagId = computed(() => viewState.value().focusTagId);

      const syncRoute = (input: {
        readonly nextFilter: string;
        readonly nextView: "list" | "graph";
        readonly nextTag: string | null;
      }) => {
        if (Option.isNone(routerOpt)) return;
        const q = input.nextFilter.trim().length > 0 ? input.nextFilter : undefined;
        const view = input.nextView === "graph" ? "graph" : undefined;
        const tag =
          input.nextView === "graph" && input.nextTag !== null ? input.nextTag : undefined;
        void run(
          routerOpt.value.navigate(tagsRoute, {
            search: {
              ...(q !== undefined ? { q } : {}),
              ...(view !== undefined ? { view } : {}),
              ...(tag !== undefined ? { tag } : {}),
            },
            replace: true,
          }),
        );
      };

      const patchSearch = (nextFilter: string) =>
        syncRoute({ nextFilter, nextView: viewMode(), nextTag: graphFocusTagId() });

      const setView = (nextView: "list" | "graph") => {
        viewState.send.SetMode({ mode: nextView });
        syncRoute({ nextFilter: filter(), nextView, nextTag: graphFocusTagId() });
      };

      const focusGraphTag = (tagId: string | null) => {
        viewState.send.SetFocusTag({ tagId });
        syncRoute({ nextFilter: filter(), nextView: "graph", nextTag: tagId });
      };

      const editTagFromGraph = (tagId: string) => {
        const target = tags().find((candidate) => candidate.id === tagId);
        if (target !== undefined) {
          editor.send.SelectTag({ tag: target });
          setView("list");
          return;
        }
        setView("list");
        void run(
          fetchFailure(() => api.tags.tag(tagId)).pipe(
            Effect.tap((loaded) => Effect.sync(() => editor.send.SelectTag({ tag: loaded }))),
            Effect.ignore,
          ),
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
          actions: h.div(
            {
              class: `tags-view-switch ${styles.viewSwitch}`,
              role: "group",
              "aria-label": t("taxonomy.title"),
            },
            h.button(
              {
                type: "button",
                class: [styles.viewTab, () => viewMode() === "list" && styles.viewTabActive],
                "aria-pressed": () => (viewMode() === "list" ? "true" : "false"),
                onClick: () => setView("list"),
              },
              t("taxonomy.view.list"),
            ),
            h.button(
              {
                type: "button",
                class: [styles.viewTab, () => viewMode() === "graph" && styles.viewTabActive],
                "aria-pressed": () => (viewMode() === "graph" ? "true" : "false"),
                onClick: () => setView("graph"),
              },
              t("taxonomy.view.graph"),
            ),
          ),
        }),
        Show({
          when: () => viewMode() === "graph",
          children: () =>
            TagGraphView({
              search: filter,
              focusTagId: graphFocusTagId,
              onSearchChange: (nextFilter) => {
                editor.send.UpdatedFilter({ filter: nextFilter });
                patchSearch(nextFilter);
              },
              onFocusTag: focusGraphTag,
              onEditTag: editTagFromGraph,
            }),
          fallback: h.div(
            { class: ui.stack },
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
                                ],
                                "data-selected": () =>
                                  selected()?.id === tag.id ? "true" : undefined,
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
                                      editor.send.SetEditError({
                                        error: t("taxonomy.new.nameRequired"),
                                      });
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
                                        "aria-label": t("taxonomy.aliases.remove", {
                                          alias: value,
                                        }),
                                        onClick: () => runUpdate("removeAlias", { alias: value }),
                                      },
                                      `${value} ×`,
                                    ),
                                }),
                                Show({
                                  when: () => activeTag().aliases.length === 0,
                                  children: () =>
                                    h.span(
                                      { class: `muted ${ui.muted}` },
                                      t("taxonomy.aliases.none"),
                                    ),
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
                                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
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
                                      tags().find((candidate) => candidate.id === parent)?.name ??
                                      parent;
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
                                    h.span(
                                      { class: `muted ${ui.muted}` },
                                      t("taxonomy.parents.none"),
                                    ),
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
                                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                                    disabled: updating,
                                    onClick: () => {
                                      const picked = parentId();
                                      const current = activeTag();
                                      if (picked.length === 0 || current.parents.includes(picked))
                                        return;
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
                                  class: `btn btn-danger btn-sm ${ui.btnDanger} ${ui.btnSm}`,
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
          ),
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
