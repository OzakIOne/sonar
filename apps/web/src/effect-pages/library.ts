import { Command, Component, Mount, Query, Router, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Combobox } from "effect/ui/kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Predicate, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { facetLabel, formatTotalDuration, plural } from "../lib/format.ts";
import { RecentSearchAction, updateRecentSearches } from "../lib/recent-searches.ts";
import { session } from "../lib/session.ts";
import { hasOpenDialog } from "../lib/shortcuts.ts";
import { ApiFailure, FacetTags, fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";
import { trackTagsInvalidation } from "./tag-editor.ts";
import { CollectionActions, TrackList } from "./track-list.ts";

const t = createTranslator("fr");

const trackPageSchema = Schema.Struct({
  items: Schema.Array(Track),
  total: Schema.Number,
});

const tracksPageSize = 50;

const decodeTrackPage = (value: unknown) =>
  Schema.decodeUnknownEffect(trackPageSchema)(value).pipe(
    Effect.mapError(
      (issue) => new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 }),
    ),
  );

const sorts = [
  { value: "-addedAt", label: "library.sort.recent" },
  { value: "title", label: "library.sort.title" },
  { value: "artist", label: "library.sort.artist" },
  { value: "-playCount", label: "library.sort.played" },
] as const;

const SortOption = Schema.Literals(["-addedAt", "title", "artist", "-playCount"]);

const defaultSort = "-addedAt";

const sortValue = (value: string): typeof SortOption.Type =>
  Option.getOrElse(Schema.decodeUnknownOption(SortOption)(value), () => "-addedAt");

const TrackFilters = Schema.Struct({
  q: Schema.optional(Schema.String),
  sort: Schema.String,
  tagId: Schema.optional(Schema.String),
});

type TrackFilters = typeof TrackFilters.Type;

class ListTracks extends Query.InfiniteService<ListTracks>()("catalogue/ListTracks", {
  args: {
    q: Schema.optional(Schema.String),
    sort: Schema.String,
    tagId: Schema.optional(Schema.String),
  },
  page: trackPageSchema,
  items: (page) => page.items,
  key: (item) => item.id,
  error: ApiFailure,
  cursor: Schema.Number,
  next: (lastPage, allPages) => {
    const loaded = allPages.reduce((sum, page) => sum + page.items.length, 0);
    return loaded < lastPage.total && lastPage.items.length > 0
      ? Option.some(loaded)
      : Option.none();
  },
  staleTime: "30 seconds",
  tags: [trackTagsInvalidation],
}) {
  static readonly layer = this.toLayer((args, cursor) =>
    fetchFailure(() =>
      api.library.tracks({
        q: args.q,
        sort: args.sort,
        tagId: args.tagId,
        limit: tracksPageSize,
        offset: Option.getOrElse(cursor, () => 0),
      }),
    ).pipe(Effect.flatMap(decodeTrackPage)),
  );
}

export const LibraryPageMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String, composing: Schema.Boolean },
  CompletedSearchComposition: { query: Schema.String },
  PressedSearchEnter: { composing: Schema.Boolean },
  ReleasedSearchEnter: {},
  BlurredSearchInput: {},
  SubmittedSearch: { query: Schema.String },
  SelectedRecentSearch: { query: Schema.String },
  ClickedClearRecentSearches: {},
  ChangedRecentSearchScope: { version: Schema.Number },
  CompletedUpdateRecentSearches: {
    version: Schema.Number,
    terms: Schema.Array(Schema.String),
    cleared: Schema.Boolean,
  },
  FailedClearRecentSearches: { version: Schema.Number },
  SelectedSort: { sort: SortOption },
  UpdatedTagFilterQuery: { query: Schema.String },
  FocusedTagFilter: {},
  BlurredTagFilter: {},
  SelectedTagFilter: { tagId: Schema.String },
  ClickedClearFilters: {},
  SyncedPropQuery: {},
  ClickedLoadMore: {},
  ClickedRetry: {},
  PressedFocusSearch: {},
  CompletedFocusLibrarySearch: {},
});

