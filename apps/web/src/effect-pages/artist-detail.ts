import { Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { TagEditor } from "./tag-editor.ts";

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

const ArtistSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  sortName: Schema.String,
  mbid: Schema.NullOr(Schema.String),
  imageId: Schema.NullOr(Schema.String),
  trackCount: Schema.Number,
  albumCount: Schema.Number,
  addedAt: Schema.String,
});

const coverUrl = (coverId: string): string => api.urls.cover("album", coverId);

const Cover = <Msg>(
  h: Html.H<Msg>,
  props: { readonly coverId: string | null; readonly alt: string },
) =>
  props.coverId === null
    ? h.div.class("cover", "placeholder").attr("aria-hidden", "true").children("♪")
    : h.img.class("cover").attrs({ src: coverUrl(props.coverId), alt: props.alt, loading: "lazy" });

const albumHref = (albumId: string): string => `/albums/${albumId}`;

export class GetArtist extends Query.Service<GetArtist>()("catalogue/GetArtist", {
  args: { id: Schema.String },
  success: ArtistSchema,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.promise(() => api.library.artist(id)).pipe(Effect.orDie),
  );
}

export class ListArtistAlbums extends Query.Service<ListArtistAlbums>()(
  "catalogue/ListArtistAlbums",
  {
    args: { artistId: Schema.String, limit: Schema.Number, sort: Schema.String },
    success: Schema.Struct({ items: Schema.Array(AlbumSchema) }),
    staleTime: "30 seconds",
  },
) {
  static readonly layer = this.toLayer(({ artistId, limit, sort }) =>
    Effect.promise(() => api.library.albums({ artistId, limit, sort })).pipe(
      Effect.flatMap((page) => Schema.decodeUnknownEffect(Schema.Array(AlbumSchema))(page.items)),
      Effect.map((items) => ({ items })),
      Effect.orDie,
    ),
  );
}

export const ArtistDetailPageMessage = UiSchema.TaggedEnum({
  LoadedArtist: {},
});

export const ArtistDetailPageModel = Schema.Struct({
  message: Schema.String,
});

export const ArtistDetailPageProps = Schema.Struct({ artistId: Schema.String });

const ArtistDetailPageNoDeps = Html.component({
  name: "ArtistDetailPage",
  restore: false,
  props: ArtistDetailPageProps,
  model: ArtistDetailPageModel,
  message: ArtistDetailPageMessage,
  queries: {
    artist: { query: GetArtist, args: ({ props }) => ({ id: props.artistId }) },
    albums: {
      query: ListArtistAlbums,
      args: ({ props }) => ({ artistId: props.artistId, limit: 200, sort: "-year" }),
    },
  },
}).make({
  init: () => ({ message: "" }),
  update: {
    LoadedArtist: ($) => $.model,
  },
  view: (h) => {
    const artist = h.queries.artist;
    if (AsyncResult.isFailure(artist)) {
      return h.section(h.p.class("muted").children("Artiste introuvable ou session expirée."));
    }
    if (!AsyncResult.isSuccess(artist)) {
      return h.section(h.p.class("muted").children("Chargement…"));
    }
    const detail = artist.value;
    const albums = AsyncResult.isSuccess(h.queries.albums) ? h.queries.albums.value.items : [];
    return h.section(
      h.h1(detail.name),
      h.p.class("sub").children(`${detail.albumCount} albums · ${detail.trackCount} pistes`),
      h.div.class("panel", "tag-panel").children(
        h.h2("Tags de l'artiste"),
        TagEditor(h, {
          key: detail.id,
          props: { target: { type: "artist" as const, id: detail.id } },
        }),
      ),
      h.div.class("grid").children(
        albums.map((album) =>
          h.a
            .attr("href", albumHref(album.id))
            .class("card")
            .children(
              Cover(h, { coverId: album.coverId, alt: album.title }),
              h.span.class("card-title").children(album.title),
              h.small(`${album.year ?? ""} · ${album.trackCount} pistes`),
            ),
        ),
      ),
    );
  },
});

export const ArtistDetailPage = ArtistDetailPageNoDeps.pipe(
  Component.provide(Layer.merge(GetArtist.layer, ListArtistAlbums.layer)),
);
