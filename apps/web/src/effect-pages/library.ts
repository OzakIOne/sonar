import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { component, For, Show } from "sigil/render";
import { Router } from "sigil/router";
import { type Accessor, computed, onCleanup, untrack, watch } from "sigil/signal";
import { discoverRoute, libraryRoute, loginRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { facetLabel, formatTotalDuration, plural } from "../lib/format.ts";
import { RecentSearchAction, updateRecentSearches } from "../lib/recent-searches.ts";
import { session } from "../lib/session.ts";
import { hasOpenDialog } from "../lib/shortcuts.ts";
import { matchesSearchText } from "../lib/text-filter.ts";
import { SkeletonRows, ui } from "./page-kit.ts";
import { ApiFailure, decodeInto, FacetTagsQuery, fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";
import { CollectionActions, TrackList } from "./track-list.ts";

const t = createTranslator("fr");

const TrackPageSchema = Schema.Struct({
  items: Schema.Array(Track),
  total: Schema.Number,
});

const tracksPageSize = 50;

const styles = {
  filters: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  searchInput: css.class({
    flex: "1",
    minWidth: "200px",
  }),
  srOnly: css.class({
    position: "absolute",
    width: "1px",
    height: "1px",
    padding: "0",
    margin: "-1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    borderWidth: "0",
  }),
  comboboxWrap: css.class({
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
  }),
  dropdown: css.class({
    position: "absolute",
    top: "100%",
    left: "0",
    marginTop: "1",
    minWidth: "240px",
    maxHeight: "260px",
    overflowY: "auto",
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    borderRadius: "sm",
    boxShadow: "pop",
    padding: "1",
    zIndex: 30,
  }),
  option: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    width: "full",
    paddingInline: "2",
    paddingBlock: "1.5",
    borderRadius: "xs",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
  }),
  recentSection: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  recentList: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexWrap: "wrap",
    gap: "2",
  }),
};

const sorts = [
  { value: "-addedAt", label: "library.sort.recent" },
  { value: "title", label: "library.sort.title" },
  { value: "artist", label: "library.sort.artist" },
  { value: "-playCount", label: "library.sort.played" },
] as const;

const SortOption = Schema.Literals(["-addedAt", "title", "artist", "-playCount"]);
type SortOption = typeof SortOption.Type;

const defaultSort: SortOption = "-addedAt";

const sortValue = (value: string): SortOption =>
  Option.getOrElse(Schema.decodeUnknownOption(SortOption)(value), () => defaultSort);

const trimmed = (value: string | undefined): string | undefined =>
  value === undefined || value.trim().length === 0 ? undefined : value.trim();

const TrackFiltersSchema = Schema.Struct({
  q: Schema.optional(Schema.String),
  sort: SortOption,
  tagId: Schema.optional(Schema.String),
});
type TrackFilters = typeof TrackFiltersSchema.Type;

const fetchTrackPage = (filters: TrackFilters, offset: number) =>
  fetchFailure(() =>
    api.library.tracks({
      q: filters.q,
      sort: filters.sort,
      tagId: filters.tagId,
      limit: tracksPageSize,
      offset,
    }),
  ).pipe(Effect.flatMap(decodeInto(TrackPageSchema)));

const appendUniqueTracks = (
  existing: ReadonlyArray<typeof Track.Type>,
  incoming: ReadonlyArray<typeof Track.Type>,
): ReadonlyArray<typeof Track.Type> => {
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
};

const TracksState = State({
  Loading: { filters: TrackFiltersSchema },
  Failed: { filters: TrackFiltersSchema, error: ApiFailure },
  Ready: {
    filters: TrackFiltersSchema,
    items: Schema.Array(Track),
    total: Schema.Number,
  },
  LoadingMore: {
    filters: TrackFiltersSchema,
    items: Schema.Array(Track),
    total: Schema.Number,
  },
});

const TracksEvent = Event({
  Reload: { filters: TrackFiltersSchema },
  Retry: {},
  LoadMore: {},
  $Loaded: { items: Schema.Array(Track), total: Schema.Number },
  $Failed: { error: ApiFailure },
  $LoadedMore: { items: Schema.Array(Track), total: Schema.Number },
  $FailedMore: {},
});