const LibraryPageModel = Schema.Struct({
  query: Schema.String,
  lastPropQuery: Schema.String,
  focusSearch: Schema.Boolean,
  composing: Schema.Boolean,
  composingEnter: Schema.Boolean,
  recentSearches: Schema.Array(Schema.String),
  recentSearchVersion: Schema.NullOr(Schema.Number),
  clearRecentSearchesFailed: Schema.Boolean,
  tagFilterQuery: Schema.String,
  tagFilterOpen: Schema.Boolean,
});

export const FocusLibrarySearch = Mount.make(
  "FocusLibrarySearch",
  { args: { query: Schema.String } },
  (node: HTMLInputElement, { query }) =>
    Effect.sync(() => {
      node.focus();
      node.setSelectionRange(query.length, query.length);
      return LibraryPageMessage.CompletedFocusLibrarySearch();
    }),
);

const RecentSearchScope = Schema.Struct({ userId: Schema.String, version: Schema.Number });

const UpdateRecentSearches = Command.make(
  "UpdateRecentSearches",
  { args: { scope: RecentSearchScope, action: RecentSearchAction }, mode: "queue" },
  ({ scope, action }) =>
    Effect.sync(() => {
      if (!session.isCurrent(scope)) return Component.noop;
      const terms = updateRecentSearches({
        storage: () => globalThis.localStorage,
        userId: scope.userId,
        action,
      });
      return terms === undefined
        ? LibraryPageMessage.FailedClearRecentSearches({ version: scope.version })
        : LibraryPageMessage.CompletedUpdateRecentSearches({
            version: scope.version,
            terms,
            cleared: action._tag === "Clear",
          });
    }),
);

const LibraryPageProps = Schema.Struct({
  scope: Schema.optional(RecentSearchScope),
  sessionPending: Schema.optional(Schema.Boolean),
  q: Schema.optional(Schema.String),
  sort: Schema.optional(Schema.String),
  tagId: Schema.optional(Schema.String),
});

const trimmed = (value: string | undefined): string | undefined =>
  value === undefined || value.trim().length === 0 ? undefined : value.trim();

const effectiveQuery = (
  model: typeof LibraryPageModel.Type,
  props: typeof LibraryPageProps.Type,
): string => {
  const propQuery = trimmed(props.q) ?? "";
  const expectedQuery = trimmed(model.query) ?? "";
  return propQuery !== model.lastPropQuery && propQuery !== expectedQuery ? propQuery : model.query;
};

const filtersOf = (props: typeof LibraryPageProps.Type): TrackFilters => ({
  q: trimmed(props.q),
  sort: sortValue(props.sort ?? defaultSort),
  tagId: trimmed(props.tagId),
});

const searchOf = (filters: TrackFilters) => ({
  q: filters.q,
  sort: filters.sort === defaultSort ? undefined : filters.sort,
  tagId: filters.tagId,
});

const patchFilters = ({
  props,
  patch,
  history,
}: {
  readonly props: typeof LibraryPageProps.Type;
  readonly patch: {
    readonly q?: string | undefined;
    readonly sort?: string | undefined;
    readonly tagId?: string | undefined;
  };
  readonly history: "push" | "replace";
}) =>
  Router.patchSearch(
    AppRoute,
    AppRoute.Library({ search: { ...searchOf(filtersOf(props)), ...patch } }),
    patch,
    { history },
  ).pipe(Command.map(() => LibraryPageMessage.SyncedPropQuery()));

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

const skeletonRows = <Msg>(h: Html.H<Msg>) =>
  h.div
    .class("skeleton-list")
    .attr("aria-hidden", "true")
    .children(Array.from({ length: 6 }, () => h.div.class("skeleton", "skeleton-row")));

