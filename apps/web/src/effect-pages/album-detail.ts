import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Track as ApiTrack } from "@sonar/api-client";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";
import { DownloadButton } from "./download-button.ts";
import { TagEditor } from "./tag-editor.ts";

const artistRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  role: Schema.optional(Schema.NullOr(Schema.String)),
});

const TrackSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  albumId: Schema.String,
  albumTitle: Schema.String,
  coverId: Schema.NullOr(Schema.String),
  artists: Schema.Array(artistRef),
  trackNo: Schema.NullOr(Schema.Number),
  discNo: Schema.NullOr(Schema.Number),
  durationMs: Schema.Number,
  addedAt: Schema.String,
  releaseDate: Schema.NullOr(Schema.String),
  isrc: Schema.NullOr(Schema.String),
  mbid: Schema.NullOr(Schema.String),
  path: Schema.String,
  format: Schema.String,
  bitRate: Schema.NullOr(Schema.Number),
  sampleRate: Schema.NullOr(Schema.Number),
  channels: Schema.NullOr(Schema.Number),
  sizeBytes: Schema.Number,
  explicit: Schema.Boolean,
  playCount: Schema.Number,
  lastPlayedAt: Schema.NullOr(Schema.String),
  version: Schema.optional(Schema.NullOr(Schema.String)),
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
  tracks: Schema.Array(TrackSchema),
});

const AssertionViewSchema = Schema.Struct({
  tag: Schema.Struct({ id: Schema.String, facet: Schema.String, name: Schema.String }),
  source: Schema.String,
  inherited: Schema.Boolean,
  via: Schema.NullOr(Schema.Struct({ type: Schema.String, id: Schema.String })),
});

const AlbumTagsSchema = Schema.Struct({ items: Schema.Array(AssertionViewSchema) });

const describeArtists = (sources: ReadonlyArray<{ readonly name: string }>): string =>
  sources.map((source) => source.name).join(" · ");

const secondsOf = (milliseconds: number): string => `${Math.round(milliseconds / 1000)}s`;

const coverUrl = (coverId: string): string => api.urls.cover("album", coverId);

const Cover = <Msg>(
  h: Html.H<Msg>,
  props: { readonly coverId: string | null; readonly alt: string },
) =>
  props.coverId === null
    ? h.div.class("cover", "placeholder").attr("aria-hidden", "true").children("♪")
    : h.img.class("cover").attrs({ src: coverUrl(props.coverId), alt: props.alt, loading: "lazy" });

export class GetAlbum extends Query.Service<GetAlbum>()("catalogue/GetAlbum", {
  args: { id: Schema.String },
  success: AlbumDetailSchema,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.promise(() => api.library.album(id)).pipe(Effect.orDie),
  );
}

export class ListAlbumTags extends Query.Service<ListAlbumTags>()("catalogue/ListAlbumTags", {
  args: { albumId: Schema.String },
  success: AlbumTagsSchema,
  staleTime: "15 seconds",
}) {
  static readonly layer = this.toLayer(({ albumId }) =>
    Effect.promise(() => api.tags.forAlbum(albumId, false)).pipe(Effect.orDie),
  );
}

export const AlbumDetailPageMessage = UiSchema.TaggedEnum({
  LoadedAlbum: {},
  ClickedPlay: { index: Schema.Number },
  StartedPlayback: {},
  ClickedTrackTags: { trackId: Schema.String },
  ClickedCloseTrackTags: {},
});

export const AlbumDetailPageModel = Schema.Struct({
  message: Schema.String,
  taggedTrack: Schema.String,
});

export const AlbumDetailPageProps = Schema.Struct({ albumId: Schema.String });

export const PlayAlbumQueue = Command.make(
  "catalogue/PlayAlbumQueue",
  { args: { tracks: Schema.Array(Schema.Unknown), start: Schema.Number } },
  ({ tracks, start }) =>
    Effect.sync(() => {
      playQueue(
        Schema.decodeUnknownSync(Schema.Array(TrackSchema))(tracks) as ReadonlyArray<ApiTrack>,
        start,
      );
      return AlbumDetailPageMessage.StartedPlayback();
    }),
);