const makeTracksMachine = (initialFilters: TrackFilters) =>
  Machine.make({
    name: "library-tracks",
    state: TracksState,
    event: TracksEvent,
    initial: TracksState.Loading({ filters: initialFilters }),
  })
    .reenter(TracksState.Loading, TracksEvent.Reload, ({ event }) =>
      TracksState.Loading({ filters: event.filters }),
    )
    .onAny(TracksEvent.Reload, ({ event }) => TracksState.Loading({ filters: event.filters }))
    .on(TracksState.Loading, TracksEvent.$Loaded, ({ state, event }) =>
      TracksState.Ready({ filters: state.filters, items: event.items, total: event.total }),
    )
    .on(TracksState.Loading, TracksEvent.$Failed, ({ state, event }) =>
      TracksState.Failed({ filters: state.filters, error: event.error }),
    )
    .on(TracksState.Failed, TracksEvent.Retry, ({ state }) =>
      TracksState.Loading({ filters: state.filters }),
    )
    .on(TracksState.Ready, TracksEvent.LoadMore, ({ state }) =>
      state.items.length < state.total
        ? TracksState.LoadingMore({
            filters: state.filters,
            items: state.items,
            total: state.total,
          })
        : state,
    )
    .on(TracksState.LoadingMore, TracksEvent.$LoadedMore, ({ state, event }) =>
      TracksState.Ready({
        filters: state.filters,
        items: appendUniqueTracks(state.items, event.items),
        total: event.total,
      }),
    )
    .on(TracksState.LoadingMore, TracksEvent.$FailedMore, ({ state }) =>
      TracksState.Ready({
        filters: state.filters,
        items: state.items,
        total: state.total,
      }),
    )
    .task(TracksState.Loading, ({ state }) =>
      fetchTrackPage(state.filters, 0).pipe(
        Effect.match({
          onSuccess: ({ items, total }) => TracksEvent.$Loaded({ items, total }),
          onFailure: (error) => TracksEvent.$Failed({ error }),
        }),
      ),
    )
    .task(TracksState.LoadingMore, ({ state }) =>
      fetchTrackPage(state.filters, state.items.length).pipe(
        Effect.match({
          onSuccess: ({ items, total }) => TracksEvent.$LoadedMore({ items, total }),
          onFailure: () => TracksEvent.$FailedMore,
        }),
      ),
    );

const metaOf = (options: { readonly total: number; readonly seconds: number | undefined }) => {
  const count = plural({
    count: options.total,
    one: "library.count.one",
    other: "library.count.other",
  });
  return options.seconds === undefined
    ? count
    : `${count} · ${formatTotalDuration(options.seconds)}`;
};

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

export interface LibraryPageProps {
  readonly scope?: { readonly userId: string; readonly version: number } | undefined;
  readonly sessionPending?: boolean | undefined;
  readonly session?:
    | Accessor<{
        readonly user: { readonly id: string } | null;
        readonly version: number;
      }>
    | undefined;
  readonly q?: string | undefined;
  readonly sort?: string | undefined;
  readonly tagId?: string | undefined;
}

