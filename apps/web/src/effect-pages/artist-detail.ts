import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { computed, watch } from "sigil/signal";
import { artistsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration, plural } from "../lib/format.ts";
import { Toasts, showToast } from "../lib/toast.ts";
import { AlbumTile, artistHref } from "./album-tile.ts";
import { AnnotationControls } from "./annotation-controls.ts";
import { CoverArt } from "./cover-art.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { playAlbum } from "./play-album.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { artistFollowsKey } from "./releases.ts";
import { Album, ArtistOverview, LidarrFollowSync, RelatedArtist, Track } from "./schemas.ts";
import { TagEditor } from "./tag-editor.ts";
import { CollectionActions, TrackList } from "./track-list.ts";
import { t } from "../lib/locale.ts";

const styles = {
  head: css.class({
    display: "flex",
    alignItems: "flex-end",
    gap: "5",
    flexWrap: "wrap",
  }),
  headBody: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    minWidth: "240px",
    flex: "1",
  }),
  coverSkeleton: css.class({
    width: "180px",
    height: "180px",
    borderRadius: "full",
    backgroundColor: "surface2",
    animationName: "sonarShimmer",
    animationDuration: "1.4s",
    animationIterationCount: "infinite",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
    marginTop: "2",
  }),
  relatedList: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexWrap: "wrap",
    gap: "3",
  }),
  relatedLink: css.class({
    display: "inline-flex",
    flexDirection: "column",
    gap: "0.5",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "sm",
    backgroundColor: "surface1",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    _hover: { backgroundColor: "surface2" },
  }),
};

const GetArtistOverviewQuery = Query.make({
  name: "catalogue/GetArtistOverview",
  arg: Schema.Struct({ id: Schema.String }),
  lookup: ({ id }) =>
    fetchFailure(() => api.library.artistOverview(id)).pipe(
      Effect.flatMap(decodeInto(ArtistOverview)),
    ),
  keys: () => [sonarKeys("artists"), sonarKeys("library"), sonarKeys("tags"), artistFollowsKey],
  staleTime: 30_000,
});

const ListArtistTracksQuery = Query.make({
  name: "catalogue/ListArtistTracks",
  arg: Schema.Struct({
    artistId: Schema.String,
    limit: Schema.Number,
    sort: Schema.Literal("-playCount"),
  }),
  lookup: ({ artistId, limit, sort }) =>
    fetchFailure(() => api.library.tracks({ artistId, limit, sort })).pipe(
      Effect.flatMap((page) => decodeInto(Schema.Array(Track))(page.items)),
      Effect.map((items) => ({ items })),
    ),
  keys: () => [sonarKeys("artists"), sonarKeys("library"), sonarKeys("tags")],
  staleTime: 30_000,
});

const followNotice = (lidarr: typeof LidarrFollowSync.Type) => {
  if (lidarr === "unavailable" || lidarr === "not_found") return "lidarrPending" as const;
  if (lidarr === "ambiguous") return "lidarrAmbiguous" as const;
  return "none" as const;
};

const FollowState = State({
  Idle: {},
  Toggling: { artistId: Schema.String, follow: Schema.Boolean, name: Schema.String },
});

const FollowEvent = Event({
  Toggle: { artistId: Schema.String, follow: Schema.Boolean, name: Schema.String },
  $Done: {},
});

const followMachine = Machine.make({
  name: "artist-follow",
  state: FollowState,
  event: FollowEvent,
  initial: FollowState.Idle,
})
  .on(FollowState.Idle, FollowEvent.Toggle, ({ event }) =>
    FollowState.Toggling({
      artistId: event.artistId,
      follow: event.follow,
      name: event.name,
    }),
  )
  .on(FollowState.Toggling, FollowEvent.$Done, () => FollowState.Idle)
  .task(FollowState.Toggling, ({ state }) =>
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity;
      const request = state.follow
        ? fetchFailure(() => api.library.follow(state.artistId)).pipe(
            Effect.map((result) => followNotice(result.lidarr)),
          )
        : fetchFailure(() => api.library.unfollow(state.artistId)).pipe(
            Effect.as(followNotice("tracked")),
          );
      return yield* request.pipe(
        Effect.matchEffect({
          onSuccess: (notice) =>
            reactivity.invalidate([sonarKeys("artists"), artistFollowsKey]).pipe(
              Effect.andThen(
                notice === "none"
                  ? Effect.void
                  : showToast({
                      message:
                        notice === "lidarrAmbiguous"
                          ? t("library.artist.followedLidarrAmbiguous", { name: state.name })
                          : t("library.artist.followedLidarrPending", { name: state.name }),
                      tone: "neutral",
                    }),
              ),
              Effect.as(FollowEvent.$Done),
            ),
          onFailure: () =>
            showToast({
              message: t("library.artist.followFailed", { name: state.name }),
              tone: "danger",
            }).pipe(Effect.as(FollowEvent.$Done)),
        }),
      );
    }),
  );

