import { Command, Component, Query, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import type { View } from "effect/ui";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { compactTrack } from "../lib/compact-track.ts";
import { ContextMenuTarget, OpenContextMenu } from "../lib/context-menu.ts";
import { countLabel, formatDuration } from "../lib/format.ts";
import { NowPlaying, nowPlaying, nowPlayingOf } from "../lib/now-playing.ts";
import { player, playQueue } from "../lib/player.ts";
import { ShowToast } from "../lib/toast.ts";
import { AlbumTile, ArtistTile } from "./album-tile.ts";
import { CoverArt } from "./cover-art.ts";
import { PluginSlot } from "./plugin-slots.ts";
import { EmptyState, LinkButton, LoadError, PageHead, PlayIcon } from "./page-kit.ts";
import { PlayAlbum } from "./play-album.ts";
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

const t = createTranslator("fr");

const FEATURED_LIMIT = 8;
const MOOD_LIMIT = 10;
const SHELF_LIMIT = 4;
const SHELF_TRACKS = 6;

type TrackData = typeof contract.Track.Type;
type PlaylistData = typeof contract.Playlist.Type;
type TagData = Schema.Schema.Type<typeof FacetTags.success>["items"][number];
type HomeMessage = Schema.Schema.Type<typeof HomePageMessage>;

const isMood = (tag: TagData): boolean => tag.facet === "contexte" || tag.facet === "mood";

const HomePageMessage = UiSchema.TaggedEnum({
  ChangedNowPlaying: { nowPlaying: NowPlaying },
  ClickedPlayTrack: { trackId: Schema.String, shelfId: Schema.optionalKey(Schema.String) },
  ClickedPlayAlbum: { albumId: Schema.String, title: Schema.String },
  OpenedContextMenu: { x: Schema.Number, y: Schema.Number, target: ContextMenuTarget },
  FailedPlayAlbum: { title: Schema.String },
  ClickedRetry: {},
});

const PlayTrack = Command.make(
  "PlayHomeTrack",
  { args: { tracks: Schema.Array(contract.Track), trackId: Schema.String } },
  ({ tracks, trackId }) =>
    Effect.sync(() => {
      const start = tracks.findIndex((track) => track.id === trackId);
      if (start >= 0) playQueue({ tracks, start });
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
  return { items: found, total: found.length, limit: FEATURED_LIMIT, offset: 0 };
};

class PlayedTracks extends Query.Service<PlayedTracks>()("sonar/PlayedTracks", {
  args: {},
  success: contract.TrackList,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(() => fetchFailure(fetchPlayedTracks));
}

class RetryHome extends Command.Service<RetryHome>()("sonar/web/RetryHome", {
  args: {},
  invalidates: () => [LibraryStats.entry({}), RecentAlbums.entry({})],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const HomePageDef = Html.component({
  name: "HomePage",
  model: Schema.Struct({ nowPlaying: NowPlaying }),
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

const failureOf = <Value>(
  result: AsyncResult.AsyncResult<Value, ApiFailure>,
): ApiFailure | undefined =>
  AsyncResult.isFailure(result) ? Option.getOrUndefined(AsyncResult.error(result)) : undefined;

const featuredOf = (
  played: AsyncResult.AsyncResult<typeof contract.TrackList.Type, ApiFailure>,
  latest: AsyncResult.AsyncResult<typeof contract.TrackList.Type, ApiFailure>,
): ReadonlyArray<TrackData> => {
  if (AsyncResult.isSuccess(played) && played.value.items.length > 0) {
    return played.value.items.slice(0, FEATURED_LIMIT);
  }
  return AsyncResult.isSuccess(latest) ? latest.value.items.slice(0, FEATURED_LIMIT) : [];
};

type ShelfTracks = ReadonlyArray<{
  readonly args: { readonly tagId: string };
  readonly result: AsyncResult.AsyncResult<typeof contract.TrackList.Type, ApiFailure>;
  readonly patched: boolean;
}>;

const shelfTracksOf = (shelfTracks: ShelfTracks, tagId: string): ReadonlyArray<TrackData> => {
  const entry = shelfTracks.find((item) => item.args.tagId === tagId);
  return entry !== undefined && AsyncResult.isSuccess(entry.result)
    ? entry.result.value.items.slice(0, SHELF_TRACKS)
    : [];
};

const statsMeta = (stats: typeof contract.LibraryStats.Type): string =>
  [
    stats.tracks === undefined || stats.tracks === 0
      ? undefined
      : countLabel({ count: stats.tracks, noun: "tracks" }),
    stats.albums === undefined || stats.albums === 0
      ? undefined
      : countLabel({ count: stats.albums, noun: "albums" }),
    stats.playlists === undefined || stats.playlists === 0
      ? undefined
      : countLabel({ count: stats.playlists, noun: "playlists" }),
  ]
    .filter((part) => part !== undefined)
    .join(" · ");

const modeLabel = (mode: PlaylistData["mode"]): string =>
  mode === "auto"
    ? t("home.playlist.auto")
    : mode === "hybrid"
      ? t("home.playlist.hybrid")
      : t("home.playlist.manual");

const Section = (
  h: Html.H<HomeMessage>,
  options: {
    readonly id: string;
    readonly title: string;
    readonly href?: string | undefined;
    readonly body: View.Input<HomeMessage>;
  },
) =>
  h.section
    .class("home-section")
    .key(options.id)
    .attr("aria-labelledby", `${options.id}-title`)
    .children(
      h.div
        .class("section-head")
        .children(
          h.h2.attr("id", `${options.id}-title`).children(options.title),
          options.href !== undefined &&
            h.a.class("link").attr("href", options.href).children(t("home.seeAll")),
        ),
      options.body,
    );

const TrackRow = (
  h: Html.H<HomeMessage>,
  options: {
    readonly track: TrackData;
    readonly shelfId: string | undefined;
    readonly current: NowPlaying;
  },
) => {
  const { track, shelfId, current } = options;
  const isCurrent = current.trackId === track.id;
  return h.button
    .key(track.id)
    .attr("type", "button")
    .class("home-track")
    .attr("aria-current", isCurrent ? "true" : undefined)
    .attr("aria-label", t("home.play", { title: track.title }))
    .on(
      "click",
      HomePageMessage.ClickedPlayTrack({
        trackId: track.id,
        ...(shelfId === undefined ? {} : { shelfId }),
      }),
    )
    .on(
      "contextmenu",
      ({ x, y }) =>
        HomePageMessage.OpenedContextMenu({
          x,
          y,
          target: {
            kind: "track",
            track: compactTrack(track),
            artistId: track.artists[0]?.id ?? null,
          },
        }),
      { preventDefault: true },
    )
    .children(
      h.span.class("home-track-cover").children(
        CoverArt(h, {
          kind: "album",
          id: track.albumId,
          coverId: track.coverId,
          title: track.albumTitle ?? track.title,
          size: "sm",
        }),
        isCurrent &&
          h.span
            .class("eq")
            .attrs({
              "data-playing": current.playing ? "true" : "false",
              "aria-hidden": "true",
            })
            .children(h.i(), h.i(), h.i()),
        h.span.class("home-track-play").children(PlayIcon(h)),
      ),
      h.span
        .class("home-track-text")
        .children(
          h.span.class("home-track-title").children(track.title),
          h.span
            .class("home-track-artist")
            .children(track.artists.map((artist) => artist.name).join(" · ")),
        ),
      h.span.class("home-track-duration").children(formatDuration(track.durationMs / 1000)),
    );
};

const TrackRows = (
  h: Html.H<HomeMessage>,
  options: {
    readonly tracks: ReadonlyArray<TrackData>;
    readonly current: NowPlaying;
    readonly shelfId?: string;
  },
) =>
  h.div
    .class("home-tracks")
    .children(
      options.tracks.map((track) =>
        TrackRow(h, { track, shelfId: options.shelfId, current: options.current }),
      ),
    );

const PlaylistTile = (h: Html.H<HomeMessage>, playlist: PlaylistData) =>
  h.a
    .class("tile")
    .key(playlist.id)
    .attr("href", `/playlists/${encodeURIComponent(playlist.id)}`)
    .children(
      CoverArt(h, {
        kind: "playlist",
        id: playlist.id,
        coverId: playlist.coverId,
        title: playlist.name,
        size: "md",
        smart: playlist.mode !== "manual",
      }),
      h.span.class("tile-title").children(playlist.name),
      h.small(
        [
          playlist.itemCount > 0
            ? countLabel({ count: playlist.itemCount, noun: "tracks" })
            : undefined,
          modeLabel(playlist.mode),
        ]
          .filter((part) => part !== undefined)
          .join(" · "),
      ),
    );

const PlaylistShelf = (
  h: Html.H<HomeMessage>,
  playlists: AsyncResult.AsyncResult<
    Schema.Schema.Type<typeof RecentPlaylists.success>,
    ApiFailure
  >,
) =>
  AsyncResult.isSuccess(playlists) && playlists.value.items.length > 0
    ? h.div
        .class("shelf")
        .children(playlists.value.items.map((playlist) => PlaylistTile(h, playlist)))
    : EmptyState(h, {
        text: t("home.playlists.empty"),
        action: LinkButton(h, {
          href: "/playlists",
          label: t("home.playlists.new"),
          primary: false,
        }),
      });

const HomeSkeleton = (h: Html.H<HomeMessage>) =>
  h.div
    .class("home-skeleton")
    .attr("aria-hidden", "true")
    .children(
      h.div.class("skeleton skeleton-text home-skeleton-heading"),
      h.div
        .class("home-tracks")
        .children(
          Array.from({ length: 4 }, (_, index) =>
            h.div.key(String(index)).class("skeleton skeleton-row"),
          ),
        ),
      h.div.class("skeleton skeleton-text home-skeleton-heading"),
      h.div
        .class("shelf")
        .children(
          Array.from({ length: 6 }, (_, index) =>
            h.div.key(String(index)).class("skeleton skeleton-tile"),
          ),
        ),
    );

const HomePageNoDeps = HomePageDef.make({
  init: () => ({ nowPlaying: nowPlayingOf(player.state()) }),
  update: {
    ChangedNowPlaying: ($, { nowPlaying: current }) => $.evolve({ nowPlaying: current }),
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
    ClickedPlayAlbum: ($, { albumId, title }) =>
      $.run(
        PlayAlbum.make({ albumId }).pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: () => HomePageMessage.FailedPlayAlbum({ title }),
          }),
        ),
      ),
    OpenedContextMenu: ($, { x, y, target }) => $.run(OpenContextMenu.make({ x, y, target })),
    FailedPlayAlbum: ($, { title }) =>
      $.run(ShowToast.make({ message: t("home.playFailed", { title }), tone: "danger" })),
    ClickedRetry: ($) => $.run(RetryHome.make({})),
  },
  subscriptions: () => [
    Subscription.make(
      "home-now-playing",
      nowPlaying().pipe(
        Stream.map((current) => HomePageMessage.ChangedNowPlaying({ nowPlaying: current })),
      ),
    ),
  ],
  view: (h, model) => {
    const stats = h.queries.stats;
    const albums = h.queries.albums;
    const artists = h.queries.artists;
    const playlists = h.queries.playlists;
    const failed = failureOf(stats) ?? failureOf(albums);
    const signedOut = failed?.status === 401;
    const ready =
      AsyncResult.isSuccess(stats) &&
      AsyncResult.isSuccess(albums) &&
      !AsyncResult.isInitial(playlists);
    const empty = AsyncResult.isSuccess(stats) && (stats.value.tracks ?? 0) === 0;
    const tagItems = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value.items : [];
    const moods = tagItems.filter(isMood);
    const played = h.queries.played;
    const tracks = featuredOf(played, h.queries.latest);
    const replaying = AsyncResult.isSuccess(played) && played.value.items.length > 0;

    const body = (): View.Input<HomeMessage> => {
      if (signedOut) {
        return EmptyState(h, {
          text: t("home.signedOut"),
          action: LinkButton(h, { href: "/login", label: t("auth.signIn") }),
        });
      }
      if (failed !== undefined) {
        return LoadError(h, {
          message: t("error.loadFailed"),
          retry: HomePageMessage.ClickedRetry(),
        });
      }
      if (!ready) return HomeSkeleton(h);
      if (empty) {
        return EmptyState(h, {
          title: t("home.empty.title"),
          text: t("home.empty.text"),
          action: LinkButton(h, { href: "/discover", label: t("home.empty.cta") }),
        });
      }
      return h.div.class("home-sections").children(
        PluginSlot(h, { props: { slot: "home.banner" } }),
        moods.length > 0 &&
          Section(h, {
            id: "home-moods",
            title: t("home.moods"),
            href: "/tags",
            body: h.div.class("chips home-moods").children(
              moods.slice(0, MOOD_LIMIT).map((mood) =>
                h.a
                  .class("chip")
                  .key(mood.id)
                  .attr("data-kind", mood.facet === "contexte" ? "ctx" : "gen")
                  .attr("href", `/library?tagId=${encodeURIComponent(mood.id)}`)
                  .children(mood.name),
              ),
            ),
          }),
        tracks.length > 0 &&
          Section(h, {
            id: "home-recent",
            title: replaying ? t("home.replay") : t("home.latest"),
            href: "/library",
            body: TrackRows(h, { tracks, current: model.nowPlaying }),
          }),
        Section(h, {
          id: "home-playlists",
          title: t("home.playlists"),
          href: "/playlists",
          body: PlaylistShelf(h, playlists),
        }),
        moods.slice(0, SHELF_LIMIT).map((tag) => {
          const shelf = shelfTracksOf(h.queries.shelfTracks, tag.id);
          return shelf.length === 0
            ? false
            : Section(h, {
                id: `home-shelf-${tag.id}`,
                title: tag.name,
                href: `/library?tagId=${encodeURIComponent(tag.id)}`,
                body: TrackRows(h, { tracks: shelf, current: model.nowPlaying, shelfId: tag.id }),
              });
        }),
        AsyncResult.isSuccess(albums) &&
          albums.value.items.length > 0 &&
          Section(h, {
            id: "home-albums",
            title: t("home.albums"),
            href: "/albums",
            body: h.div.class("shelf").children(
              albums.value.items.map((album) =>
                AlbumTile(h, {
                  album,
                  onPlay: HomePageMessage.ClickedPlayAlbum({
                    albumId: album.id,
                    title: album.title,
                  }),
                  onContextMenu: ({ x, y }) =>
                    HomePageMessage.OpenedContextMenu({
                      x,
                      y,
                      target: { kind: "album", albumId: album.id, title: album.title },
                    }),
                }),
              ),
            ),
          }),
        AsyncResult.isSuccess(artists) &&
          artists.value.items.length > 0 &&
          Section(h, {
            id: "home-artists",
            title: t("home.artists"),
            href: "/artists",
            body: h.div
              .class("shelf")
              .children(artists.value.items.map((artist) => ArtistTile(h, { artist }))),
          }),
      );
    };

    return h.section(
      PageHead(h, {
        title: t("home.title"),
        meta: AsyncResult.isSuccess(stats) ? statsMeta(stats.value) : undefined,
      }),
      body(),
    );
  },
});

export const HomePage = HomePageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(homeLayer, PlayedTracks.layer, PlayAlbum.layer, RetryHome.layer),
  ),
);