export const LibraryPage = component((props: LibraryPageProps) =>
  Effect.gen(function* () {
    const routerOpt = yield* Effect.serviceOption(Router);
    const run = yield* FiberSet.makeRuntime();
    const tagsResult = yield* FacetTagsQuery.use(() => ({}));

    const initialFilters: TrackFilters = {
      ...(trimmed(props.q) !== undefined ? { q: trimmed(props.q) } : {}),
      sort: sortValue(props.sort ?? defaultSort),
      ...(trimmed(props.tagId) !== undefined ? { tagId: trimmed(props.tagId) } : {}),
    };

    const tracksMachine = yield* useMachine(makeTracksMachine(initialFilters));

    const sessionAccessor = props.session;
    const currentScope = (): { readonly userId: string; readonly version: number } | undefined => {
      if (sessionAccessor === undefined) return props.scope;
      const current = sessionAccessor();
      return current.user === null
        ? undefined
        : { userId: current.user.id, version: current.version };
    };
    const sessionPending = (): boolean => {
      if (sessionAccessor === undefined) return props.sessionPending === true;
      return sessionAccessor().version === 0;
    };
    const initialScope = untrack(currentScope);
    const initialRecent =
      initialScope !== undefined && session.isCurrent(initialScope)
        ? (updateRecentSearches({
            storage: () => globalThis.localStorage,
            userId: initialScope.userId,
            action: { _tag: "Read" },
          }) ?? [])
        : [];

    const uiMachine = valueMachine({
      name: "library-ui",
      schema: Schema.Struct({
        query: Schema.String,
        sort: SortOption,
        tagId: Schema.String,
        composing: Schema.Boolean,
        composingEnter: Schema.Boolean,
        recentSearches: Schema.Array(Schema.String),
        clearRecentFailed: Schema.Boolean,
        tagFilterQuery: Schema.String,
        tagFilterOpen: Schema.Boolean,
      }),
      initial: {
        query: trimmed(props.q) ?? "",
        sort: initialFilters.sort,
        tagId: initialFilters.tagId ?? "",
        composing: false,
        composingEnter: false,
        recentSearches: initialRecent,
        clearRecentFailed: false,
        tagFilterQuery: "",
        tagFilterOpen: false,
      },
      events: {
        UpdatedQuery: { query: Schema.String, composing: Schema.Boolean },
        CompletedComposition: { query: Schema.String },
        PressedEnter: { composing: Schema.Boolean },
        ReleasedEnter: {},
        BlurredSearch: {},
        SelectedSort: { sort: SortOption },
        UpdatedTagFilterQuery: { query: Schema.String },
        SetTagFilterOpen: { open: Schema.Boolean },
        SelectedTagFilter: { tagId: Schema.String },
        ClearFilters: {},
        SetRecentSearches: { terms: Schema.Array(Schema.String) },
        SetClearRecentFailed: { failed: Schema.Boolean },
      },
      on: {
        UpdatedQuery: (state, { query, composing }) => ({ ...state, query, composing }),
        CompletedComposition: (state, { query }) => ({ ...state, query, composing: false }),
        PressedEnter: (state, { composing }) => ({ ...state, composingEnter: composing }),
        ReleasedEnter: (state) => ({ ...state, composingEnter: false }),
        BlurredSearch: (state) => ({ ...state, composing: false, composingEnter: false }),
        SelectedSort: (state, { sort }) => ({ ...state, sort }),
        UpdatedTagFilterQuery: (state, { query }) => ({
          ...state,
          tagFilterQuery: query,
          tagFilterOpen: true,
        }),
        SetTagFilterOpen: (state, { open }) => ({ ...state, tagFilterOpen: open }),
        SelectedTagFilter: (state, { tagId }) => ({
          ...state,
          tagId,
          tagFilterQuery: "",
          tagFilterOpen: false,
        }),
        ClearFilters: (state) => ({
          ...state,
          query: "",
          tagId: "",
          tagFilterQuery: "",
          tagFilterOpen: false,
        }),
        SetRecentSearches: (state, { terms }) => ({
          ...state,
          recentSearches: terms,
          clearRecentFailed: false,
        }),
        SetClearRecentFailed: (state, { failed }) => ({ ...state, clearRecentFailed: failed }),
      },
    });

    const uiState = yield* useMachine(uiMachine);
    const query = uiState.select((s) => s.query);
    const sort = uiState.select((s) => s.sort);
    const tagId = uiState.select((s) => s.tagId);
    const recentSearches = uiState.select((s) => s.recentSearches);
    const clearRecentFailed = uiState.select((s) => s.clearRecentFailed);
    const tagFilterQuery = uiState.select((s) => s.tagFilterQuery);
    const tagFilterOpen = uiState.select((s) => s.tagFilterOpen);

    let recentScopeVersion =
      initialScope !== undefined && session.isCurrent(initialScope) ? initialScope.version : -1;
    watch(() => {
      const scope = currentScope();
      if (
        scope === undefined ||
        !session.isCurrent(scope) ||
        scope.version === recentScopeVersion
      ) {
        return;
      }
      recentScopeVersion = scope.version;
      const terms =
        updateRecentSearches({
          storage: () => globalThis.localStorage,
          userId: scope.userId,
          action: { _tag: "Read" },
        }) ?? [];
      uiState.send.SetRecentSearches({ terms });
    });

    let searchInputEl: HTMLInputElement | undefined;

    const currentFilters = (overrides?: {
      readonly q?: string | undefined;
      readonly sort?: SortOption;
      readonly tagId?: string | undefined;
    }): TrackFilters => {
      const qVal = trimmed(overrides !== undefined && "q" in overrides ? overrides.q : query());
      const sortVal = overrides?.sort ?? sort();
      const tagVal = trimmed(
        overrides !== undefined && "tagId" in overrides ? overrides.tagId : tagId(),
      );
      return {
        ...(qVal !== undefined ? { q: qVal } : {}),
        sort: sortVal,
        ...(tagVal !== undefined ? { tagId: tagVal } : {}),
      };
    };

    const syncAndReload = (filters: TrackFilters, replace: boolean) => {
      tracksMachine.send.Reload({ filters });
      if (Option.isSome(routerOpt)) {
        void run(
          routerOpt.value.navigate(libraryRoute, {
            search: {
              ...(filters.q !== undefined ? { q: filters.q } : {}),
              ...(filters.sort !== defaultSort ? { sort: filters.sort } : {}),
              ...(filters.tagId !== undefined ? { tagId: filters.tagId } : {}),
            },
            replace,
          }),
        );
      }
    };

    const runRecentAction = (action: typeof RecentSearchAction.Type) => {
      const scope = currentScope();
      if (scope === undefined || !session.isCurrent(scope)) return;
      const terms = updateRecentSearches({
        storage: () => globalThis.localStorage,
        userId: scope.userId,
        action,
      });
      if (terms === undefined) {
        uiState.send.SetClearRecentFailed({ failed: true });
      } else {
        uiState.send.SetRecentSearches({ terms });
        if (action._tag === "Clear" && searchInputEl !== undefined) {
          searchInputEl.focus();
        }
      }
    };

    const phase = computed<"loading" | "signed-out" | "error" | "ready">(() => {
      const s = tracksMachine.state();
      if (s._tag === "Loading") return "loading";
      if (s._tag === "Failed") return s.error.status === 401 ? "signed-out" : "error";
      return "ready";
    });

    const tracks = computed<ReadonlyArray<typeof Track.Type>>(() => {
      const s = tracksMachine.state();
      return s._tag === "Ready" || s._tag === "LoadingMore" ? s.items : [];
    });

    const total = computed(() => {
      const s = tracksMachine.state();
      return s._tag === "Ready" || s._tag === "LoadingMore" ? s.total : 0;
    });

    const loadingMore = () => tracksMachine.matches("LoadingMore");

    const tags = computed(() => {
      const res = tagsResult();
      return AsyncResult.isSuccess(res) ? res.value.items : [];
    });

    const filteredTags = computed(() => {
      const needle = tagFilterQuery();
      return tags()
        .filter((tag) => matchesSearchText(`${tag.name} ${facetLabel(tag.facet)}`, needle))
        .slice(0, 40);
    });

    const selectedTagName = computed(() => {
      const id = tagId();
      if (id.length === 0) return "";
      return tags().find((tag) => tag.id === id)?.name ?? "";
    });

    const filtered = computed(
      () => trimmed(query()) !== undefined || trimmed(tagId()) !== undefined,
    );

    const metaText = computed(() => {
      const list = tracks();
      const totalCount = total();
      const seconds =
        list.length === totalCount
          ? list.reduce((sum, track) => sum + track.durationMs, 0) / 1000
          : undefined;
      return metaOf({ total: totalCount, seconds });
    });

    if (globalThis.document !== undefined) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (
          event.defaultPrevented ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.repeat ||
          isEditableTarget(event.target) ||
          hasOpenDialog()
        ) {
          return;
        }
        if (event.key === "/" && searchInputEl !== undefined) {
          event.preventDefault();
          searchInputEl.focus();
          const len = searchInputEl.value.length;
          searchInputEl.setSelectionRange(len, len);
        }
      };
      globalThis.document.addEventListener("keydown", onKeyDown);
      onCleanup(() => globalThis.document.removeEventListener("keydown", onKeyDown));
    }

    return h.section(
      { class: `library ${ui.page}` },
      h.header(
        { class: `page-head ${ui.pageHead}` },
        h.div(
          h.h1({ class: ui.pageTitle }, t("library.title")),
          Show({
            when: () => phase() === "ready",
            children: () => h.p({ class: `page-meta ${ui.pageMeta}` }, metaText),
          }),
        ),
        Show({
          when: () => phase() === "ready",
          children: () => CollectionActions({ tracks: [...tracks()] }),
        }),
      ),
      Show({
        when: () => phase() === "signed-out",
        children: () =>
          h.div(
            { class: `empty-state ${ui.emptyState}` },
            h.p(t("library.signedOut")),
            h.a(
              { href: loginRoute.href(), class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}` },
              t("auth.signIn"),
            ),
          ),
      }),
      Show({
        when: () => phase() === "error",
        children: () =>
          h.div(
            { class: `empty-state ${ui.emptyState}`, role: "alert" },
            h.strong(t("library.error")),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                onClick: () => tracksMachine.send.Retry(),
              },
              t("library.retry"),
            ),
          ),
      }),
      Show({
        when: () => phase() === "ready" || phase() === "loading",
        children: () => [
          h.form(
            {
              class: `library-filters ${styles.filters}`,
              role: "search",
              "aria-label": t("library.title"),
              method: "get",
              action: libraryRoute.href(),
              onSubmit: (event) => {
                event.preventDefault();
                const current = uiState.value();
                if (sessionPending() || current.composing || current.composingEnter) {
                  return;
                }
                const nextQuery = searchInputEl?.value ?? current.query;
                const nextFilters = currentFilters({ q: nextQuery });
                syncAndReload(nextFilters, true);
                if (trimmed(nextQuery) !== undefined) {
                  runRecentAction({ _tag: "Record", term: nextQuery });
                }
              },
            },
            h.label(
              { class: `visually-hidden ${styles.srOnly}`, for: "library-search-input" },
              t("nav.search"),
            ),
            h.input({
              type: "search",
              name: "q",
              id: "library-search-input",
              class: `input library-search ${ui.input} ${styles.searchInput}`,
              placeholder: t("search.placeholder"),
              value: query,
              ref: (el) => {
                searchInputEl = el;
              },
              onInput: (event) => {
                const nextQuery = event.currentTarget.value;
                const composing = event instanceof InputEvent ? event.isComposing : false;
                uiState.send.UpdatedQuery({ query: nextQuery, composing });
                syncAndReload(currentFilters({ q: nextQuery }), true);
              },
              onCompositionEnd: (event) => {
                const nextQuery = event.currentTarget.value;
                uiState.send.CompletedComposition({ query: nextQuery });
                syncAndReload(currentFilters({ q: nextQuery }), true);
              },
              onKeyDown: (event) => {
                const composing = event.isComposing || event.keyCode === 229;
                if (event.key === "Enter") uiState.send.PressedEnter({ composing });
              },
              onKeyUp: (event) => {
                if (event.key === "Enter") uiState.send.ReleasedEnter();
              },
              onBlur: () => uiState.send.BlurredSearch(),
            }),
            h.button(
              {
                type: "submit",
                disabled: sessionPending,
                class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
              },
              t("library.searchSubmit"),
            ),
            h.select(
              {
                name: "sort",
                class: `select ${ui.select}`,
                "aria-label": t("library.sort"),
                value: sort,
                onChange: (event) => {
                  const nextSort = sortValue(event.currentTarget.value);
                  uiState.send.SelectedSort({ sort: nextSort });
                  syncAndReload(currentFilters({ sort: nextSort }), false);
                },
              },
              ...sorts.map((option) => h.option({ value: option.value }, t(option.label))),
            ),
            h.div(
              { class: `library-tag-combobox ${styles.comboboxWrap}` },
              h.input({
                type: "text",
                role: "combobox",
                class: `input library-tag-input ${ui.input}`,
                "aria-label": t("library.filterTag"),
                "aria-expanded": () => (tagFilterOpen() ? "true" : "false"),
                "aria-controls": "library-tag-listbox",
                placeholder: () =>
                  selectedTagName().length > 0
                    ? selectedTagName()
                    : t("library.filterTagPlaceholder"),
                value: tagFilterQuery,
                onFocus: () => uiState.send.SetTagFilterOpen({ open: true }),
                onInput: (event) =>
                  uiState.send.UpdatedTagFilterQuery({ query: event.currentTarget.value }),
                onBlur: () => uiState.send.SetTagFilterOpen({ open: false }),
              }),
              Show({
                when: () => tagId().length > 0,
                children: () =>
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                      "aria-label": t("library.filterTagClear"),
                      onClick: () => {
                        uiState.send.SelectedTagFilter({ tagId: "" });
                        syncAndReload(currentFilters({ tagId: undefined }), false);
                      },
                    },
                    "×",
                  ),
              }),
              Show({
                when: tagFilterOpen,
                children: () =>
                  h.div(
                    {
                      id: "library-tag-listbox",
                      role: "listbox",
                      class: `library-tag-dropdown ${styles.dropdown}`,
                    },
                    Show({
                      when: () => filteredTags().length === 0,
                      children: () =>
                        h.div(
                          { class: `muted small tag-editor-empty ${ui.muted}` },
                          t("library.filterTagEmpty"),
                        ),
                      fallback: For({
                        each: filteredTags,
                        key: (tag) => tag.id,
                        children: (tag) =>
                          h.button(
                            {
                              type: "button",
                              role: "option",
                              class: `tag-editor-option ${styles.option}`,
                              onMouseDown: (event) => {
                                event.preventDefault();
                                uiState.send.SelectedTagFilter({ tagId: tag.id });
                                syncAndReload(currentFilters({ tagId: tag.id }), false);
                              },
                            },
                            h.span({ class: "tag-editor-option-name" }, tag.name),
                            h.small({ class: `muted ${ui.muted}` }, facetLabel(tag.facet)),
                          ),
                      }),
                    }),
                  ),
              }),
            ),
          ),
          () =>
            sessionPending()
              ? h.p(
                  { role: "status", class: `muted ${ui.muted}` },
                  t("library.recentSearchesPending"),
                )
              : null,
          Show({
            when: () => currentScope() !== undefined && recentSearches().length > 0,
            children: () =>
              h.section(
                {
                  class: `library-recent-searches ${styles.recentSection}`,
                  "aria-labelledby": "library-recent-searches-title",
                },
                h.h2(
                  { id: "library-recent-searches-title", class: ui.sectionTitle },
                  t("library.recentSearches"),
                ),
                h.ul(
                  { class: styles.recentList },
                  For({
                    each: recentSearches,
                    key: (term) => term,
                    children: (term) =>
                      h.li(
                        h.button(
                          {
                            type: "button",
                            class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                            onClick: () => {
                              uiState.send.UpdatedQuery({ query: term, composing: false });
                              syncAndReload(currentFilters({ q: term }), false);
                              runRecentAction({ _tag: "Record", term });
                            },
                          },
                          term,
                        ),
                      ),
                  }),
                ),
                h.button(
                  {
                    type: "button",
                    class: `btn btn-ghost ${ui.btn} ${ui.btnGhost}`,
                    onClick: () => runRecentAction({ _tag: "Clear" }),
                  },
                  t("library.clearRecentSearches"),
                ),
                Show({
                  when: clearRecentFailed,
                  children: () =>
                    h.p({ role: "alert", class: ui.error }, t("library.clearRecentSearchesFailed")),
                }),
              ),
          }),
        ],
      }),
      Show({
        when: () => phase() === "loading",
        children: () => SkeletonRows(6),
      }),
      Show({
        when: () => phase() === "ready" && tracks().length === 0,
        children: () =>
          Show({
            when: filtered,
            children: () =>
              h.div(
                { class: `empty-state ${ui.emptyState}` },
                h.strong(t("library.noMatchTitle")),
                Show({
                  when: () => trimmed(query()) !== undefined,
                  children: () => h.p(() => t("search.empty", { query: trimmed(query()) ?? "" })),
                }),
                h.button(
                  {
                    type: "button",
                    class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                    onClick: () => {
                      uiState.send.ClearFilters();
                      syncAndReload(currentFilters({ q: undefined, tagId: undefined }), false);
                    },
                  },
                  t("library.clearFilters"),
                ),
              ),
            fallback: h.div(
              { class: `empty-state ${ui.emptyState}` },
              h.strong(t("library.emptyTitle")),
              h.p(t("library.emptyBody")),
              h.a(
                {
                  href: discoverRoute.href(),
                  class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                },
                t("library.emptyCta"),
              ),
            ),
          }),
      }),
      Show({
        when: () => phase() === "ready" && tracks().length > 0,
        children: () =>
          TrackList({
            tracks: [...tracks()],
            label: t("library.title"),
            showAlbum: true,
          }),
      }),
      Show({
        when: () => phase() === "ready" && tracks().length < total(),
        children: () =>
          h.div(
            { class: `library-more ${ui.libraryMore}` },
            h.button(
              {
                type: "button",
                class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                disabled: loadingMore,
                onClick: () => tracksMachine.send.LoadMore(),
              },
              () =>
                loadingMore()
                  ? t("library.loading")
                  : t("library.loadMore", { loaded: tracks().length, total: total() }),
            ),
          ),
      }),
    );
  }),
);
