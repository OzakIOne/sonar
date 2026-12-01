import { Command, Component, Head, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration } from "../lib/format.ts";
import { ShowToast } from "../lib/toast.ts";
import { AlbumTile } from "./album-tile.ts";
import { CoverArt } from "./cover-art.ts";
import { LoadError } from "./page-kit.ts";
import { PlayAlbum } from "./play-album.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";
import { TagEditor, trackTagsInvalidation } from "./tag-editor.ts";
import { CollectionActions, TrackList } from "./track-list.ts";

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

const decodeWith =
  <Decoded extends Schema.Top>(schema: Decoded) =>
  (value: unknown) =>
    Schema.decodeUnknownEffect(schema)(value).pipe(
      Effect.mapError(
        (issue) => new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 }),
      ),
    );

class GetArtist extends Query.Service<GetArtist>()("catalogue/GetArtist", {
  args: { id: Schema.String },
  success: ArtistSchema,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    fetchFailure(() => api.library.artist(id)).pipe(Effect.flatMap(decodeWith(ArtistSchema))),
  );
}

class ListArtistAlbums extends Query.Service<ListArtistAlbums>()("catalogue/ListArtistAlbums", {
  args: { artistId: Schema.String, limit: Schema.Number, sort: Schema.String },
  success: Schema.Struct({ items: Schema.Array(AlbumSchema) }),
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ artistId, limit, sort }) =>
    fetchFailure(() => api.library.albums({ artistId, limit, sort })).pipe(
      Effect.flatMap((page) => decodeWith(Schema.Array(AlbumSchema))(page.items)),
      Effect.map((items) => ({ items })),
    ),
  );
}

class ListArtistTracks extends Query.Service<ListArtistTracks>()("catalogue/ListArtistTracks", {
  args: { artistId: Schema.String, limit: Schema.Number, sort: Schema.String },
  success: Schema.Struct({ items: Schema.Array(Track) }),
  error: ApiFailure,
  staleTime: "30 seconds",
  tags: [trackTagsInvalidation],
}) {
  static readonly layer = this.toLayer(({ artistId, limit, sort }) =>
    fetchFailure(() => api.library.tracks({ artistId, limit, sort })).pipe(
      Effect.flatMap((page) => decodeWith(Schema.Array(Track))(page.items)),
      Effect.map((items) => ({ items })),
    ),
  );
}