const LoadingView = () =>
  h.section(
    { class: `detail-page ${ui.page}`, "aria-busy": "true" },
    h.div(
      { class: `page-head detail-head ${styles.head}` },
      h.div({ class: `skeleton detail-cover-skeleton cover--circle ${styles.coverSkeleton}` }),
      h.div(
        { class: `detail-head-body ${styles.headBody}` },
        h.div({ class: `skeleton skeleton-text detail-title-skeleton ${ui.skeletonText}` }),
        h.div({ class: `skeleton skeleton-text detail-meta-skeleton ${ui.skeletonText}` }),
      ),
    ),
    SkeletonRows(6),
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

export const ArtistDetailPage = component((props: { readonly artistId: string }) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime<Toasts>();
    const overviewResult = yield* GetArtistOverviewQuery.use(() => ({ id: props.artistId }));
    const tracksResult = yield* ListArtistTracksQuery.use(() => ({
      artistId: props.artistId,
      limit: 200,
      sort: "-playCount",
    }));
    const follow = yield* useMachine(followMachine);
    const followBusy = () => follow.matches("Toggling");

    watch(() => {
      const current = overviewResult();
      if (AsyncResult.isSuccess(current) && globalThis.document !== undefined) {
        globalThis.document.title = `${current.value.artist.name} · sonar`;
      }
    });

    const onRetry = () => {
      void run(reactivity.invalidate([sonarKeys("artists"), sonarKeys("library")]));
    };

    const onPlayAlbum = (albumId: string, title: string) => {
      void run(
        playAlbum(albumId).pipe(
          Effect.catch(() =>
            showToast({ message: t("albums.playFailed", { title }), tone: "danger" }),
          ),
        ),
      );
    };

    const tracks = computed(() => {
      const current = tracksResult();
      return AsyncResult.isSuccess(current) ? current.value.items : [];
    });

    const AlbumGrid = (title: string, albums: () => ReadonlyArray<typeof Album.Type>) =>
      Show({
        when: () => albums().length > 0,
        children: () => [
          h.h2({ class: ui.sectionTitle }, title),
          h.div(
            { class: `grid album-grid ${ui.grid} ${ui.tileGrid}` },
            For({
              each: albums,
              key: (album) => album.id,
              children: (album) =>
                AlbumTile({
                  album,
                  meta: [
                    album.year !== null ? String(album.year) : undefined,
                    countLabel({ count: album.trackCount, noun: "tracks" }),
                  ]
                    .filter((part) => part !== undefined)
                    .join(" · "),
                  onPlay: () => onPlayAlbum(album.id, album.title),
                }),
            }),
          ),
        ],
      });

    return Show({
      when: () => AsyncResult.isFailure(overviewResult()),
      children: () => {
        const failure = () => {
          const current = overviewResult();
          return AsyncResult.isFailure(current)
            ? Option.getOrUndefined(AsyncResult.error(current))
            : undefined;
        };
        return Show({
          when: () => {
            const err = failure();
            return err !== undefined && err.status !== 404;
          },
          children: () =>
            h.section(
              { class: `detail-page ${ui.page}` },
              LoadError({
                message: t("library.artist.error"),
                onRetry,
              }),
            ),
          fallback: h.section(
            { class: `detail-page ${ui.page}` },
            h.div(
              { class: `empty-state ${ui.emptyState}` },
              h.strong(t("library.artist.notFound")),
              h.a(
                {
                  href: artistsRoute.href(),
                  class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                },
                t("library.artist.back"),
              ),
            ),
          ),
        });
      },
      fallback: Show({
        when: () => {
          const current = overviewResult();
          return AsyncResult.isSuccess(current) ? current.value : null;
        },
        fallback: LoadingView(),
        children: (detail) => {
          const artist = () => detail().artist;
          const metaParts = computed(() => {
            const d = detail();
            return [
              d.stats.albumCount > 0
                ? countLabel({ count: d.stats.albumCount, noun: "albums" })
                : undefined,
              countLabel({ count: d.stats.trackCount, noun: "tracks" }),
              d.stats.durationMs > 0 ? formatTotalDuration(d.stats.durationMs / 1000) : undefined,
              d.stats.playCount > 0
                ? plural({
                    count: d.stats.playCount,
                    one: "library.artist.plays.one",
                    other: "library.artist.plays.other",
                  })
                : undefined,
            ]
              .filter((part) => part !== undefined)
              .join(" · ");
          });

          const initialArtist = artist();

          return h.section(
            { class: `detail-page ${ui.page}` },
            h.header(
              { class: `page-head detail-head ${styles.head}` },
              CoverArt({
                kind: "artist",
                id: initialArtist.id,
                coverId: initialArtist.imageId,
                title: initialArtist.name,
                size: "lg",
                shape: "round",
                alt: initialArtist.name,
                priority: "high",
              }),
              h.div(
                { class: `detail-head-body ${styles.headBody}` },
                h.h1({ class: `detail-title ${ui.pageTitle}` }, () => artist().name),
                h.p({ class: `detail-meta ${ui.pageMeta}` }, metaParts),
                h.div(
                  { class: `detail-actions ${styles.actions}` },
                  Show({
                    when: () => tracks().length > 0,
                    children: () =>
                      CollectionActions({
                        tracks,
                        artistId: artist().id,
                      }),
                  }),
                  h.button(
                    {
                      type: "button",
                      class: [
                        "btn",
                        ui.btn,
                        () =>
                          detail().followed
                            ? `btn-secondary ${ui.btnSecondary}`
                            : `btn-primary ${ui.btnPrimary}`,
                      ],
                      "aria-pressed": () => (detail().followed ? "true" : "false"),
                      disabled: followBusy,
                      onClick: () =>
                        follow.send.Toggle({
                          artistId: props.artistId,
                          follow: !detail().followed,
                          name: artist().name,
                        }),
                    },
                    t("library.artist.follow"),
                  ),
                  AnnotationControls({
                    targetType: "artist",
                    targetId: props.artistId,
                    withFavorite: true,
                  }),
                ),
              ),
            ),
            Show({
              when: () => detail().topTracks.length > 0,
              children: () => [
                h.h2({ class: ui.sectionTitle }, t("library.artist.topTracks")),
                TrackList({
                  tracks: [...detail().topTracks],
                  label: artist().name,
                  showAlbum: true,
                }),
              ],
              fallback: [
                h.h2({ class: ui.sectionTitle }, t("library.artist.tracks")),
                Show({
                  when: () => AsyncResult.isFailure(tracksResult()),
                  children: () =>
                    LoadError({
                      message: t("library.error"),
                      onRetry,
                    }),
                  fallback: Show({
                    when: () => AsyncResult.isSuccess(tracksResult()),
                    fallback: SkeletonRows(6),
                    children: () =>
                      Show({
                        when: () => tracks().length === 0,
                        children: () =>
                          h.div(
                            { class: `empty-state ${ui.emptyState}` },
                            h.p(t("library.artist.empty")),
                          ),
                        fallback: () =>
                          TrackList({
                            tracks,
                            label: artist().name,
                            showAlbum: true,
                          }),
                      }),
                  }),
                }),
              ],
            }),
            AlbumGrid(t("library.artist.albums"), () => detail().discography.albums),
            AlbumGrid(t("library.artist.singles"), () => detail().discography.singlesAndEps),
            AlbumGrid(t("library.artist.compilations"), () => detail().discography.compilations),
            AlbumGrid(t("library.artist.appearsOn"), () => detail().discography.appearsOn),
            Show({
              when: () => detail().relatedArtists.length > 0,
              children: () =>
                h.section(
                  { class: `related-artists ${ui.section}` },
                  h.h2({ class: ui.sectionTitle }, t("library.artist.related")),
                  h.ul(
                    { class: `related-artist-list ${styles.relatedList}` },
                    For({
                      each: () => detail().relatedArtists,
                      key: (related) => related.id,
                      children: (related) =>
                        h.li(
                          h.a(
                            { class: styles.relatedLink, href: artistHref(related.id) },
                            h.span(related.name),
                            h.small({ class: `muted ${ui.muted}` }, relatedReason(related)),
                          ),
                        ),
                    }),
                  ),
                ),
            }),
            h.section(
              { class: `panel tag-panel ${ui.card} ${ui.section}` },
              h.h2({ class: `tag-panel-title ${ui.sectionTitle}` }, t("library.artist.tags")),
              TagEditor({ target: { type: "artist" as const, id: initialArtist.id } }),
            ),
          );
        },
      }),
    });
  }),
);
