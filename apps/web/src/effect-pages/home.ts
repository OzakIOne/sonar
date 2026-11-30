import { Command, Component, Query, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { AppRoute } from "../app-route.ts";
import { playQueue } from "../lib/player.ts";
import {
  ApiFailure,
  FacetTags,
  LatestTracks,
  LibraryStats,
  NamedArtists,
  RecentAlbums,
  RecentPlaylists,
  TracksForTag,
  fetchFailure,
  homeLayer,
} from "./queries.ts";
import * as contract from "./schemas.ts";

type TrackEntity = typeof contract.Track.Type;

const { Album, Artist, Playlist } = contract;

const t = createTranslator("fr");

const FEATURED_LIMIT = 8;
const MOOD_LIMIT = 10;
const SHELF_LIMIT = 6;

type AlbumData = typeof Album.Type;
type ArtistData = typeof Artist.Type;
type PlaylistData = typeof Playlist.Type;
type TrackData = TrackEntity;
type TagData = Schema.Schema.Type<typeof FacetTags.success>["items"][number];

const isMood = (tag: TagData): boolean => tag.facet === "contexte" || tag.facet === "mood";

export const HomePageMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String },
  SubmittedSearch: {},
  ClickedPlayTrack: { trackId: Schema.String, shelfId: Schema.optionalKey(Schema.String) },
});

const PlayTrack = Command.make(
  "PlayHomeTrack",
  { args: { tracks: Schema.Array(contract.Track), trackId: Schema.String } },
  ({ tracks, trackId }) =>
    Effect.sync(() => {
      const start = tracks.findIndex((track) => track.id === trackId);
      if (start >= 0) playQueue(tracks, start);
      return Component.noop;
    }),
);

const fetchPlayedTracks = async (): Promise<typeof contract.TrackList.Type> => {
  const plays = await api.scrobbles.list({ limit: 40 });
  const ids: Array<string> = [];
  for (const play of plays.items) {
    if (!ids.includes(play.trackId)) ids.push(play.trackId);
    if (ids.length >= FEATURED_LIMIT) break;
  }
  const tracks = await Promise.all(ids.map((id) => api.library.track(id).catch(() => null)));
  const found: Array<TrackData> = [];
  for (const track of tracks) {
    if (track !== null) found.push(track);
  }
  return { items: found };
};