class RetryArtistTracks extends Command.Service<RetryArtistTracks>()(
  "catalogue/RetryArtistTracks",
  {
    args: { artistId: Schema.String },
    invalidates: ({ artistId }) => [
      ListArtistTracks.entry({ artistId, limit: 200, sort: "-playCount" }),
    ],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const ArtistDetailPageMessage = UiSchema.TaggedEnum({
  ClickedRetryTracks: {},
  ClickedPlayAlbum: { albumId: Schema.String, title: Schema.String },
  FailedPlayAlbum: { title: Schema.String },
});

const ArtistDetailPageModel = Schema.Struct({});

const ArtistDetailPageProps = Schema.Struct({ artistId: Schema.String });

const skeletonRows = <Msg>(h: Html.H<Msg>) =>
  h.div
    .class("skeleton-list")
    .attr("aria-hidden", "true")
    .children(Array.from({ length: 6 }, () => h.div.class("skeleton", "skeleton-row")));

const loadingView = <Msg>(h: Html.H<Msg>) =>
  h.section
    .class("detail-page")
    .attr("aria-busy", "true")
    .children(
      h.div
        .class("page-head", "detail-head")
        .children(
          h.div.class("skeleton", "detail-cover-skeleton", "cover--circle"),
          h.div
            .class("detail-head-body")
            .children(
              h.div.class("skeleton", "skeleton-text", "detail-title-skeleton"),
              h.div.class("skeleton", "skeleton-text", "detail-meta-skeleton"),
            ),
        ),
      skeletonRows(h),
    );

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
    tracks: {
      query: ListArtistTracks,
      args: ({ props }) => ({ artistId: props.artistId, limit: 200, sort: "-playCount" }),
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetryTracks: ($) => $.run(RetryArtistTracks.make({ artistId: $.props.artistId })),
    ClickedPlayAlbum: ($, { albumId, title }) =>
      $.run(
        PlayAlbum.make({ albumId }).pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: () => ArtistDetailPageMessage.FailedPlayAlbum({ title }),
          }),
        ),
      ),
    FailedPlayAlbum: ($, { title }) =>
      $.run(ShowToast.make({ message: t("albums.playFailed", { title }), tone: "danger" })),
  },
  head: ({ queries }) =>
    AsyncResult.isSuccess(queries.artist)
      ? [Head.title(`${queries.artist.value.name} · sonar`)]
      : [],
  view: (h) => {
    const artist = h.queries.artist;
    if (AsyncResult.isFailure(artist)) {
      return h.section
        .class("detail-page")
        .children(
          h.div
            .class("empty-state")
            .children(
              h.strong(t("library.artist.notFound")),
              h.a
                .attr("href", "/artists")
                .class("btn", "btn-secondary")
                .children(t("library.artist.back")),
            ),
        );
    }
    if (!AsyncResult.isSuccess(artist)) {
      return loadingView(h);
    }
    const detail = artist.value;
    const albums = AsyncResult.isSuccess(h.queries.albums) ? h.queries.albums.value.items : [];
    const tracksResult = h.queries.tracks;
    const tracks = AsyncResult.isSuccess(tracksResult) ? tracksResult.value.items : [];
    const totalDurationSec =
      tracks.length > 0 ? tracks.reduce((sum, track) => sum + track.durationMs, 0) / 1000 : 0;
    const metaParts = [
      detail.albumCount > 0 ? countLabel({ count: detail.albumCount, noun: "albums" }) : undefined,
      countLabel({ count: detail.trackCount, noun: "tracks" }),
      totalDurationSec > 0 ? formatTotalDuration(totalDurationSec) : undefined,
    ].filter((part): part is string => part !== undefined);

    return h.section.class("detail-page").children(
      h.header.class("page-head", "detail-head").children(
        CoverArt(h, {
          kind: "artist",
          id: detail.id,
          coverId: detail.imageId,
          title: detail.name,
          size: "lg",
          shape: "round",
          alt: detail.name,
        }),
        h.div.class("detail-head-body").children(
          h.h1.class("detail-title").children(detail.name),
          h.p.class("detail-meta").children(metaParts.join(" · ")),
          CollectionActions(h, {
            key: `artist-actions-${detail.id}`,
            props: { tracks: [...tracks] },
          }),
        ),
      ),
      h.h2(t("library.artist.tracks")),
      AsyncResult.isFailure(tracksResult)
        ? LoadError(h, {
            message: t("library.error"),
            retry: ArtistDetailPageMessage.ClickedRetryTracks(),
          })
        : !AsyncResult.isSuccess(tracksResult)
          ? skeletonRows(h)
          : tracks.length === 0
            ? h.div.class("empty-state").children(h.p(t("library.artist.empty")))
            : TrackList(h, {
                key: `artist-tracks-${detail.id}`,
                props: { tracks: [...tracks], label: detail.name, showAlbum: true },
              }),
      albums.length > 0 && [
        h.h2(t("library.artist.albums")),
        h.div.class("grid album-grid").children(
          albums.map((album) => {
            const meta = [
              album.year !== null ? String(album.year) : undefined,
              countLabel({ count: album.trackCount, noun: "tracks" }),
            ]
              .filter((part): part is string => part !== undefined)
              .join(" · ");
            return AlbumTile(h, {
              album,
              meta,
              onPlay: ArtistDetailPageMessage.ClickedPlayAlbum({
                albumId: album.id,
                title: album.title,
              }),
            });
          }),
        ),
      ],
      h.section.class("panel", "tag-panel").children(
        h.h2.class("tag-panel-title").children(t("library.artist.tags")),
        TagEditor(h, {
          key: `artist-tags-${detail.id}`,
          props: { target: { type: "artist" as const, id: detail.id } },
        }),
      ),
    );
  },
});

export const ArtistDetailPage = ArtistDetailPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      GetArtist.layer,
      ListArtistAlbums.layer,
      ListArtistTracks.layer,
      RetryArtistTracks.layer,
      PlayAlbum.layer,
    ),
  ),
);
