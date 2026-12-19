import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Query } from "sigil/query";
import { component, For, Show, type View } from "sigil/render";
import { computed, fromStream, type Accessor } from "sigil/signal";
import {
  albumsRoute,
  artistsRoute,
  discoverRoute,
  libraryRoute,
  loginRoute,
  playlistRoute,
  playlistsRoute,
  tagsRoute,
} from "../app-route.ts";
import { css } from "../design.ts";
type StaticChild =
  | View<string, never, never>
  | string
  | number
  | true
  | null
  | undefined
  | false
  | (() => StaticChild)
  | readonly StaticChild[];
import { api } from "../lib/client.ts";
import { compactTrack } from "../lib/compact-track.ts";
import { openContextMenu } from "../lib/context-menu.ts";
import { countLabel, formatDuration } from "../lib/format.ts";
import { type NowPlaying, nowPlaying, nowPlayingOf } from "../lib/now-playing.ts";
import { player, playQueue } from "../lib/player.ts";
import { Toasts, showToast } from "../lib/toast.ts";
import { AlbumTile, ArtistTile } from "./album-tile.ts";
import { CoverArt } from "./cover-art.ts";
import { EmptyState, LinkButton, LoadError, PageHead, PlayIcon, ui } from "./page-kit.ts";
import { MissingTracksNotice } from "./missing-tracks-notice.ts";
import { playAlbum } from "./play-album.ts";
import { PluginSlot } from "./plugin-slots.ts";
import {
  type ApiFailure,
  FacetTagsQuery,
  LatestTracksQuery,
  LibraryStatsQuery,
  NamedArtistsQuery,
  RecentAlbumsQuery,
  RecentPlaylistsQuery,
  TracksForTagQuery,
  fetchFailure,
  sonarKeys,
} from "./queries.ts";
import * as contract from "./schemas.ts";

const t = createTranslator("fr");

const FEATURED_LIMIT = 8;
const MOOD_LIMIT = 10;
const SHELF_LIMIT = 4;
const SHELF_TRACKS = 6;

type TrackData = typeof contract.Track.Type;
type PlaylistData = typeof contract.Playlist.Type;
type TagData = typeof contract.Tag.Type;