class PlayedTracks extends Query.Service<PlayedTracks>()("sonar/PlayedTracks", {
  args: {},
  success: contract.TrackList,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(() => fetchFailure(fetchPlayedTracks));
}

const HomePageDef = Html.component({
  name: "HomePage",
  model: Schema.Struct({
    query: Schema.String,
  }),
  message: HomePageMessage,
  restore: false,
  queries: {
    stats: { query: LibraryStats, args: () => ({}) },
    albums: { query: RecentAlbums, args: () => ({}) },
    artists: { query: NamedArtists, args: () => ({}) },
    playlists: { query: RecentPlaylists, args: () => ({}) },
    tags: { query: FacetTags, args: () => ({}) },
    shelfTracks: {
      queryMany: TracksForTag,
      args: ({ queries }) =>
        AsyncResult.isSuccess(queries.tags)
          ? queries.tags.value.items
              .filter(isMood)
              .slice(0, SHELF_LIMIT)
              .map((tag) => ({ tagId: tag.id }))
          : [],
    },
    latest: { query: LatestTracks, args: () => ({}) },
    played: { query: PlayedTracks, args: () => ({}) },
  },
});

const failureOf = (result: AsyncResult.AsyncResult<unknown, ApiFailure>): ApiFailure | undefined =>
  AsyncResult.isFailure(result) ? Option.getOrUndefined(AsyncResult.error(result)) : undefined;

const featuredOf = (
  played: AsyncResult.AsyncResult<typeof contract.TrackList.Type, unknown>,
  latest: AsyncResult.AsyncResult<typeof contract.TrackList.Type, unknown>,
): ReadonlyArray<TrackData> => {
  if (AsyncResult.isSuccess(played) && played.value.items.length > 0) {
    return played.value.items.slice(0, FEATURED_LIMIT);
  }
  return AsyncResult.isSuccess(latest) ? latest.value.items.slice(0, FEATURED_LIMIT) : [];
};

const HomePageNoDeps = HomePageDef.make({
  init: () => ({ query: "" }),
  update: {
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    SubmittedSearch: ($) => {
      const query = $.model.query.trim();
      const route =
        query.length === 0 ? AppRoute.Library() : AppRoute.Library({ search: { q: query } });
      return $.run(Router.push(AppRoute, route).pipe(Command.asNoop));
    },
    ClickedPlayTrack: ($, { trackId, shelfId }) =>
      $.run(
        PlayTrack.make({
          tracks:
            shelfId === undefined
              ? featuredOf($.queries.played, $.queries.latest)
              : shelfTracksOf($.queries.shelfTracks, shelfId),
          trackId,
        }),
      ),
  },
  view: (h, model) => {
    const stats = h.queries.stats;
    const albums = h.queries.albums;
    const playlists = h.queries.playlists;
    const artists = h.queries.artists;
    const tags = h.queries.tags;
    const failed = failureOf(stats) ?? failureOf(albums);
    const signedOut = failed?.status === 401;
    const ready = AsyncResult.isSuccess(stats) && AsyncResult.isSuccess(albums) && !signedOut;
    const tagItems = AsyncResult.isSuccess(tags) ? tags.value.items : [];
    const moods = tagItems.filter(isMood).slice(0, MOOD_LIMIT);
    const shelves = tagItems.filter(isMood).slice(0, SHELF_LIMIT);
    const played = h.queries.played;
    const tracks = featuredOf(played, h.queries.latest);
    return h.section(
      h.header.class("home-hero").children(
        h.h1("Accueil"),
        h.p
          .class("sub")
          .children(
            `${AsyncResult.isSuccess(stats) ? stats.value.tracks : 0} pistes dans la bibliothèque · ${
              AsyncResult.isSuccess(albums) ? albums.value.items.length : 0
            } albums récents · ${AsyncResult.isSuccess(playlists) ? playlists.value.items.length : 0} playlists`,
          ),
        ready
          ? h.form
              .class("home-search")
              .attr("role", "search")
              .on("submit", HomePageMessage.SubmittedSearch())
              .children(
                h.label
                  .class("home-search-label")
                  .attr("for", "home-search-input")
                  .children(t("nav.search")),
                h.input
                  .class("input input-lg")
                  .attrs({
                    "data-slot": "input",
                    id: "home-search-input",
                    name: "q",
                    type: "search",
                    placeholder: t("search.placeholder"),
                  })
                  .value(model.query)
                  .on("input", ({ value }) => HomePageMessage.UpdatedQuery({ query: value })),
                h.button
                  .class("btn btn-primary btn-lg")
                  .attrs({ "data-slot": "button", "data-variant": "default", type: "submit" })
                  .children("Chercher"),
              )
          : false,
      ),
      !ready && failed === undefined && !signedOut
        ? h.p.class("muted").children(t("player.loading"))
        : false,
      signedOut
        ? h.div
            .class("ui-card")
            .attrs({ "data-slot": "card" })
            .children(
              h.div
                .class("ui-card-content")
                .attrs({ "data-slot": "card-content" })
                .children(
                  h.p(`${t("auth.signIn")} pour afficher ton accueil.`),
                  h.a
                    .class("btn btn-primary inline")
                    .attr("href", "/login")
                    .children(t("auth.signIn")),
                ),
            )
        : false,
      failed !== undefined && !signedOut
        ? h.p
            .class("error")
            .children(t("error.generic", { code: `${failed.code} — ${failed.detail}` }))
        : false,
      ready
        ? h.div.class("home-sections").children(
            moods.length > 0
              ? h.section
                  .class("home-section home-tags")
                  .attr("aria-labelledby", "home-tags-title")
                  .children(
                    h.div
                      .class("section-head")
                      .children(
                        h.h2.attr("id", "home-tags-title").children(t("nav.tags")),
                        h.a.class("link").attr("href", "/tags").children("Tout voir"),
                      ),
                    h.div.class("chips home-moods").children(
                      moods.map((mood) =>
                        h.a
                          .class("chip")
                          .key(mood.id)
                          .attr("data-kind", mood.facet === "contexte" ? "ctx" : "gen")
                          .attr("href", `/library?tagId=${encodeURIComponent(mood.id)}`)
                          .children(mood.name),
                      ),
                    ),
                  )
              : false,
            tracks.length > 0
              ? h.section
                  .class("home-section")
                  .attr("aria-labelledby", "home-recent-title")
                  .children(
                    h.div
                      .class("section-head")
                      .children(
                        h.h2
                          .attr("id", "home-recent-title")
                          .children(
                            AsyncResult.isSuccess(played) && played.value.items.length > 0
                              ? "Réécouter"
                              : "Derniers ajouts",
                          ),
                        h.a.class("link").attr("href", "/library").children("Tout voir"),
                      ),
                    h.div.class("shelf").children(tracks.map((track) => TrackTile(h, track))),
                  )
              : false,
            h.section
              .class("home-section")
              .attr("aria-labelledby", "home-library-title")
              .children(
                h.div
                  .class("section-head")
                  .children(
                    h.h2.attr("id", "home-library-title").children("De votre bibliothèque"),
                    h.a.class("link").attr("href", "/playlists").children("Nouvelle playlist"),
                  ),
                PlaylistShelf(h, playlists),
              ),
            shelves.map((tag) => MoodShelf(h, h.queries.shelfTracks, tag)),
            AsyncResult.isSuccess(albums) && albums.value.items.length > 0
              ? h.section
                  .class("home-section")
                  .attr("aria-labelledby", "home-new-title")
                  .children(
                    h.div
                      .class("section-head")
                      .children(
                        h.h2.attr("id", "home-new-title").children("Nouveautés"),
                        h.a.class("link").attr("href", "/albums").children("Tout voir"),
                      ),
                    h.div
                      .class("shelf")
                      .children(albums.value.items.map((album) => AlbumTile(h, album))),
                  )
              : false,
            AsyncResult.isSuccess(artists) && artists.value.items.length > 0
              ? h.section
                  .class("home-section")
                  .attr("aria-labelledby", "home-artists-title")
                  .children(
                    h.div
                      .class("section-head")
                      .children(
                        h.h2.attr("id", "home-artists-title").children("Vos artistes"),
                        h.a.class("link").attr("href", "/artists").children("Tout voir"),
                      ),
                    h.div
                      .class("shelf")
                      .children(artists.value.items.map((artist) => ArtistTile(h, artist))),
                  )
              : false,
          )
        : false,
    );
  },
});

const TrackTile = (
  h: Html.H<Schema.Schema.Type<typeof HomePageMessage>>,
  track: TrackData,
  shelfId?: string,
) =>
  h.div
    .class("tile")
    .key(track.id)
    .children(
      h.div.class("tile-cover").children(
        Cover(h, track.coverId, track.title),
        h.button
          .attr("type", "button")
          .class("tile-play")
          .attr("aria-label", `${t("player.play")} ${track.title}`)
          .on(
            "click",
            HomePageMessage.ClickedPlayTrack({
              trackId: track.id,
              ...(shelfId === undefined ? {} : { shelfId }),
            }),
          )
          .children("▶"),
      ),
      h.span.class("tile-title").children(track.title),
      h.small(track.artists.map((artist) => artist.name).join(" · ")),
    );

type ShelfTracks = ReadonlyArray<{
  readonly args: { readonly tagId: string };
  readonly result: AsyncResult.AsyncResult<typeof contract.TrackList.Type, ApiFailure>;
  readonly patched: boolean;
}>;

const shelfTracksOf = (shelfTracks: ShelfTracks, tagId: string): ReadonlyArray<TrackData> => {
  const entry = shelfTracks.find((item) => item.args.tagId === tagId);
  return entry !== undefined && AsyncResult.isSuccess(entry.result) ? entry.result.value.items : [];
};

const PlaylistShelf = (
  h: Html.H<Schema.Schema.Type<typeof HomePageMessage>>,
  playlists: AsyncResult.AsyncResult<Schema.Schema.Type<typeof RecentPlaylists.success>, unknown>,
) =>
  AsyncResult.match(playlists, {
    onInitial: () => h.p.class("muted").children(t("player.loading")),
    onFailure: () =>
      h.p
        .class("muted")
        .children("Aucune playlist pour l'instant — crée la première depuis Playlists."),
    onSuccess: ({ value }) =>
      value.items.length === 0
        ? h.p
            .class("muted")
            .children("Aucune playlist pour l'instant — crée la première depuis Playlists.")
        : h.div.class("shelf").children(value.items.map((playlist) => PlaylistTile(h, playlist))),
  });

const PlaylistTile = (
  h: Html.H<Schema.Schema.Type<typeof HomePageMessage>>,
  playlist: PlaylistData,
) =>
  h.a
    .class("tile")
    .key(playlist.id)
    .attr("href", `/playlists/${encodeURIComponent(playlist.id)}`)
    .children(
      h.div.class("tile-cover placeholder").attr("aria-hidden", "true").children("♪"),
      h.span.class("tile-title").children(playlist.name),
      h.small(`${playlist.itemCount ?? 0} pistes · ${playlist.mode}`),
    );

const MoodShelf = (
  h: Html.H<Schema.Schema.Type<typeof HomePageMessage>>,
  shelfTracks: ShelfTracks,
  tag: TagData,
) =>
  h.section
    .class("home-section")
    .key(tag.id)
    .attr("aria-labelledby", `home-shelf-title-${tag.id}`)
    .children(
      h.div.class("section-head").children(
        h.h2.attr("id", `home-shelf-title-${tag.id}`).children(tag.name),
        h.a
          .class("link")
          .attr("href", `/library?tagId=${encodeURIComponent(tag.id)}`)
          .children("Tout voir"),
      ),
      h.div
        .class("shelf")
        .children(shelfTracksOf(shelfTracks, tag.id).map((track) => TrackTile(h, track, tag.id))),
    );

const Cover = (
  h: Html.H<Schema.Schema.Type<typeof HomePageMessage>>,
  coverId: string | null,
  alt: string,
) =>
  coverId !== null
    ? h.img.class("cover").attrs({ src: api.urls.cover("album", coverId), alt, loading: "lazy" })
    : h.div.class("cover placeholder").attr("aria-hidden", "true").children("♪");

const AlbumTile = (h: Html.H<Schema.Schema.Type<typeof HomePageMessage>>, album: AlbumData) =>
  h.a
    .class("tile")
    .key(album.id)
    .attr("href", `/albums/${encodeURIComponent(album.id)}`)
    .children(
      Cover(h, album.coverId, album.title),
      h.span.class("tile-title").children(album.title),
      h.small(
        `${album.artists.map((artist) => artist.name).join(" · ")}${
          album.year === null ? "" : ` · ${album.year}`
        }`,
      ),
    );

const ArtistTile = (h: Html.H<Schema.Schema.Type<typeof HomePageMessage>>, artist: ArtistData) =>
  h.a
    .class("tile")
    .key(artist.id)
    .attr("href", `/artists/${encodeURIComponent(artist.id)}`)
    .children(
      h.div
        .class("tile-cover placeholder artist")
        .attr("aria-hidden", "true")
        .children(artist.name.slice(0, 1)),
      h.span.class("tile-title").children(artist.name),
      h.small(`${artist.albumCount} albums`),
    );

export const HomePage = HomePageNoDeps.pipe(
  Component.provide(Layer.merge(homeLayer, PlayedTracks.layer)),
);
