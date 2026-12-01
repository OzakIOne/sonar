import { Command, Component, Mount, Query, Router, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { facetLabel, formatTotalDuration, plural } from "../lib/format.ts";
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
  UpdatedQuery: { query: Schema.String },
  SelectedSort: { sort: SortOption },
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

const LibraryPageProps = Schema.Struct({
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

const patchFilters = (
  props: typeof LibraryPageProps.Type,
  patch: {
    readonly q?: string | undefined;
    readonly sort?: string | undefined;
    readonly tagId?: string | undefined;
  },
  history: "push" | "replace",
) =>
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
    };
  },
  update: {
    UpdatedQuery: ($, { query }) =>
      $.evolve({ query, lastPropQuery: trimmed($.props.q) ?? "" }).run(
        patchFilters($.props, { q: trimmed(query) }, "replace"),
      ),
    SelectedSort: ($, { sort }) => $.run(patchFilters($.props, { sort }, "push")),
    SelectedTagFilter: ($, { tagId }) =>
      $.run(patchFilters($.props, { tagId: trimmed(tagId) }, "push")),
    ClickedClearFilters: ($) =>
      $.evolve({ query: "", lastPropQuery: trimmed($.props.q) ?? "" }).run(
        patchFilters($.props, { q: undefined, tagId: undefined }, "push"),
      ),
    SyncedPropQuery: ($) => $.evolve({ lastPropQuery: trimmed($.props.q) ?? "" }),
    ClickedLoadMore: ($) =>
      moreTag($.queries.tracks) === "Available" ? $.loadMore("tracks") : $.reset("tracks"),
    ClickedRetry: ($) => $.reset("tracks"),
    PressedFocusSearch: ($) => $.evolve({ focusSearch: true }),
    CompletedFocusLibrarySearch: ($) => $.evolve({ focusSearch: false }),
  },
  subscriptions: () => [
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
      .attr("enterkeyhint", "search")
      .class("input", "library-search")
      .attr("placeholder", t("search.placeholder"))
      .attr("aria-label", t("nav.search"));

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
        h.div.class("library-filters").children(
          (model.focusSearch
            ? searchInput.onMount(
                FocusLibrarySearch({ query: currentQuery }).pipe(
                  Mount.map(() => LibraryPageMessage.CompletedFocusLibrarySearch()),
                ),
              )
            : searchInput
          )
            .value(currentQuery)
            .on("input", ({ value }) => LibraryPageMessage.UpdatedQuery({ query: value })),
          h.select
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
          h.select
            .class("select")
            .attr("aria-label", t("library.filterTag"))
            .value(filters.tagId ?? "")
            .on("change", ({ value }) => LibraryPageMessage.SelectedTagFilter({ tagId: value }))
            .children(
              h.option
                .attr("value", "")
                .selected(filters.tagId === undefined)
                .children(t("library.allTags")),
              tags.map((tag) =>
                h.option
                  .attr("value", tag.id)
                  .selected(tag.id === filters.tagId)
                  .children(`${facetLabel(tag.facet)} · ${tag.name}`),
              ),
            ),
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