const styles = {
  sections: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "6",
  }),
  section: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  sectionHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
  }),
  shelf: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(156px, 1fr))",
    gap: "4",
    marginInline: "-8px",
  }),
  tracks: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))",
    gap: "2",
  }),
  track: css.class({
    position: "relative",
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "3",
    minHeight: "56px",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "md",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    backgroundColor: "surface1",
    color: "fg",
    textAlign: "left",
    cursor: "pointer",
    transitionProperty: "background-color, border-color",
    transitionDuration: "120ms",
    _hover: { backgroundColor: "surface2", borderColor: "border" },
    "&:hover .home-track-play": { opacity: 1 },
    "&:focus-visible .home-track-play": { opacity: 1 },
    "&[aria-current=true]": { backgroundColor: "accentSoft", borderColor: "accentMuted" },
    reducedMotion: { transitionDuration: "0ms" },
  }),
  trackCover: css.class({
    position: "relative",
    width: "40px",
    height: "40px",
    borderRadius: "sm",
    overflow: "hidden",
    flexShrink: 0,
  }),
  trackPlay: css.class({
    position: "absolute",
    inset: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "sm",
    backgroundColor: "scrim",
    color: "fg",
    opacity: 0,
    pointerEvents: "none",
    transitionProperty: "opacity",
    transitionDuration: "120ms",
    reducedMotion: { transitionDuration: "0ms" },
  }),
  trackText: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    minWidth: "0",
    flex: "1",
  }),
  trackTitle: css.class({
    fontSize: "md",
    fontWeight: "medium",
    color: "fg",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  trackArtist: css.class({
    fontSize: "xs",
    color: "fgMuted",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  trackDuration: css.class({
    fontSize: "xs",
    fontFamily: "mono",
    color: "fgMuted",
    flexShrink: 0,
  }),
  chips: css.class({
    display: "flex",
    flexWrap: "wrap",
    gap: "2",
  }),
  tile: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    padding: "2",
    borderRadius: "md",
    _hover: { backgroundColor: "surface2" },
  }),
  tileTitle: css.class({
    fontSize: "sm",
    fontWeight: "medium",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
};

const isMood = (tag: TagData): boolean => tag.facet === "contexte" || tag.facet === "mood";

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

const PlayedTracksQuery = Query.make({
  name: "sonar/PlayedTracks",
  arg: Schema.Struct({}),
  lookup: () => fetchFailure(fetchPlayedTracks),
  keys: () => [sonarKeys("library"), sonarKeys("scrobbles")],
  staleTime: 30_000,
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

const Section = (options: {
  readonly id: string;
  readonly title: string | Accessor<string>;
  readonly href?: string | undefined;
  readonly body: StaticChild;
}) =>
  h.section(
    {
      class: `home-section ${styles.section}`,
      "aria-labelledby": `${options.id}-title`,
    },
    h.div(
      { class: `section-head ${styles.sectionHead}` },
      h.h2({ id: `${options.id}-title`, class: ui.sectionTitle }, options.title),
      options.href === undefined
        ? null
        : h.a({ class: `link ${ui.link}`, href: options.href }, t("home.seeAll")),
    ),
    options.body,
  );

const TrackRows = (options: {
  readonly tracks: Accessor<ReadonlyArray<TrackData>>;
  readonly current: Accessor<NowPlaying>;
}) =>
  h.div(
    { class: `home-tracks ${styles.tracks}` },
    For({
      each: options.tracks,
      key: (track) => track.id,
      children: (track) => {
        const isCurrent = () => options.current().trackId === track.id;
        return h.button(
          {
            type: "button",
            class: `home-track ${styles.track}`,
            "aria-current": () => (isCurrent() ? "true" : undefined),
            "aria-label": t("home.play", { title: track.title }),
            onClick: () => {
              const list = options.tracks();
              const start = list.findIndex((item) => item.id === track.id);
              if (start >= 0) playQueue({ tracks: list, start });
            },
            onContextMenu: (event) => {
              event.preventDefault();
              openContextMenu({
                x: event.clientX,
                y: event.clientY,
                target: {
                  kind: "track",
                  track: compactTrack(track),
                  artistId: track.artists[0]?.id ?? null,
                },
              });
            },
          },
          h.span(
            { class: `home-track-cover ${styles.trackCover}` },
            CoverArt({
              kind: "album",
              id: track.albumId,
              coverId: track.coverId,
              title: track.albumTitle ?? track.title,
              size: "sm",
            }),
            Show({
              when: isCurrent,
              children: () =>
                h.span(
                  {
                    class: "eq",
                    "data-playing": () => (options.current().playing ? "true" : "false"),
                    "aria-hidden": "true",
                  },
                  h.i(),
                  h.i(),
                  h.i(),
                ),
            }),
            h.span({ class: `home-track-play ${styles.trackPlay}` }, PlayIcon()),
          ),
          h.span(
            { class: `home-track-text ${styles.trackText}` },
            h.span({ class: `home-track-title ${styles.trackTitle}` }, track.title),
            h.span(
              { class: `home-track-artist ${styles.trackArtist}` },
              track.artists.map((artist) => artist.name).join(" · "),
            ),
          ),
          h.span(
            { class: `home-track-duration ${styles.trackDuration}` },
            formatDuration(track.durationMs / 1000),
          ),
        );
      },
    }),
  );

const MoodShelf = component(
  (props: { readonly tag: TagData; readonly current: Accessor<NowPlaying> }) =>
    Effect.gen(function* () {
      const shelfResult = yield* TracksForTagQuery.use(() => ({ tagId: props.tag.id }));
      const tracks = computed(() => {
        const res = shelfResult();
        return AsyncResult.isSuccess(res) ? res.value.items.slice(0, SHELF_TRACKS) : [];
      });
      return Show({
        when: () => tracks().length > 0,
        children: () =>
          Section({
            id: `home-shelf-${props.tag.id}`,
            title: props.tag.name,
            href: libraryRoute.href({ search: { tagId: props.tag.id } }),
            body: TrackRows({ tracks, current: props.current }),
          }),
      });
    }),
);

const PlaylistTile = (playlist: PlaylistData) =>
  h.a(
    {
      class: `tile ${styles.tile}`,
      href: playlistRoute.href({ params: { playlistId: playlist.id } }),
    },
    CoverArt({
      kind: "playlist",
      id: playlist.id,
      coverId: playlist.coverId,
      title: playlist.name,
      size: "md",
      smart: playlist.mode !== "manual",
    }),
    h.span({ class: `tile-title ${styles.tileTitle}` }, playlist.name),
    h.small(
      { class: ui.muted },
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

const HomeSkeleton = () =>
  h.div(
    { class: "home-skeleton", "aria-hidden": "true" },
    h.div({ class: `skeleton skeleton-text home-skeleton-heading ${ui.skeletonText}` }),
    h.div(
      { class: `home-tracks ${styles.tracks}` },
      ...Array.from({ length: 4 }, () =>
        h.div({ class: `skeleton skeleton-row ${ui.skeletonRow}` }),
      ),
    ),
    h.div({ class: `skeleton skeleton-text home-skeleton-heading ${ui.skeletonText}` }),
    h.div(
      { class: `shelf ${styles.shelf}` },
      ...Array.from({ length: 6 }, () =>
        h.div({ class: `skeleton skeleton-tile ${ui.skeletonTile}` }),
      ),
    ),
  );

export const HomePage = component(() =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime<Toasts>();
    const current = yield* fromStream(nowPlaying(), nowPlayingOf(player.state()));

    const stats = yield* LibraryStatsQuery.use(() => ({}));
    const albums = yield* RecentAlbumsQuery.use(() => ({}));
    const artists = yield* NamedArtistsQuery.use(() => ({}));
    const playlists = yield* RecentPlaylistsQuery.use(() => ({}));
    const tags = yield* FacetTagsQuery.use(() => ({}));
    const latest = yield* LatestTracksQuery.use(() => ({}));
    const played = yield* PlayedTracksQuery.use(() => ({}));

    const failed = computed(() => failureOf(stats()) ?? failureOf(albums()));
    const signedOut = computed(() => failed()?.status === 401);
    const ready = computed(
      () =>
        AsyncResult.isSuccess(stats()) &&
        AsyncResult.isSuccess(albums()) &&
        !AsyncResult.isInitial(playlists()),
    );
    const empty = computed(() => {
      const s = stats();
      return AsyncResult.isSuccess(s) && (s.value.tracks ?? 0) === 0;
    });

    const moods = computed(() => {
      const res = tags();
      return AsyncResult.isSuccess(res) ? res.value.items.filter(isMood) : [];
    });
    const featuredTracks = computed(() => featuredOf(played(), latest()));
    const replaying = computed(() => {
      const res = played();
      return AsyncResult.isSuccess(res) && res.value.items.length > 0;
    });
    const playlistItems = computed(() => {
      const res = playlists();
      return AsyncResult.isSuccess(res) ? res.value.items : [];
    });
    const albumItems = computed(() => {
      const res = albums();
      return AsyncResult.isSuccess(res) ? res.value.items : [];
    });
    const artistItems = computed(() => {
      const res = artists();
      return AsyncResult.isSuccess(res) ? res.value.items : [];
    });
    const missingTracks = computed(() => {
      const s = stats();
      return AsyncResult.isSuccess(s) ? s.value.missingTracks : 0;
    });
    const metaText = computed(() => {
      const s = stats();
      return AsyncResult.isSuccess(s) ? statsMeta(s.value) : "";
    });

    const onPlayAlbum = (albumId: string, title: string) => {
      void run(
        playAlbum(albumId).pipe(
          Effect.catch(() =>
            showToast({ message: t("home.playFailed", { title }), tone: "danger" }),
          ),
        ),
      );
    };

    const onRetry = () => {
      void run(reactivity.invalidate([sonarKeys("library"), sonarKeys("albums")]));
    };

    return h.section(
      { class: ui.page },
      PageHead({
        title: t("home.title"),
        meta: metaText,
      }),
      MissingTracksNotice({ count: missingTracks }),
      Show({
        when: signedOut,
        fallback: Show({
          when: () => failed() !== undefined,
          fallback: Show({
            when: ready,
            fallback: HomeSkeleton(),
            children: () =>
              Show({
                when: empty,
                fallback: h.div(
                  { class: `home-sections ${styles.sections}` },
                  PluginSlot({ slot: "home.banner" }),
                  Show({
                    when: () => moods().length > 0,
                    children: () =>
                      Section({
                        id: "home-moods",
                        title: t("home.moods"),
                        href: tagsRoute.href(),
                        body: h.div(
                          { class: `chips home-moods ${styles.chips}` },
                          For({
                            each: () => moods().slice(0, MOOD_LIMIT),
                            key: (mood) => mood.id,
                            children: (mood) =>
                              h.a(
                                {
                                  class: `chip ${ui.badge}`,
                                  "data-kind": mood.facet === "contexte" ? "ctx" : "gen",
                                  href: libraryRoute.href({
                                    search: { tagId: mood.id },
                                  }),
                                },
                                mood.name,
                              ),
                          }),
                        ),
                      }),
                  }),
                  Show({
                    when: () => featuredTracks().length > 0,
                    children: () =>
                      Section({
                        id: "home-recent",
                        title: () => (replaying() ? t("home.replay") : t("home.latest")),
                        href: libraryRoute.href(),
                        body: TrackRows({ tracks: featuredTracks, current }),
                      }),
                  }),
                  Section({
                    id: "home-playlists",
                    title: t("home.playlists"),
                    href: playlistsRoute.href(),
                    body: Show({
                      when: () => playlistItems().length > 0,
                      fallback: EmptyState({
                        text: t("home.playlists.empty"),
                        action: LinkButton({
                          href: playlistsRoute.href(),
                          label: t("home.playlists.new"),
                          primary: false,
                        }),
                      }),
                      children: () =>
                        h.div(
                          { class: `shelf ${styles.shelf}` },
                          For({
                            each: playlistItems,
                            key: (playlist) => playlist.id,
                            children: (playlist) => PlaylistTile(playlist),
                          }),
                        ),
                    }),
                  }),
                  For({
                    each: () => moods().slice(0, SHELF_LIMIT),
                    key: (tag) => tag.id,
                    children: (tag) => MoodShelf({ tag, current }),
                  }),
                  Show({
                    when: () => albumItems().length > 0,
                    children: () =>
                      Section({
                        id: "home-albums",
                        title: t("home.albums"),
                        href: albumsRoute.href(),
                        body: h.div(
                          { class: `shelf ${styles.shelf}` },
                          For({
                            each: albumItems,
                            key: (album) => album.id,
                            children: (album) =>
                              AlbumTile({
                                album,
                                onPlay: () => onPlayAlbum(album.id, album.title),
                                onContextMenu: ({ x, y }) =>
                                  openContextMenu({
                                    x,
                                    y,
                                    target: {
                                      kind: "album",
                                      albumId: album.id,
                                      title: album.title,
                                    },
                                  }),
                              }),
                          }),
                        ),
                      }),
                  }),
                  Show({
                    when: () => artistItems().length > 0,
                    children: () =>
                      Section({
                        id: "home-artists",
                        title: t("home.artists"),
                        href: artistsRoute.href(),
                        body: h.div(
                          { class: `shelf ${styles.shelf}` },
                          For({
                            each: artistItems,
                            key: (artist) => artist.id,
                            children: (artist) => ArtistTile({ artist }),
                          }),
                        ),
                      }),
                  }),
                ),
                children: () =>
                  EmptyState({
                    title: t("home.empty.title"),
                    text: t("home.empty.text"),
                    action: LinkButton({
                      href: discoverRoute.href(),
                      label: t("home.empty.cta"),
                    }),
                  }),
              }),
          }),
          children: () =>
            LoadError({
              message: t("error.loadFailed"),
              onRetry,
            }),
        }),
        children: () =>
          EmptyState({
            text: t("home.signedOut"),
            action: LinkButton({ href: loginRoute.href(), label: t("auth.signIn") }),
          }),
      }),
    );
  }),
);
