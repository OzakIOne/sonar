import { Command, Component, Query, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { countLabel } from "../lib/format.ts";
import { hasInteractiveFocus, hasOpenDialog } from "../lib/shortcuts.ts";
import { createTextMatcher } from "../lib/text-filter.ts";
import { ArtistTile } from "./album-tile.ts";
import {
  EmptyState,
  LinkButton,
  LoadError,
  LoadMoreButton,
  PageHead,
  SkeletonTiles,
} from "./page-kit.ts";
import { ApiFailure, decodeFailure, fetchFailure } from "./queries.ts";
import { Artist as ArtistSchema } from "./schemas.ts";

const t = createTranslator("fr");

type Artist = typeof ArtistSchema.Type;

const ArtistPage = Schema.Struct({ items: Schema.Array(ArtistSchema), total: Schema.Number });
const ArtistSort = Schema.Literals(["name", "albumsDesc", "tracksDesc"]);
type ArtistSort = typeof ArtistSort.Type;

const artistsPageSize = 60;
const artistsArgs = { sort: "name" };

const parseArtistSort = (raw: string): ArtistSort => {
  if (raw === "albumsDesc" || raw === "tracksDesc") return raw;
  return "name";
};

class ListArtists extends Query.InfiniteService<ListArtists>()("catalogue/ListArtists", {
  args: { sort: Schema.String },
  page: ArtistPage,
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
}) {
  static readonly layer = this.toLayer(({ sort }, cursor) =>
    fetchFailure(() =>
      api.library.artists({
        limit: artistsPageSize,
        offset: Option.getOrElse(cursor, () => 0),
        sort,
      }),
    ).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(ArtistPage)({ items: page.items, total: page.total }),
      ),
      Effect.mapError(decodeFailure),
    ),
  );
}

