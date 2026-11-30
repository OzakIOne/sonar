import { Component, Head, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration } from "../lib/format.ts";
import { CoverArt } from "./cover-art.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";
import { TagEditor, trackTagsInvalidation } from "./tag-editor.ts";
import { artistHref, CollectionActions, TrackList } from "./track-list.ts";

const t = createTranslator("fr");

const artistRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  role: Schema.optional(Schema.NullOr(Schema.String)),
});

const AlbumDetailSchema = Schema.Struct({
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
  tracks: Schema.Array(Track),
});

type AlbumDetail = typeof AlbumDetailSchema.Type;

const decodeAlbum = (value: unknown) =>
  Schema.decodeUnknownEffect(AlbumDetailSchema)(value).pipe(
    Effect.mapError(
      (issue) => new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 }),
    ),
  );

export class GetAlbum extends Query.Service<GetAlbum>()("catalogue/GetAlbum", {
  args: { id: Schema.String },
  success: AlbumDetailSchema,
  error: ApiFailure,
  staleTime: "30 seconds",
  tags: [trackTagsInvalidation],
}) {
  static readonly layer = this.toLayer(({ id }) =>
    fetchFailure(() => api.library.album(id)).pipe(Effect.flatMap(decodeAlbum)),
  );
}

export const AlbumDetailPageMessage = UiSchema.TaggedEnum({
  LoadedAlbum: {},
});

export const AlbumDetailPageModel = Schema.Struct({});

export const AlbumDetailPageProps = Schema.Struct({ albumId: Schema.String });

const pageTitleOf = (detail: AlbumDetail): string => {
  const artists = detail.artists.map((artist) => artist.name).join(", ");
  return artists.length > 0 ? `${detail.title} — ${artists} · sonar` : `${detail.title} · sonar`;
};

const loadingView = <Msg>(h: Html.H<Msg>) =>
  h.section
    .class("detail-page")
    .attr("aria-busy", "true")
    .children(
      h.div
        .class("page-head", "detail-head")
        .children(
          h.div.class("skeleton", "detail-cover-skeleton"),
          h.div
            .class("detail-head-body")
            .children(
              h.div.class("skeleton", "skeleton-text", "detail-title-skeleton"),
              h.div.class("skeleton", "skeleton-text", "detail-meta-skeleton"),
            ),
        ),
      h.div
        .class("skeleton-list")
        .attr("aria-hidden", "true")
        .children(Array.from({ length: 6 }, () => h.div.class("skeleton", "skeleton-row"))),
    );

const AlbumDetailPageNoDeps = Html.component({
  name: "AlbumDetailPage",
  restore: false,
  props: AlbumDetailPageProps,
  model: AlbumDetailPageModel,
  message: AlbumDetailPageMessage,
  queries: {
    album: { query: GetAlbum, args: ({ props }) => ({ id: props.albumId }) },
  },
}).make({
  init: () => ({}),
  update: {
    LoadedAlbum: ($) => $.model,
  },
  head: ({ queries }) =>
    AsyncResult.isSuccess(queries.album) ? [Head.title(pageTitleOf(queries.album.value))] : [],
  view: (h) => {
    const album = h.queries.album;
    if (AsyncResult.isFailure(album)) {
      return h.section
        .class("detail-page")
        .children(
          h.div
            .class("empty-state")
            .children(
              h.strong(t("library.album.notFound")),
              h.a
                .attr("href", "/albums")
                .class("btn", "btn-secondary")
                .children(t("library.album.back")),
            ),
        );
    }
    if (!AsyncResult.isSuccess(album)) {
      return loadingView(h);
    }
    const detail = album.value;
    const firstArtist = detail.artists[0];
    const metaParts = [
      detail.year !== null ? String(detail.year) : undefined,
      countLabel({ count: detail.trackCount, noun: "tracks" }),
      detail.durationMs > 0 ? formatTotalDuration(detail.durationMs / 1000) : undefined,
    ].filter((part): part is string => part !== undefined);

    return h.section.class("detail-page").children(
      h.header.class("page-head", "detail-head").children(
        CoverArt(h, {
          kind: "album",
          id: detail.id,
          coverId: detail.coverId,
          title: detail.title,
          size: "lg",
          alt: detail.title,
        }),
        h.div.class("detail-head-body").children(
          h.h1.class("detail-title").children(detail.title),
          h.p.class("detail-meta").children(
            detail.artists.flatMap((artist, index) => [
              index > 0 && ", ",
              h.a.attr("href", artistHref(artist.id)).children(artist.name),
            ]),
            detail.artists.length > 0 && metaParts.length > 0 && " · ",
            metaParts.join(" · "),
          ),
          CollectionActions(h, {
            key: `album-actions-${detail.id}`,
            props: {
              tracks: [...detail.tracks],
              ...(firstArtist !== undefined ? { artistId: firstArtist.id } : {}),
            },
          }),
        ),
      ),
      detail.tracks.length === 0
        ? h.div.class("empty-state").children(h.p(t("library.album.empty")))
        : TrackList(h, {
            key: `album-tracks-${detail.id}`,
            props: { tracks: [...detail.tracks], label: detail.title, showAlbum: false },
          }),
      h.section.class("panel", "tag-panel").children(
        h.h2.class("tag-panel-title").children(t("library.album.tags")),
        TagEditor(h, {
          key: `album-tags-${detail.id}`,
          props: { target: { type: "album" as const, id: detail.id } },
        }),
      ),
    );
  },
});

export const AlbumDetailPage = AlbumDetailPageNoDeps.pipe(Component.provide(GetAlbum.layer));
