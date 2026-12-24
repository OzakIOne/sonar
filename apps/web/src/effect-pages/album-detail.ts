import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { Query } from "sigil/query";
import { component, Show } from "sigil/render";
import { watch } from "sigil/signal";
import { albumsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration } from "../lib/format.ts";
import { albumCoverTransitionName, artistHref } from "./album-tile.ts";
import { AnnotationControls } from "./annotation-controls.ts";
import { CoverArt } from "./cover-art.ts";
import { SkeletonRows, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { AlbumDetail as AlbumDetailSchema } from "./schemas.ts";
import { ShareButton } from "./share-button.ts";
import { TagEditor } from "./tag-editor.ts";
import { CollectionActions, TrackList } from "./track-list.ts";
import { t } from "../lib/locale.ts";

type AlbumDetail = typeof AlbumDetailSchema.Type;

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
    borderRadius: "md",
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
  tagPanel: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
};

const decodeAlbum = decodeInto(AlbumDetailSchema);

const GetAlbumQuery = Query.make({
  name: "catalogue/GetAlbum",
  arg: Schema.Struct({ id: Schema.String }),
  lookup: ({ id }) => fetchFailure(() => api.library.album(id)).pipe(Effect.flatMap(decodeAlbum)),
  keys: () => [sonarKeys("albums"), sonarKeys("library"), sonarKeys("tags")],
  staleTime: 30_000,
});

const pageTitleOf = (detail: AlbumDetail): string => {
  const artists = detail.artists.map((artist) => artist.name).join(", ");
  return artists.length > 0 ? `${detail.title} — ${artists} · sonar` : `${detail.title} · sonar`;
};

const LoadingView = () =>
  h.section(
    { class: `detail-page ${ui.page}`, "aria-busy": "true" },
    h.div(
      { class: `page-head detail-head ${styles.head}` },
      h.div({ class: `skeleton detail-cover-skeleton ${styles.coverSkeleton}` }),
      h.div(
        { class: `detail-head-body ${styles.headBody}` },
        h.div({ class: `skeleton skeleton-text detail-title-skeleton ${ui.skeletonText}` }),
        h.div({ class: `skeleton skeleton-text detail-meta-skeleton ${ui.skeletonText}` }),
      ),
    ),
    SkeletonRows(6),
  );

export const AlbumDetailPage = component((props: { readonly albumId: string }) =>
  Effect.gen(function* () {
    const albumResult = yield* GetAlbumQuery.use(() => ({ id: props.albumId }));

    watch(() => {
      const current = albumResult();
      if (AsyncResult.isSuccess(current) && globalThis.document !== undefined) {
        globalThis.document.title = pageTitleOf(current.value);
      }
    });

    return Show({
      when: () => AsyncResult.isFailure(albumResult()),
      children: () =>
        h.section(
          { class: `detail-page ${ui.page}` },
          h.div(
            { class: `empty-state ${ui.emptyState}` },
            h.strong(t("library.album.notFound")),
            h.a(
              {
                href: albumsRoute.href(),
                class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
              },
              t("library.album.back"),
            ),
          ),
        ),
      fallback: Show({
        when: () => {
          const current = albumResult();
          return AsyncResult.isSuccess(current) ? current.value : null;
        },
        fallback: LoadingView(),
        children: (detailAccessor) => {
          const detail = detailAccessor();
          const firstArtist = detail.artists[0];
          const metaParts = [
            detail.year !== null ? String(detail.year) : undefined,
            countLabel({ count: detail.trackCount, noun: "tracks" }),
            detail.durationMs > 0 ? formatTotalDuration(detail.durationMs / 1000) : undefined,
          ].filter((part): part is string => part !== undefined);

          return h.section(
            { class: `detail-page ${ui.page}` },
            h.header(
              { class: `page-head detail-head ${styles.head}` },
              h.div(
                { style: { viewTransitionName: albumCoverTransitionName(detail.id) } },
                CoverArt({
                  kind: "album",
                  id: detail.id,
                  coverId: detail.coverId,
                  title: detail.title,
                  size: "lg",
                  alt: detail.title,
                  priority: "high",
                }),
              ),
              h.div(
                { class: `detail-head-body ${styles.headBody}` },
                h.h1({ class: `detail-title ${ui.pageTitle}` }, detail.title),
                h.p(
                  { class: `detail-meta ${ui.pageMeta}` },
                  ...detail.artists.flatMap((artist, index) => [
                    index > 0 ? ", " : null,
                    h.a({ href: artistHref(artist.id) }, artist.name),
                  ]),
                  detail.artists.length > 0 && metaParts.length > 0 ? " · " : null,
                  metaParts.join(" · "),
                ),
                h.div(
                  { class: styles.actions },
                  CollectionActions({
                    tracks: [...detail.tracks],
                    offline: true,
                    ...(firstArtist !== undefined ? { artistId: firstArtist.id } : {}),
                  }),
                  ShareButton({ kind: "album", targetId: detail.id }),
                  AnnotationControls({
                    targetType: "album",
                    targetId: detail.id,
                    withFavorite: true,
                  }),
                ),
              ),
            ),
            detail.tracks.length === 0
              ? h.div({ class: `empty-state ${ui.emptyState}` }, h.p(t("library.album.empty")))
              : TrackList({
                  tracks: [...detail.tracks],
                  label: detail.title,
                  showAlbum: false,
                }),
            h.section(
              { class: `panel tag-panel ${ui.card} ${styles.tagPanel}` },
              h.h2({ class: `tag-panel-title ${ui.sectionTitle}` }, t("library.album.tags")),
              TagEditor({ target: { type: "album" as const, id: detail.id } }),
            ),
          );
        },
      }),
    });
  }),
);
