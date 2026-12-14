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
import { ShowToast } from "../lib/toast.ts";
import { AlbumTile } from "./album-tile.ts";
import {
  EmptyState,
  LinkButton,
  LoadError,
  LoadMoreButton,
  PageHead,
  SkeletonTiles,
} from "./page-kit.ts";
import { PlayAlbum } from "./play-album.ts";
import { ApiFailure, decodeFailure, fetchFailure } from "./queries.ts";
import { Album as AlbumSchema } from "./schemas.ts";

const t = createTranslator("fr");

type Album = typeof AlbumSchema.Type;

const AlbumPage = Schema.Struct({ items: Schema.Array(AlbumSchema), total: Schema.Number });
const AlbumSort = Schema.Literals(["title", "artist", "yearDesc", "tracksDesc"]);
type AlbumSort = typeof AlbumSort.Type;

const albumsPageSize = 60;
const albumsArgs = { sort: "title" };

const parseAlbumSort = (raw: string): AlbumSort => {
  if (raw === "artist" || raw === "yearDesc" || raw === "tracksDesc") return raw;
  return "title";
};

class ListAlbums extends Query.InfiniteService<ListAlbums>()("catalogue/ListAlbums", {
  args: { sort: Schema.String },
  page: AlbumPage,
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
      api.library.albums({
        limit: albumsPageSize,
        offset: Option.getOrElse(cursor, () => 0),
        sort,
      }),
    ).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(AlbumPage)({ items: page.items, total: page.total }),
      ),
      Effect.mapError(decodeFailure),
    ),
  );
}