const AlbumDetailPageNoDeps = Html.component({
  name: "AlbumDetailPage",
  restore: false,
  props: AlbumDetailPageProps,
  model: AlbumDetailPageModel,
  message: AlbumDetailPageMessage,
  queries: {
    album: { query: GetAlbum, args: ({ props }) => ({ id: props.albumId }) },
    tags: { query: ListAlbumTags, args: ({ props }) => ({ albumId: props.albumId }) },
  },
}).make({
  init: () => ({ message: "", taggedTrack: "" }),
  update: {
    LoadedAlbum: ($) => $.model,
    ClickedPlay: ($, { index }) => {
      if (!AsyncResult.isSuccess($.queries.album)) return $.model;
      const tracks = $.queries.album.value.tracks;
      return $.run(PlayAlbumQueue.make({ tracks: [...tracks], start: index }));
    },
    StartedPlayback: ($) => $.model,
    ClickedTrackTags: ($, { trackId }) => $.evolve({ taggedTrack: trackId }),
    ClickedCloseTrackTags: ($) => $.evolve({ taggedTrack: "" }),
  },
  view: (h, model) => {
    const album = h.queries.album;
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value.items : [];
    if (AsyncResult.isFailure(album)) {
      return h.section(h.p.class("muted").children("Album introuvable ou session expirée."));
    }
    if (!AsyncResult.isSuccess(album)) {
      return h.section(h.p.class("muted").children("Chargement…"));
    }
    const detail = album.value;
    return h.section(
      h.header.class("detail").children(
        Cover(h, { coverId: detail.coverId, alt: detail.title }),
        h.div(
          h.h1(detail.title),
          h.p
            .class("sub")
            .children(
              `${describeArtists(detail.artists)}${detail.year === null ? "" : ` · ${detail.year}`} · ${detail.trackCount} pistes`,
            ),
          h.div.class("tags").children(
            tags.map((view) =>
              h.span
                .class("chip")
                .attr("data-kind", view.tag.facet === "contexte" ? "ctx" : "gen")
                .children(view.tag.name, view.inherited && " · hérité"),
            ),
          ),
        ),
      ),
      h.div.class("panel", "tag-panel").children(
        h.h2("Tags de l'album"),
        TagEditor(h, {
          key: detail.id,
          props: { target: { type: "album" as const, id: detail.id } },
        }),
      ),
      h.div.class("panel").children(
        detail.tracks.map((track, position) =>
          h.div.class("row").children(
            h.button
              .attr("type", "button")
              .class("play")
              .attr("aria-label", `Lire ${track.title}`)
              .on("click", AlbumDetailPageMessage.ClickedPlay({ index: position }))
              .children("▶"),
            h.span.class("mono", "muted").children(String(track.trackNo ?? position + 1)),
            h.div
              .class("title")
              .children(h.span(track.title), h.small(describeArtists(track.artists))),
            h.button
              .attr("type", "button")
              .class("link")
              .on("click", AlbumDetailPageMessage.ClickedTrackTags({ trackId: track.id }))
              .children("Tags"),
            DownloadButton(h, { key: track.id, props: { track } }),
            h.span.class("mono", "muted").children(secondsOf(track.durationMs)),
          ),
        ),
      ),
      model.taggedTrack.length > 0 &&
        h.div.class("panel", "tag-panel").children(
          h.h2("Tags de la piste"),
          TagEditor(h, {
            key: model.taggedTrack,
            props: { target: { type: "track" as const, id: model.taggedTrack } },
          }),
        ),
    );
  },
});

export const AlbumDetailPage = AlbumDetailPageNoDeps.pipe(
  Component.provide(Layer.merge(GetAlbum.layer, ListAlbumTags.layer)),
);