const LibraryPageNoDeps = Html.component({
  name: "LibraryPage",
  restore: false,
  props: LibraryPageProps,
  model: LibraryPageModel,
  message: LibraryPageMessage,
  queries: {
    tags: { query: FacetTags, args: () => ({}) },
    tracks: {
      query: ListTracks,
      debounce: "180 millis",
      args: ({ model, props }) => ({
        ...filtersOf(props),
        q: trimmed(effectiveQuery(model, props)),
      }),
    },
  },
}).make({
  init: ({ props }) => {
    const query = trimmed(props.q) ?? "";
    return {
      query,
      lastPropQuery: query,
      focusSearch: false,
      composing: false,
      composingEnter: false,
      recentSearches: [],
      recentSearchVersion: null,
      clearRecentSearchesFailed: false,
      tagFilterQuery: "",
      tagFilterOpen: false,
    };
  },
  update: {
    UpdatedQuery: ($, { query, composing }) =>
      $.evolve({ query, composing, lastPropQuery: trimmed($.props.q) ?? "" }).run(
        patchFilters({ props: $.props, patch: { q: trimmed(query) }, history: "replace" }),
      ),
    CompletedSearchComposition: ($, { query }) =>
      query === effectiveQuery($.model, $.props)
        ? $.evolve({ composing: false })
        : $.evolve({ query, composing: false, lastPropQuery: trimmed($.props.q) ?? "" }).run(
            patchFilters({ props: $.props, patch: { q: trimmed(query) }, history: "replace" }),
          ),
    PressedSearchEnter: ($, { composing }) => $.evolve({ composingEnter: composing }),
    ReleasedSearchEnter: ($) => $.evolve({ composingEnter: false }),
    BlurredSearchInput: ($) => $.evolve({ composing: false, composingEnter: false }),
    SubmittedSearch: ($, { query }) => {
      if ($.props.sessionPending || $.model.composing || $.model.composingEnter) return $.model;
      const scope = $.props.scope;
      const step =
        query === effectiveQuery($.model, $.props)
          ? $.set($.model)
          : $.evolve({ query, lastPropQuery: trimmed($.props.q) ?? "" }).run(
              patchFilters({ props: $.props, patch: { q: trimmed(query) }, history: "replace" }),
            );
      return scope === undefined || trimmed(query) === undefined
        ? step
        : step.run(UpdateRecentSearches.make({ scope, action: { _tag: "Record", term: query } }));
    },
    SelectedRecentSearch: ($, { query }) => {
      const scope = $.props.scope;
      if (
        scope === undefined ||
        scope.version !== $.model.recentSearchVersion ||
        !$.model.recentSearches.includes(query)
      )
        return $.model;
      return $.evolve({ query, lastPropQuery: trimmed($.props.q) ?? "" })
        .run(patchFilters({ props: $.props, patch: { q: trimmed(query) }, history: "push" }))
        .run(UpdateRecentSearches.make({ scope, action: { _tag: "Record", term: query } }));
    },
    ClickedClearRecentSearches: ($) => {
      const scope = $.props.scope;
      return scope === undefined || scope.version !== $.model.recentSearchVersion
        ? $.model
        : $.run(UpdateRecentSearches.make({ scope, action: { _tag: "Clear" } }));
    },
    ChangedRecentSearchScope: ($, { version }) => {
      const scope = $.props.scope;
      return scope === undefined || scope.version !== version
        ? $.model
        : $.run(UpdateRecentSearches.make({ scope, action: { _tag: "Read" } }));
    },
    CompletedUpdateRecentSearches: ($, { version, terms, cleared }) =>
      $.props.scope?.version !== version
        ? $.model
        : $.evolve({
            recentSearchVersion: version,
            recentSearches: terms,
            clearRecentSearchesFailed: false,
            focusSearch: cleared || $.model.focusSearch,
          }),
    FailedClearRecentSearches: ($, { version }) =>
      $.props.scope?.version !== version ? $.model : $.evolve({ clearRecentSearchesFailed: true }),
    SelectedSort: ($, { sort }) =>
      $.run(patchFilters({ props: $.props, patch: { sort }, history: "push" })),
    UpdatedTagFilterQuery: ($, { query }) =>
      $.evolve({ tagFilterQuery: query, tagFilterOpen: true }),
    FocusedTagFilter: ($) => $.evolve({ tagFilterOpen: true }),
    BlurredTagFilter: ($) => $.evolve({ tagFilterOpen: false }),
    SelectedTagFilter: ($, { tagId }) =>
      $.evolve({ tagFilterQuery: "", tagFilterOpen: false }).run(
        patchFilters({ props: $.props, patch: { tagId: trimmed(tagId) }, history: "push" }),
      ),
    ClickedClearFilters: ($) =>
      $.evolve({
        query: "",
        lastPropQuery: trimmed($.props.q) ?? "",
        tagFilterQuery: "",
        tagFilterOpen: false,
      }).run(
        patchFilters({
          props: $.props,
          patch: { q: undefined, tagId: undefined },
          history: "push",
        }),
      ),
    SyncedPropQuery: ($) => $.evolve({ lastPropQuery: trimmed($.props.q) ?? "" }),
    ClickedLoadMore: ($) =>
      moreTag($.queries.tracks) === "Available" ? $.loadMore("tracks") : $.reset("tracks"),
    ClickedRetry: ($) => $.reset("tracks"),
    PressedFocusSearch: ($) => $.evolve({ focusSearch: true }),
    CompletedFocusLibrarySearch: ($) => $.evolve({ focusSearch: false }),
  },
  subscriptions: ({ props }) => [
    props.scope &&
      Subscription.make("recent-search-scope", props.scope.version, (version) =>
        Stream.make(LibraryPageMessage.ChangedRecentSearchScope({ version })),
      ),
    HtmlSubscription.onDocument(
      "keydown",
      ({ key, defaultPrevented, modal, editable, alt, ctrl, meta, repeat }) => {
        if (defaultPrevented || modal || editable || alt || ctrl || meta || repeat)
          return undefined;
        if (hasOpenDialog()) return undefined;
        if (key === "/") return LibraryPageMessage.PressedFocusSearch();
        return undefined;
      },
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const filters = filtersOf(h.props);
    const currentQuery = effectiveQuery(model, h.props);
    const activeQuery = trimmed(currentQuery);
    const tracksResult = h.queries.tracks;
    const failure = Option.getOrNull(AsyncResult.error(tracksResult));
    const phase = AsyncResult.isFailure(tracksResult)
      ? failure?.status === 401
        ? "signed-out"
        : "error"
      : AsyncResult.isSuccess(tracksResult)
        ? "ready"
        : "loading";
    const tracks = loadedTracks(tracksResult);
    const total = totalOf(tracksResult);
    const more = moreTag(tracksResult);
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value.items : [];
    const filtered = activeQuery !== undefined || filters.tagId !== undefined;
    const seconds =
      tracks.length === total
        ? tracks.reduce((sum, track) => sum + track.durationMs, 0) / 1000
        : undefined;
    const searchInput = h.input
      .attr("type", "search")
      .attr("name", "q")
      .attr("id", "library-search-input")
      .attr("enterkeyhint", "search")
      .class("input", "library-search")
      .attr("placeholder", t("search.placeholder"));

    return h.section.class("library").children(
      h.header
        .class("page-head")
        .children(
          h.div(
            h.h1(t("library.title")),
            phase === "ready" && h.p.class("page-meta").children(metaOf({ total, seconds })),
          ),
          phase === "ready" &&
            CollectionActions(h, { key: "library-actions", props: { tracks: [...tracks] } }),
        ),
      phase === "signed-out" &&
        h.div
          .class("empty-state")
          .children(
            h.p(t("library.signedOut")),
            h.a.attr("href", "/login").class("btn", "btn-primary").children(t("auth.signIn")),
          ),
      phase === "error" &&
        h.div
          .class("empty-state")
          .attr("role", "alert")
          .children(
            h.strong(t("library.error")),
            h.button
              .attr("type", "button")
              .class("btn", "btn-secondary")
              .on("click", LibraryPageMessage.ClickedRetry())
              .children(t("library.retry")),
          ),
      (phase === "ready" || phase === "loading") &&
        h.form
          .class("library-filters")
          .attr("role", "search")
          .attr("aria-label", t("library.title"))
          .attr("method", "get")
          .attr("action", "/library")
          .on("submit", ({ fields }) =>
            LibraryPageMessage.SubmittedSearch({ query: fields["q"] ?? "" }),
          )
          .children(
            h.label
              .class("visually-hidden")
              .attr("for", "library-search-input")
              .children(t("nav.search")),
            (model.focusSearch
              ? searchInput.onMount(
                  FocusLibrarySearch({ query: currentQuery }).pipe(
                    Mount.map(() => LibraryPageMessage.CompletedFocusLibrarySearch()),
                  ),
                )
              : searchInput
            )
              .value(currentQuery)
              .on("input", ({ value, composing }) =>
                LibraryPageMessage.UpdatedQuery({ query: value, composing }),
              )
              .on("compositionend", ({ value }) =>
                LibraryPageMessage.CompletedSearchComposition({ query: value }),
              )
              .on("keydown", ({ key, composing }) =>
                key === "Enter" ? LibraryPageMessage.PressedSearchEnter({ composing }) : undefined,
              )
              .on("keyup", ({ key }) =>
                key === "Enter" ? LibraryPageMessage.ReleasedSearchEnter() : undefined,
              )
              .on("blur", LibraryPageMessage.BlurredSearchInput()),
            h.button
              .attr("type", "submit")
              .disabled(h.props.sessionPending === true)
              .class("btn", "btn-secondary")
              .children(t("library.searchSubmit")),
            h.select
              .attr("name", "sort")
              .class("select")
              .attr("aria-label", t("library.sort"))
              .value(filters.sort)
              .on("change", ({ value }) =>
                LibraryPageMessage.SelectedSort({ sort: sortValue(value) }),
              )
              .children(
                sorts.map((option) =>
                  h.option
                    .attr("value", option.value)
                    .selected(option.value === sortValue(filters.sort))
                    .children(t(option.label)),
                ),
              ),
            Combobox(h, {
              key: "library-tag-filter",
              props: {
                open: model.tagFilterOpen,
                inputValue: model.tagFilterQuery,
                value: filters.tagId ?? null,
                items: tags.map((tag) => ({
                  value: tag.id,
                  label: `${tag.name} · ${facetLabel(tag.facet)}`,
                })),
                filter: "contains",
                locale: "fr",
                openOnInputClick: true,
                placeholder:
                  filters.tagId !== undefined
                    ? (tags.find((tag) => tag.id === filters.tagId)?.name ??
                      t("library.filterTagPlaceholder"))
                    : t("library.filterTagPlaceholder"),
              },
              onEmit: {
                RequestedOpen: () => LibraryPageMessage.FocusedTagFilter(),
                RequestedClose: () => LibraryPageMessage.BlurredTagFilter(),
                RequestedInputValue: ({ inputValue }) =>
                  LibraryPageMessage.UpdatedTagFilterQuery({ query: inputValue }),
                Picked: ({ value }) =>
                  LibraryPageMessage.SelectedTagFilter({
                    tagId: Predicate.isString(value) ? value : "",
                  }),
                Highlighted: () => undefined,
                Settled: () => undefined,
              },
              view: (combobox) =>
                combobox.inputGroup(h.div.class("library-tag-combobox")).children(
                  combobox.input(
                    h.input
                      .class("input", "library-tag-input")
                      .attr("aria-label", t("library.filterTag")),
                  ),
                  combobox
                    .clear({
                      element: h.button
                        .attr("type", "button")
                        .class("btn btn-ghost btn-sm")
                        .attr("aria-label", t("library.filterTagClear")),
                    })
                    ?.children("×"),
                  combobox.mounted &&
                    combobox.positioner(h.div.class("library-tag-positioner")).children(
                      combobox.popup(h.div.class("library-tag-dropdown")).children(
                        combobox.listEmpty
                          ? combobox
                              .empty(h.div.class("muted small tag-editor-empty"))
                              .children(t("library.filterTagEmpty"))
                          : combobox.list(h.div).children(
                              combobox.items.slice(0, 40).map((item) => {
                                const tag = tags.find((candidate) => candidate.id === item.value);
                                return combobox
                                  .item({
                                    element: h.div.key(item.value).class("tag-editor-option"),
                                    value: item.value,
                                  })
                                  .children(
                                    h.span
                                      .class("tag-editor-option-name")
                                      .children(tag?.name ?? item.label),
                                    tag !== undefined &&
                                      h.small.class("muted").children(facetLabel(tag.facet)),
                                  );
                              }),
                            ),
                      ),
                    ),
                ),
            }),
          ),
      (phase === "ready" || phase === "loading") &&
        h.props.sessionPending &&
        h.p.attr("role", "status").class("muted").children(t("library.recentSearchesPending")),
      (phase === "ready" || phase === "loading") &&
        h.props.scope?.version === model.recentSearchVersion &&
        model.recentSearches.length > 0 &&
        h.section
          .class("library-recent-searches")
          .attr("aria-labelledby", "library-recent-searches-title")
          .children(
            h.h2.attr("id", "library-recent-searches-title").children(t("library.recentSearches")),
            h.ul.children(
              model.recentSearches.map((query) =>
                h.li
                  .key(query)
                  .children(
                    h.button
                      .attr("type", "button")
                      .class("btn", "btn-secondary")
                      .on("click", LibraryPageMessage.SelectedRecentSearch({ query }))
                      .children(query),
                  ),
              ),
            ),
            h.button
              .attr("type", "button")
              .class("btn", "btn-ghost")
              .on("click", LibraryPageMessage.ClickedClearRecentSearches())
              .children(t("library.clearRecentSearches")),
            model.clearRecentSearchesFailed &&
              h.p.attr("role", "alert").children(t("library.clearRecentSearchesFailed")),
          ),
      phase === "loading" && skeletonRows(h),
      phase === "ready" &&
        tracks.length === 0 &&
        (filtered
          ? h.div
              .class("empty-state")
              .children(
                h.strong(t("library.noMatchTitle")),
                activeQuery !== undefined && h.p(t("search.empty", { query: activeQuery })),
                h.button
                  .attr("type", "button")
                  .class("btn", "btn-secondary")
                  .on("click", LibraryPageMessage.ClickedClearFilters())
                  .children(t("library.clearFilters")),
              )
          : h.div
              .class("empty-state")
              .children(
                h.strong(t("library.emptyTitle")),
                h.p(t("library.emptyBody")),
                h.a
                  .attr("href", "/discover")
                  .class("btn", "btn-primary")
                  .children(t("library.emptyCta")),
              )),
      phase === "ready" &&
        tracks.length > 0 &&
        TrackList(h, {
          key: "library-tracks",
          props: { tracks: [...tracks], label: t("library.title"), showAlbum: true },
        }),
      phase === "ready" &&
        tracks.length < total &&
        h.div.class("library-more").children(
          h.button
            .attr("type", "button")
            .class("btn", "btn-secondary")
            .disabled(more === "Loading")
            .on("click", LibraryPageMessage.ClickedLoadMore())
            .children(
              more === "Loading"
                ? t("library.loading")
                : t("library.loadMore", { loaded: tracks.length, total }),
            ),
        ),
    );
  },
});

type TracksResult = AsyncResult.AsyncResult<Component.InfiniteData<typeof ListTracks>, ApiFailure>;

const loadedTracks = (result: TracksResult): ReadonlyArray<typeof Track.Type> =>
  AsyncResult.isSuccess(result) ? result.value.items : [];

const totalOf = (result: TracksResult): number =>
  AsyncResult.isSuccess(result) ? (result.value.pages[0]?.total ?? 0) : 0;

const moreTag = (result: TracksResult): "End" | "Available" | "Loading" | "Failed" =>
  AsyncResult.isSuccess(result) ? result.value.more._tag : "End";

const libraryLayer = Layer.mergeAll(FacetTags.layer, ListTracks.layer);

export const LibraryPage = LibraryPageNoDeps.pipe(Component.provide(libraryLayer));