class RetryAlbums extends Command.Service<RetryAlbums>()("catalogue/RetryAlbums", {
  args: {},
  invalidates: () => [ListAlbums.entry(albumsArgs)],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const AlbumsPageMessage = UiSchema.TaggedEnum({
  PressedNext: {},
  PressedPrevious: {},
  FocusedTile: { index: Schema.Number },
  CompletedFocusTile: {},
  PressedOpenSelected: {},
  UpdatedFilter: { filter: Schema.String },
  SelectedSort: { sort: AlbumSort },
  ClickedPlayAlbum: { albumId: Schema.String, title: Schema.String },
  FailedPlayAlbum: { title: Schema.String },
  ClickedRetry: {},
  ClickedLoadMore: {},
});

const AlbumsPageModel = Schema.Struct({
  selected: Schema.Number,
  focusRequested: Schema.Boolean,
  filter: Schema.String,
  sort: AlbumSort,
});

type AlbumsResult = AsyncResult.AsyncResult<Component.InfiniteData<typeof ListAlbums>, ApiFailure>;

const albumsOf = (result: AlbumsResult): ReadonlyArray<Album> =>
  AsyncResult.isSuccess(result) ? result.value.items : [];

const albumsTotalOf = (result: AlbumsResult): number =>
  AsyncResult.isSuccess(result) ? (result.value.pages[0]?.total ?? 0) : 0;

const albumsMoreOf = (result: AlbumsResult): "End" | "Available" | "Loading" | "Failed" =>
  AsyncResult.isSuccess(result) ? result.value.more._tag : "End";

const frCollator = new Intl.Collator("fr", { sensitivity: "base" });

const albumArtistText = (album: Album): string =>
  album.artists.map((artist) => artist.name).join(" ");

const visibleAlbumsOf = ({
  albums,
  filter,
  sort,
}: {
  readonly albums: ReadonlyArray<Album>;
  readonly filter: string;
  readonly sort: AlbumSort;
}): ReadonlyArray<Album> => {
  const matches = createTextMatcher(filter);
  const filtered =
    filter.trim().length === 0
      ? albums
      : albums.filter((album) =>
          matches(
            `${album.title} ${albumArtistText(album)} ${album.year === null ? "" : String(album.year)}`,
          ),
        );
  if (sort === "artist") {
    return filtered
      .map((album) => ({ album, artist: albumArtistText(album) }))
      .sort(
        (left, right) =>
          frCollator.compare(left.artist, right.artist) ||
          frCollator.compare(left.album.title, right.album.title),
      )
      .map((entry) => entry.album);
  }
  return [...filtered].sort((left, right) => {
    switch (sort) {
      case "yearDesc":
        return (
          (right.year ?? -1) - (left.year ?? -1) || frCollator.compare(left.title, right.title)
        );
      case "tracksDesc":
        return right.trackCount - left.trackCount || frCollator.compare(left.title, right.title);
      case "title":
        return frCollator.compare(left.title, right.title);
    }
  });
};

const AlbumsPageProps = Schema.Struct({
  q: Schema.optional(Schema.String),
  sort: Schema.optional(Schema.String),
});

const patchAlbumsSearch = (filter: string, sort: AlbumSort) => {
  const q = filter.trim().length > 0 ? filter : undefined;
  const sortParam = sort === "title" ? undefined : sort;
  return Router.patchSearch(
    AppRoute,
    AppRoute.Albums({ search: { q, sort: sortParam } }),
    { q, sort: sortParam },
    { history: "replace" },
  ).pipe(Command.asNoop);
};

const AlbumsPageNoDeps = Html.component({
  name: "AlbumsPage",
  restore: (model) => ({ ...model, focusRequested: false }),
  props: AlbumsPageProps,
  model: AlbumsPageModel,
  message: AlbumsPageMessage,
  queries: {
    albums: { query: ListAlbums, args: () => albumsArgs },
  },
}).make({
  init: ($) => ({
    selected: -1,
    focusRequested: false,
    filter: $.props.q ?? "",
    sort: parseAlbumSort($.props.sort ?? ""),
  }),
  update: {
    PressedNext: ($) => {
      const total = visibleAlbumsOf({
        albums: albumsOf($.queries.albums),
        filter: $.model.filter,
        sort: $.model.sort,
      }).length;
      if (total === 0) return $.model;
      const selected = $.model.selected < 0 ? 0 : Math.min(total - 1, $.model.selected + 1);
      return $.evolve({ selected, focusRequested: true });
    },
    PressedPrevious: ($) => {
      const total = visibleAlbumsOf({
        albums: albumsOf($.queries.albums),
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
      const visible = visibleAlbumsOf({
        albums: albumsOf($.queries.albums),
        filter: $.model.filter,
        sort: $.model.sort,
      });
      const album = visible[$.model.selected];
      if (album === undefined) return $.model;
      return $.run(
        Router.push(AppRoute, AppRoute.Album({ params: { albumId: album.id } })).pipe(
          Command.asNoop,
        ),
      );
    },
    UpdatedFilter: ($, { filter }) =>
      $.evolve({ filter, selected: -1, focusRequested: false }).run(
        patchAlbumsSearch(filter, $.model.sort),
      ),
    SelectedSort: ($, { sort }) =>
      $.evolve({ sort, selected: -1, focusRequested: false }).run(
        patchAlbumsSearch($.model.filter, sort),
      ),
    ClickedPlayAlbum: ($, { albumId, title }) =>
      $.run(
        PlayAlbum.make({ albumId }).pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: () => AlbumsPageMessage.FailedPlayAlbum({ title }),
          }),
        ),
      ),
    FailedPlayAlbum: ($, { title }) =>
      $.run(ShowToast.make({ message: t("albums.playFailed", { title }), tone: "danger" })),
    ClickedRetry: ($) => $.run(RetryAlbums.make({})),
    ClickedLoadMore: ($) =>
      albumsMoreOf($.queries.albums) === "Available" ? $.loadMore("albums") : $.reset("albums"),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onDocument(
      "keydown",
      ({ key, defaultPrevented, modal, editable, alt, ctrl, meta, repeat }) => {
        if (defaultPrevented || modal || editable || alt || ctrl || meta || repeat)
          return undefined;
        if (hasOpenDialog()) return undefined;
        if (key === "j" || key === "ArrowDown") return AlbumsPageMessage.PressedNext();
        if (key === "k" || key === "ArrowUp") return AlbumsPageMessage.PressedPrevious();
        if (key === "Enter" && model.selected >= 0 && !hasInteractiveFocus()) {
          return AlbumsPageMessage.PressedOpenSelected();
        }
        return undefined;
      },
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const result = h.queries.albums;
    const albums = albumsOf(result);
    const visible = visibleAlbumsOf({ albums, filter: model.filter, sort: model.sort });
    return h.section(
      PageHead(h, {
        title: t("albums.title"),
        meta:
          visible.length > 0 ? countLabel({ count: visible.length, noun: "albums" }) : undefined,
      }),
      albums.length > 0 &&
        h.div.class("inline-form catalogue-toolbar").children(
          h.input
            .class("input")
            .attrs({
              type: "search",
              placeholder: t("albums.filterPlaceholder"),
              "aria-label": t("albums.filterPlaceholder"),
            })
            .value(model.filter)
            .on("input", ({ value }) => AlbumsPageMessage.UpdatedFilter({ filter: value })),
          h.select
            .class("select")
            .attr("aria-label", t("albums.sort.label"))
            .value(model.sort)
            .on("change", ({ value }) =>
              AlbumsPageMessage.SelectedSort({ sort: parseAlbumSort(value) }),
            )
            .children(
              h.option.attr("value", "title").children(t("albums.sort.title")),
              h.option.attr("value", "artist").children(t("albums.sort.artist")),
              h.option.attr("value", "yearDesc").children(t("albums.sort.yearDesc")),
              h.option.attr("value", "tracksDesc").children(t("albums.sort.tracksDesc")),
            ),
        ),
      AsyncResult.match(result, {
        onInitial: () => SkeletonTiles(h),
        onFailure: () =>
          LoadError(h, {
            message: t("albums.loadFailed"),
            retry: AlbumsPageMessage.ClickedRetry(),
          }),
        onSuccess: () =>
          albums.length === 0
            ? EmptyState(h, {
                title: t("albums.empty.title"),
                text: t("albums.empty.text"),
                action: LinkButton(h, { href: "/discover", label: t("albums.empty.cta") }),
              })
            : visible.length === 0
              ? EmptyState(h, { text: t("albums.filterEmpty") })
              : [
                  h.div.class("grid album-grid").children(
                    visible.map((album, position) =>
                      AlbumTile(h, {
                        album,
                        index: position,
                        selected: position === model.selected,
                        focus: model.focusRequested && position === model.selected,
                        onFocus: AlbumsPageMessage.FocusedTile({ index: position }),
                        onFocusDone: AlbumsPageMessage.CompletedFocusTile(),
                        onPlay: AlbumsPageMessage.ClickedPlayAlbum({
                          albumId: album.id,
                          title: album.title,
                        }),
                      }),
                    ),
                  ),
                  LoadMoreButton(h, {
                    loaded: albums.length,
                    total: albumsTotalOf(result),
                    more: albumsMoreOf(result),
                    onLoadMore: AlbumsPageMessage.ClickedLoadMore(),
                  }),
                ],
      }),
    );
  },
});

export const AlbumsPage = AlbumsPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(ListAlbums.layer, RetryAlbums.layer, PlayAlbum.layer)),
);