class RetryArtists extends Command.Service<RetryArtists>()("catalogue/RetryArtists", {
  args: {},
  invalidates: () => [ListArtists.entry(artistsArgs)],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const ArtistsPageMessage = UiSchema.TaggedEnum({
  PressedNext: {},
  PressedPrevious: {},
  FocusedTile: { index: Schema.Number },
  CompletedFocusTile: {},
  PressedOpenSelected: {},
  UpdatedFilter: { filter: Schema.String },
  SelectedSort: { sort: ArtistSort },
  ClickedRetry: {},
  ClickedLoadMore: {},
});

const ArtistsPageModel = Schema.Struct({
  selected: Schema.Number,
  focusRequested: Schema.Boolean,
  filter: Schema.String,
  sort: ArtistSort,
});

type ArtistsResult = AsyncResult.AsyncResult<
  Component.InfiniteData<typeof ListArtists>,
  ApiFailure
>;

const artistsOf = (result: ArtistsResult): ReadonlyArray<Artist> =>
  AsyncResult.isSuccess(result) ? result.value.items : [];

const artistsTotalOf = (result: ArtistsResult): number =>
  AsyncResult.isSuccess(result) ? (result.value.pages[0]?.total ?? 0) : 0;

const artistsMoreOf = (result: ArtistsResult): "End" | "Available" | "Loading" | "Failed" =>
  AsyncResult.isSuccess(result) ? result.value.more._tag : "End";

const frCollator = new Intl.Collator("fr", { sensitivity: "base" });

const visibleArtistsOf = ({
  artists,
  filter,
  sort,
}: {
  readonly artists: ReadonlyArray<Artist>;
  readonly filter: string;
  readonly sort: ArtistSort;
}): ReadonlyArray<Artist> => {
  const matches = createTextMatcher(filter);
  const filtered =
    filter.trim().length === 0 ? artists : artists.filter((artist) => matches(artist.name));
  return [...filtered].sort((left, right) => {
    switch (sort) {
      case "albumsDesc":
        return right.albumCount - left.albumCount || frCollator.compare(left.name, right.name);
      case "tracksDesc":
        return right.trackCount - left.trackCount || frCollator.compare(left.name, right.name);
      case "name":
        return frCollator.compare(left.name, right.name);
    }
  });
};

const ArtistsPageProps = Schema.Struct({
  q: Schema.optional(Schema.String),
  sort: Schema.optional(Schema.String),
});

const patchArtistsSearch = (filter: string, sort: ArtistSort) => {
  const q = filter.trim().length > 0 ? filter : undefined;
  const sortParam = sort === "name" ? undefined : sort;
  return Router.patchSearch(
    AppRoute,
    AppRoute.Artists({ search: { q, sort: sortParam } }),
    { q, sort: sortParam },
    { history: "replace" },
  ).pipe(Command.asNoop);
};

const ArtistsPageNoDeps = Html.component({
  name: "ArtistsPage",
  restore: (model) => ({ ...model, focusRequested: false }),
  props: ArtistsPageProps,
  model: ArtistsPageModel,
  message: ArtistsPageMessage,
  queries: {
    artists: { query: ListArtists, args: () => artistsArgs },
  },
}).make({
  init: ($) => ({
    selected: -1,
    focusRequested: false,
    filter: $.props.q ?? "",
    sort: parseArtistSort($.props.sort ?? ""),
  }),
  update: {
    PressedNext: ($) => {
      const total = visibleArtistsOf({
        artists: artistsOf($.queries.artists),
        filter: $.model.filter,
        sort: $.model.sort,
      }).length;
      if (total === 0) return $.model;
      const selected = $.model.selected < 0 ? 0 : Math.min(total - 1, $.model.selected + 1);
      return $.evolve({ selected, focusRequested: true });
    },
    PressedPrevious: ($) => {
      const total = visibleArtistsOf({
        artists: artistsOf($.queries.artists),
        filter: $.model.filter,
        sort: $.model.sort,
      }).length;
      if (total === 0) return $.model;
      const selected = $.model.selected < 0 ? total - 1 : Math.max(0, $.model.selected - 1);
      return $.evolve({ selected, focusRequested: true });
    },
    FocusedTile: ($, { index }) => $.evolve({ selected: index }),
    CompletedFocusTile: ($) => $.evolve({ focusRequested: false }),
    PressedOpenSelected: ($) => {
      const visible = visibleArtistsOf({
        artists: artistsOf($.queries.artists),
        filter: $.model.filter,
        sort: $.model.sort,
      });
      const artist = visible[$.model.selected];
      if (artist === undefined) return $.model;
      return $.run(
        Router.push(AppRoute, AppRoute.Artist({ params: { artistId: artist.id } })).pipe(
          Command.asNoop,
        ),
      );
    },
    UpdatedFilter: ($, { filter }) =>
      $.evolve({ filter, selected: -1, focusRequested: false }).run(
        patchArtistsSearch(filter, $.model.sort),
      ),
    SelectedSort: ($, { sort }) =>
      $.evolve({ sort, selected: -1, focusRequested: false }).run(
        patchArtistsSearch($.model.filter, sort),
      ),
    ClickedRetry: ($) => $.run(RetryArtists.make({})),
    ClickedLoadMore: ($) =>
      artistsMoreOf($.queries.artists) === "Available" ? $.loadMore("artists") : $.reset("artists"),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onDocument(
      "keydown",
      ({ key, defaultPrevented, modal, editable, alt, ctrl, meta, repeat }) => {
        if (defaultPrevented || modal || editable || alt || ctrl || meta || repeat)
          return undefined;
        if (hasOpenDialog()) return undefined;
        if (key === "j" || key === "ArrowDown") return ArtistsPageMessage.PressedNext();
        if (key === "k" || key === "ArrowUp") return ArtistsPageMessage.PressedPrevious();
        if (key === "Enter" && model.selected >= 0 && !hasInteractiveFocus()) {
          return ArtistsPageMessage.PressedOpenSelected();
        }
        return undefined;
      },
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const result = h.queries.artists;
    const artists = artistsOf(result);
    const visible = visibleArtistsOf({ artists, filter: model.filter, sort: model.sort });
    return h.section(
      PageHead(h, {
        title: t("artists.title"),
        meta:
          visible.length > 0 ? countLabel({ count: visible.length, noun: "artists" }) : undefined,
      }),
      artists.length > 0 &&
        h.div.class("inline-form catalogue-toolbar").children(
          h.input
            .class("input")
            .attrs({
              type: "search",
              placeholder: t("artists.filterPlaceholder"),
              "aria-label": t("artists.filterPlaceholder"),
            })
            .value(model.filter)
            .on("input", ({ value }) => ArtistsPageMessage.UpdatedFilter({ filter: value })),
          h.select
            .class("select")
            .attr("aria-label", t("artists.sort.label"))
            .value(model.sort)
            .on("change", ({ value }) =>
              ArtistsPageMessage.SelectedSort({ sort: parseArtistSort(value) }),
            )
            .children(
              h.option.attr("value", "name").children(t("artists.sort.name")),
              h.option.attr("value", "albumsDesc").children(t("artists.sort.albumsDesc")),
              h.option.attr("value", "tracksDesc").children(t("artists.sort.tracksDesc")),
            ),
        ),
      AsyncResult.match(result, {
        onInitial: () => SkeletonTiles(h),
        onFailure: () =>
          LoadError(h, {
            message: t("artists.loadFailed"),
            retry: ArtistsPageMessage.ClickedRetry(),
          }),
        onSuccess: () =>
          artists.length === 0
            ? EmptyState(h, {
                title: t("artists.empty.title"),
                text: t("artists.empty.text"),
                action: LinkButton(h, { href: "/discover", label: t("artists.empty.cta") }),
              })
            : visible.length === 0
              ? EmptyState(h, { text: t("artists.filterEmpty") })
              : [
                  h.div.class("grid artist-grid").children(
                    visible.map((artist, position) =>
                      ArtistTile(h, {
                        artist,
                        index: position,
                        selected: position === model.selected,
                        focus: model.focusRequested && position === model.selected,
                        onFocus: ArtistsPageMessage.FocusedTile({ index: position }),
                        onFocusDone: ArtistsPageMessage.CompletedFocusTile(),
                      }),
                    ),
                  ),
                  LoadMoreButton(h, {
                    loaded: artists.length,
                    total: artistsTotalOf(result),
                    more: artistsMoreOf(result),
                    onLoadMore: ArtistsPageMessage.ClickedLoadMore(),
                  }),
                ],
      }),
    );
  },
});

export const ArtistsPage = ArtistsPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(ListArtists.layer, RetryArtists.layer)),
);
