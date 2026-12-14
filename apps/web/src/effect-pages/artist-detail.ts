import { Command, Component, Head, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration, plural } from "../lib/format.ts";
import { ShowToast } from "../lib/toast.ts";
import { AlbumTile, artistHref } from "./album-tile.ts";
import { CoverArt } from "./cover-art.ts";
import { LoadError } from "./page-kit.ts";
import { PlayAlbum } from "./play-album.ts";
import { artistFollowsInvalidation } from "./releases.ts";
import { ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import { Album, ArtistOverview, LidarrFollowSync, RelatedArtist, Track } from "./schemas.ts";
import { TagEditor, trackTagsInvalidation } from "./tag-editor.ts";
import { CollectionActions, TrackList } from "./track-list.ts";

const t = createTranslator("fr");

class GetArtistOverview extends Query.Service<GetArtistOverview>()("catalogue/GetArtistOverview", {
  args: { id: Schema.String },
  success: ArtistOverview,
  error: ApiFailure,
  staleTime: "30 seconds",
  tags: [trackTagsInvalidation],
}) {
  static readonly layer = this.toLayer(({ id }) =>
    fetchFailure(() => api.library.artistOverview(id)).pipe(
      Effect.flatMap(decodeInto(ArtistOverview)),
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
      Effect.flatMap((page) => decodeInto(Schema.Array(Track))(page.items)),
      Effect.map((items) => ({ items })),
    ),
  );
}

const tracksArgs = (artistId: string) => ({ artistId, limit: 200, sort: "-playCount" });

class RetryArtist extends Command.Service<RetryArtist>()("catalogue/RetryArtist", {
  args: { artistId: Schema.String },
  invalidates: ({ artistId }) => [
    GetArtistOverview.entry({ id: artistId }),
    ListArtistTracks.entry(tracksArgs(artistId)),
  ],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export const ArtistDetailPageMessage = UiSchema.TaggedEnum({
  ClickedRetry: {},
  ClickedPlayAlbum: { albumId: Schema.String, title: Schema.String },
  FailedPlayAlbum: { title: Schema.String },
  ClickedFollow: { follow: Schema.Boolean, name: Schema.String },
  SettledFollow: {
    name: Schema.String,
    notice: Schema.Literals(["none", "lidarrPending", "lidarrAmbiguous"]),
  },
  FailedFollow: { name: Schema.String },
});

const followNotice = (lidarr: typeof LidarrFollowSync.Type) => {
  if (lidarr === "unavailable" || lidarr === "not_found") return "lidarrPending" as const;
  if (lidarr === "ambiguous") return "lidarrAmbiguous" as const;
  return "none" as const;
};

export class ToggleFollow extends Command.Service<ToggleFollow>()("catalogue/ToggleFollow", {
  args: { artistId: Schema.String, follow: Schema.Boolean, name: Schema.String },
  success: ArtistDetailPageMessage,
  mode: "switch",
  invalidates: ({ artistId }) => [
    GetArtistOverview.entry({ id: artistId }),
    artistFollowsInvalidation,
  ],
}) {
  static readonly layer = this.toLayer(({ artistId, follow, name }) => {
    const request = follow
      ? fetchFailure(() => api.library.follow(artistId)).pipe(
          Effect.map((result) => followNotice(result.lidarr)),
        )
      : fetchFailure(() => api.library.unfollow(artistId)).pipe(Effect.as(followNotice("tracked")));
    return request.pipe(
      Effect.match({
        onSuccess: (notice) => ArtistDetailPageMessage.SettledFollow({ name, notice }),
        onFailure: () => ArtistDetailPageMessage.FailedFollow({ name }),
      }),
    );
  });
}

const ArtistDetailPageModel = Schema.Struct({ followBusy: Schema.Boolean });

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

const relatedReason = (artist: typeof RelatedArtist.Type): string =>
  [
    artist.sharedTagCount > 0
      ? plural({
          count: artist.sharedTagCount,
          one: "library.artist.relatedTags.one",
          other: "library.artist.relatedTags.other",
        })
      : undefined,
    artist.coListenDays > 0
      ? plural({
          count: artist.coListenDays,
          one: "library.artist.relatedDays.one",
          other: "library.artist.relatedDays.other",
        })
      : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");

const ArtistDetailPageNoDeps = Html.component({
  name: "ArtistDetailPage",
  restore: (model) => ({ ...model, followBusy: false }),
  props: ArtistDetailPageProps,
  model: ArtistDetailPageModel,
  message: ArtistDetailPageMessage,
  queries: {
    overview: { query: GetArtistOverview, args: ({ props }) => ({ id: props.artistId }) },
    tracks: { query: ListArtistTracks, args: ({ props }) => tracksArgs(props.artistId) },
  },
}).make({
  init: () => ({ followBusy: false }),
  update: {
    ClickedRetry: ($) => $.run(RetryArtist.make({ artistId: $.props.artistId })),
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
    ClickedFollow: ($, { follow, name }) =>
      $.model.followBusy
        ? $.model
        : $.evolve({ followBusy: true }).run(
            ToggleFollow.make({ artistId: $.props.artistId, follow, name }),
          ),
    SettledFollow: ($, { name, notice }) =>
      notice === "none"
        ? $.evolve({ followBusy: false })
        : $.evolve({ followBusy: false }).run(
            ShowToast.make({
              message:
                notice === "lidarrAmbiguous"
                  ? t("library.artist.followedLidarrAmbiguous", { name })
                  : t("library.artist.followedLidarrPending", { name }),
              tone: "neutral",
            }),
          ),
    FailedFollow: ($, { name }) =>
      $.evolve({ followBusy: false }).run(
        ShowToast.make({ message: t("library.artist.followFailed", { name }), tone: "danger" }),
      ),
  },
  head: ({ queries }) =>
    AsyncResult.isSuccess(queries.overview)
      ? [Head.title(`${queries.overview.value.artist.name} · sonar`)]
      : [],
  view: (h, model) => {
    const overview = h.queries.overview;
    if (AsyncResult.isFailure(overview)) {
      const failure = Option.getOrUndefined(AsyncResult.error(overview));
      if (failure !== undefined && failure.status !== 404) {
        return h.section.class("detail-page").children(
          LoadError(h, {
            message: t("library.artist.error"),
            retry: ArtistDetailPageMessage.ClickedRetry(),
          }),
        );
      }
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
    if (!AsyncResult.isSuccess(overview)) {
      return loadingView(h);
    }
    const detail = overview.value;
    const artist = detail.artist;
    const tracksResult = h.queries.tracks;
    const tracks = AsyncResult.isSuccess(tracksResult) ? tracksResult.value.items : [];
    const metaParts = [
      detail.stats.albumCount > 0
        ? countLabel({ count: detail.stats.albumCount, noun: "albums" })
        : undefined,
      countLabel({ count: detail.stats.trackCount, noun: "tracks" }),
      detail.stats.durationMs > 0 ? formatTotalDuration(detail.stats.durationMs / 1000) : undefined,
      detail.stats.playCount > 0
        ? plural({
            count: detail.stats.playCount,
            one: "library.artist.plays.one",
            other: "library.artist.plays.other",
          })
        : undefined,
    ].filter((part) => part !== undefined);

    const albumGrid = (title: string, albums: ReadonlyArray<typeof Album.Type>) =>
      albums.length > 0 && [
        h.h2(title),
        h.div.class("grid album-grid").children(
          albums.map((album) =>
            AlbumTile(h, {
              album,
              meta: [
                album.year !== null ? String(album.year) : undefined,
                countLabel({ count: album.trackCount, noun: "tracks" }),
              ]
                .filter((part) => part !== undefined)
                .join(" · "),
              onPlay: ArtistDetailPageMessage.ClickedPlayAlbum({
                albumId: album.id,
                title: album.title,
              }),
            }),
          ),
        ),
      ];

    const trackSection =
      detail.topTracks.length > 0
        ? [
            h.h2(t("library.artist.topTracks")),
            TrackList(h, {
              key: `artist-top-${artist.id}`,
              props: { tracks: [...detail.topTracks], label: artist.name, showAlbum: true },
            }),
          ]
        : [
            h.h2(t("library.artist.tracks")),
            AsyncResult.isFailure(tracksResult)
              ? LoadError(h, {
                  message: t("library.error"),
                  retry: ArtistDetailPageMessage.ClickedRetry(),
                })
              : !AsyncResult.isSuccess(tracksResult)
                ? skeletonRows(h)
                : tracks.length === 0
                  ? h.div.class("empty-state").children(h.p(t("library.artist.empty")))
                  : TrackList(h, {
                      key: `artist-tracks-${artist.id}`,
                      props: { tracks: [...tracks], label: artist.name, showAlbum: true },
                    }),
          ];

    return h.section.class("detail-page").children(
      h.header.class("page-head", "detail-head").children(
        CoverArt(h, {
          kind: "artist",
          id: artist.id,
          coverId: artist.imageId,
          title: artist.name,
          size: "lg",
          shape: "round",
          alt: artist.name,
          priority: "high",
        }),
        h.div.class("detail-head-body").children(
          h.h1.class("detail-title").children(artist.name),
          h.p.class("detail-meta").children(metaParts.join(" · ")),
          h.div.class("detail-actions").children(
            CollectionActions(h, {
              key: `artist-actions-${artist.id}`,
              props: { tracks: [...tracks], artistId: artist.id },
            }),
            h.button
              .attr("type", "button")
              .class("btn", detail.followed ? "btn-secondary" : "btn-primary")
              .attr("aria-pressed", detail.followed ? "true" : "false")
              .disabled(model.followBusy)
              .on(
                "click",
                ArtistDetailPageMessage.ClickedFollow({
                  follow: !detail.followed,
                  name: artist.name,
                }),
              )
              .children(t("library.artist.follow")),
          ),
        ),
      ),
      trackSection,
      albumGrid(t("library.artist.albums"), detail.discography.albums),
      albumGrid(t("library.artist.singles"), detail.discography.singlesAndEps),
      albumGrid(t("library.artist.compilations"), detail.discography.compilations),
      albumGrid(t("library.artist.appearsOn"), detail.discography.appearsOn),
      detail.relatedArtists.length > 0 &&
        h.section
          .class("related-artists")
          .children(
            h.h2(t("library.artist.related")),
            h.ul
              .class("related-artist-list")
              .children(
                detail.relatedArtists.map((related) =>
                  h.li
                    .key(related.id)
                    .children(
                      h.a
                        .attr("href", artistHref(related.id))
                        .children(
                          h.span(related.name),
                          h.small.class("muted").children(relatedReason(related)),
                        ),
                    ),
                ),
              ),
          ),
      h.section.class("panel", "tag-panel").children(
        h.h2.class("tag-panel-title").children(t("library.artist.tags")),
        TagEditor(h, {
          key: `artist-tags-${artist.id}`,
          props: { target: { type: "artist" as const, id: artist.id } },
        }),
      ),
    );
  },
});

export const ArtistDetailPage = ArtistDetailPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      GetArtistOverview.layer,
      ListArtistTracks.layer,
      RetryArtist.layer,
      ToggleFollow.layer,
      PlayAlbum.layer,
    ),
  ),
);
