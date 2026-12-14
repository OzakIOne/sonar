import { createTranslator } from "@sonar/i18n";
import { Predicate } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { type Accessor, watch } from "sigil/signal";
import { albumRoute, artistRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { countLabel } from "../lib/format.ts";
import { CoverArt } from "./cover-art.ts";
import { PlayIcon } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  tile: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    padding: "2",
    borderRadius: "md",
    transitionProperty: "background-color",
    transitionDuration: "120ms",
    _hover: { backgroundColor: "surface2" },
  }),
  selected: css.class({
    backgroundColor: "surface2",
    outlineWidth: "1px",
    outlineStyle: "solid",
    outlineColor: "focusRing",
  }),
  cover: css.class({
    position: "relative",
    aspectRatio: "1 / 1",
    borderRadius: "sm",
    overflow: "hidden",
  }),
  coverLink: css.class({
    display: "block",
    width: "full",
    height: "full",
  }),
  play: css.class({
    position: "absolute",
    right: "2",
    bottom: "2",
    width: "controlMd",
    height: "controlMd",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "full",
    borderWidth: "0",
    backgroundColor: "accent",
    color: "accentFg",
    cursor: "pointer",
    boxShadow: "s1",
    _hover: { backgroundColor: "accentHover" },
  }),
  title: css.class({
    fontSize: "sm",
    fontWeight: "medium",
    color: "fg",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  meta: css.class({
    fontSize: "xs",
    color: "fgMuted",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
};

export interface AlbumTileData {
  readonly id: string;
  readonly title: string;
  readonly coverId: string | null;
  readonly year: number | null;
  readonly artists: ReadonlyArray<{ readonly name: string }>;
}

export interface ArtistTileData {
  readonly id: string;
  readonly name: string;
  readonly imageId?: string | null | undefined;
  readonly albumCount?: number | undefined;
  readonly trackCount?: number | undefined;
}

export const albumCoverTransitionName = (albumId: string): string =>
  `album-cover-${albumId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

export const albumHref = (albumId: string): string => albumRoute.href({ params: { albumId } });

export const artistHref = (artistId: string): string => artistRoute.href({ params: { artistId } });

const albumMeta = (album: AlbumTileData): string =>
  [album.artists.map((artist) => artist.name).join(" · "), album.year ?? undefined]
    .filter((part) => part !== undefined && part !== "")
    .join(" · ");

const countOrNothing = (count: number | undefined, noun: "albums" | "tracks") =>
  count === undefined || count === 0 ? undefined : countLabel({ count, noun });

const artistMeta = (artist: ArtistTileData): string =>
  [countOrNothing(artist.albumCount, "albums"), countOrNothing(artist.trackCount, "tracks")]
    .filter((part) => part !== undefined)
    .join(" · ");

const readBoolean = (value: boolean | Accessor<boolean> | undefined): boolean =>
  Predicate.isFunction(value) ? value() : value === true;

export const AlbumTile = component(
  (props: {
    readonly album: AlbumTileData;
    readonly onPlay?: (() => void) | undefined;
    readonly onContextMenu?:
      | ((pos: { readonly x: number; readonly y: number }) => void)
      | undefined;
    readonly selected?: boolean | Accessor<boolean> | undefined;
    readonly meta?: string | undefined;
    readonly focus?: Accessor<boolean> | undefined;
    readonly onFocus?: (() => void) | undefined;
    readonly onFocusDone?: (() => void) | undefined;
  }) => {
    const href = albumHref(props.album.id);
    let linkEl: HTMLAnchorElement | undefined;

    if (props.focus !== undefined) {
      const shouldFocus = props.focus;
      watch(() => {
        if (shouldFocus() && linkEl !== undefined) {
          linkEl.focus();
          props.onFocusDone?.();
        }
      });
    }

    const onContextMenu = props.onContextMenu;
    return h.div(
      {
        class: [
          "tile",
          "album-tile",
          styles.tile,
          () => readBoolean(props.selected) && "selected",
          () => readBoolean(props.selected) && styles.selected,
        ],
        ...(onContextMenu === undefined
          ? {}
          : {
              onContextMenu: (event: MouseEvent) => {
                event.preventDefault();
                onContextMenu({ x: event.clientX, y: event.clientY });
              },
            }),
      },
      h.div(
        { class: `tile-cover ${styles.cover}` },
        h.a(
          {
            class: `tile-cover-link ${styles.coverLink}`,
            href,
            tabindex: "-1",
            "aria-hidden": "true",
          },
          CoverArt({
            kind: "album",
            id: props.album.id,
            coverId: props.album.coverId,
            title: props.album.title,
            size: "md",
          }),
        ),
        props.onPlay === undefined
          ? null
          : h.button(
              {
                type: "button",
                class: `tile-play ${styles.play}`,
                "aria-label": t("albums.play", { title: props.album.title }),
                onClick: props.onPlay,
              },
              PlayIcon(),
            ),
      ),
      h.a(
        {
          class: `tile-title ${styles.title}`,
          href,
          ref: (el) => {
            linkEl = el;
          },
          ...(props.onFocus === undefined ? {} : { onFocus: props.onFocus }),
        },
        props.album.title,
      ),
      h.small({ class: styles.meta }, props.meta ?? albumMeta(props.album)),
    );
  },
);

export const ArtistTile = component(
  (props: {
    readonly artist: ArtistTileData;
    readonly selected?: boolean | Accessor<boolean> | undefined;
    readonly focus?: Accessor<boolean> | undefined;
    readonly onFocus?: (() => void) | undefined;
    readonly onFocusDone?: (() => void) | undefined;
  }) => {
    let linkEl: HTMLAnchorElement | undefined;

    if (props.focus !== undefined) {
      const shouldFocus = props.focus;
      watch(() => {
        if (shouldFocus() && linkEl !== undefined) {
          linkEl.focus();
          props.onFocusDone?.();
        }
      });
    }

    return h.a(
      {
        class: [
          "tile",
          "artist-tile",
          styles.tile,
          () => readBoolean(props.selected) && "selected",
          () => readBoolean(props.selected) && styles.selected,
        ],
        href: artistHref(props.artist.id),
        ref: (el) => {
          linkEl = el;
        },
        ...(props.onFocus === undefined ? {} : { onFocus: props.onFocus }),
      },
      CoverArt({
        kind: "artist",
        id: props.artist.id,
        coverId: props.artist.imageId ?? null,
        title: props.artist.name,
        size: "md",
        shape: "round",
      }),
      h.span({ class: `tile-title ${styles.title}` }, props.artist.name),
      h.small({ class: styles.meta }, artistMeta(props.artist)),
    );
  },
);
