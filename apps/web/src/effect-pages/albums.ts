import { Command, Component, Query, Router, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { countLabel } from "../lib/format.ts";
import { hasInteractiveFocus, hasOpenDialog } from "../lib/shortcuts.ts";
import { ShowToast } from "../lib/toast.ts";
import { AlbumTile } from "./album-tile.ts";
import { EmptyState, LinkButton, LoadError, PageHead, SkeletonTiles } from "./page-kit.ts";
import { PlayAlbum } from "./play-album.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";

const t = createTranslator("fr");

const artistRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  role: Schema.optional(Schema.NullOr(Schema.String)),
});

const AlbumSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  sortTitle: Schema.String,
  year: Schema.NullOr(Schema.Number),
  releaseDate: Schema.NullOr(Schema.String),
  releaseType: Schema.String,
  mbid: Schema.NullOr(Schema.String),
  coverId: Schema.NullOr(Schema.String),
  trackCount: Schema.Number,
  durationMs: Schema.Number,
  addedAt: Schema.String,
  artists: Schema.Array(artistRef),
});

type Album = typeof AlbumSchema.Type;

const AlbumPage = Schema.Struct({ items: Schema.Array(AlbumSchema) });

const albumsArgs = { limit: 200, sort: "title" };

class ListAlbums extends Query.Service<ListAlbums>()("catalogue/ListAlbums", {
  args: { limit: Schema.Number, sort: Schema.String },
  success: AlbumPage,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ limit, sort }) =>
    fetchFailure(() => api.library.albums({ limit, sort })).pipe(
      Effect.flatMap((page) => Schema.decodeUnknownEffect(AlbumPage)({ items: page.items })),
      Effect.mapError((error) =>
        error instanceof ApiFailure
          ? error
          : new ApiFailure({ code: "invalid_response", detail: error.message, status: 0 }),
      ),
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
  ClickedPlayAlbum: { albumId: Schema.String, title: Schema.String },
  FailedPlayAlbum: { title: Schema.String },
  ClickedRetry: {},
});

const AlbumsPageModel = Schema.Struct({
  selected: Schema.Number,
  focusRequested: Schema.Boolean,
});

const albumsOf = (
  result: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<Album> }, ApiFailure>,
) => (AsyncResult.isSuccess(result) ? result.value.items : []);

const AlbumsPageNoDeps = Html.component({
  name: "AlbumsPage",
  restore: (model) => ({ ...model, focusRequested: false }),
  model: AlbumsPageModel,
  message: AlbumsPageMessage,
  queries: {
    albums: { query: ListAlbums, args: () => albumsArgs },
  },
}).make({
  init: () => ({ selected: -1, focusRequested: false }),
  update: {
    PressedNext: ($) => {
      const total = albumsOf($.queries.albums).length;
      if (total === 0) return $.model;
      const selected = $.model.selected < 0 ? 0 : Math.min(total - 1, $.model.selected + 1);
      return $.evolve({ selected, focusRequested: true });
    },
    PressedPrevious: ($) => {
      const total = albumsOf($.queries.albums).length;
      if (total === 0) return $.model;
      const selected = $.model.selected < 0 ? total - 1 : Math.max(0, $.model.selected - 1);
      return $.evolve({ selected, focusRequested: true });
    },
    FocusedTile: ($, { index }) => $.evolve({ selected: index }),
    CompletedFocusTile: ($) => $.evolve({ focusRequested: false }),
    PressedOpenSelected: ($) => {
      const album = albumsOf($.queries.albums)[$.model.selected];
      if (album === undefined) return $.model;
      return $.run(
        Router.push(AppRoute, AppRoute.Album({ params: { albumId: album.id } })).pipe(
          Command.asNoop,
        ),
      );
    },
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
    return h.section(
      PageHead(h, {
        title: t("albums.title"),
        meta: albums.length > 0 ? countLabel({ count: albums.length, noun: "albums" }) : undefined,
      }),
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
            : h.div.class("grid album-grid").children(
                albums.map((album, position) =>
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
      }),
    );
  },
});

export const AlbumsPage = AlbumsPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(ListAlbums.layer, RetryAlbums.layer, PlayAlbum.layer)),
);
