import { Command, Component, Query, Router, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";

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

const describeArtists = (sources: ReadonlyArray<{ readonly name: string }>): string =>
  sources.map((source) => source.name).join(" · ");

const albumMeta = (album: Album): string =>
  `${describeArtists(album.artists)}${album.year === null ? "" : ` · ${album.year}`} · ${album.trackCount} pistes`;

const coverUrl = (coverId: string): string => api.urls.cover("album", coverId);

const Cover = <Msg>(
  h: Html.H<Msg>,
  props: { readonly coverId: string | null; readonly alt: string },
) =>
  props.coverId === null
    ? h.div.class("cover", "placeholder").attr("aria-hidden", "true").children("♪")
    : h.img.class("cover").attrs({ src: coverUrl(props.coverId), alt: props.alt, loading: "lazy" });

const albumHref = (albumId: string): string => `/albums/${albumId}`;

const decodeAlbums = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(AlbumSchema))(items);

export class ListAlbums extends Query.Service<ListAlbums>()("catalogue/ListAlbums", {
  args: { limit: Schema.Number, sort: Schema.String },
  success: Schema.Struct({ items: Schema.Array(AlbumSchema) }),
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ limit, sort }) =>
    Effect.promise(() => api.library.albums({ limit, sort })).pipe(
      Effect.flatMap((page) => decodeAlbums(page.items)),
      Effect.map((items) => ({ items })),
      Effect.orDie,
    ),
  );
}

export const AlbumsPageMessage = UiSchema.TaggedEnum({
  LoadedAlbums: {},
  PressedNext: {},
  PressedPrevious: {},
  PressedOpenSelected: {},
});

export const AlbumsPageModel = Schema.Struct({
  selected: Schema.Number,
  failed: Schema.Boolean,
  message: Schema.String,
});

const albumsOf = (
  result: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<Album> }, never>,
) => (AsyncResult.isSuccess(result) ? result.value.items : []);

const AlbumsPageNoDeps = Html.component({
  name: "AlbumsPage",
  restore: false,
  model: AlbumsPageModel,
  message: AlbumsPageMessage,
  queries: {
    albums: { query: ListAlbums, args: () => ({ limit: 200, sort: "title" }) },
  },
}).make({
  init: () => ({ selected: -1, failed: false, message: "" }),
  update: {
    LoadedAlbums: ($) =>
      AsyncResult.isFailure($.queries.albums)
        ? $.evolve({ failed: true, message: "Connecte-toi pour voir les albums." })
        : $.evolve({ failed: false, message: "" }),
    PressedNext: ($) =>
      $.evolve({
        selected: Math.min(
          Math.max(0, albumsOf($.queries.albums).length - 1),
          $.model.selected + 1,
        ),
      }),
    PressedPrevious: ($) => $.evolve({ selected: Math.max(0, $.model.selected - 1) }),
    PressedOpenSelected: ($) => {
      const album = albumsOf($.queries.albums)[$.model.selected];
      if (album === undefined) return $.model;
      return $.run(
        Router.push(AppRoute, AppRoute.Album({ params: { albumId: album.id } })).pipe(
          Command.asNoop,
        ),
      );
    },
  },
  subscriptions: () => [
    Subscription.make("albums", Stream.make(AlbumsPageMessage.LoadedAlbums())),
    HtmlSubscription.onDocument(
      "keydown",
      ({ key, editable, alt, ctrl, meta, repeat }) => {
        if (editable || alt || ctrl || meta || repeat) return undefined;
        if (key === "j" || key === "ArrowDown") return AlbumsPageMessage.PressedNext();
        if (key === "k" || key === "ArrowUp") return AlbumsPageMessage.PressedPrevious();
        if (key === "Enter") return AlbumsPageMessage.PressedOpenSelected();
        return undefined;
      },
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const albums = albumsOf(h.queries.albums);
    return h.section(
      h.h1("Albums"),
      h.p.class("sub").children("La pochette, l'année et le nombre de pistes viennent du serveur."),
      model.message.length > 0 && h.p.class("muted").children(model.message),
      h.div.class("grid").children(
        albums.map((album, position) =>
          h.a
            .attr("href", albumHref(album.id))
            .class("card", position === model.selected && "selected")
            .children(
              Cover(h, { coverId: album.coverId, alt: album.title }),
              h.span.class("card-title").children(album.title),
              h.small(albumMeta(album)),
            ),
        ),
      ),
      albums.length === 0 &&
        model.message.length === 0 &&
        h.p.class("muted").children("Aucun album."),
    );
  },
});

export const AlbumsPage = AlbumsPageNoDeps.pipe(Component.provide(ListAlbums.layer));
