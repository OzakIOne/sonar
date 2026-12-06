import { Component, Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { countLabel } from "../lib/format.ts";
import { CoverArt } from "./cover-art.ts";
import { PlayIcon } from "./page-kit.ts";

const t = createTranslator("fr");

interface AlbumTileData {
  readonly id: string;
  readonly title: string;
  readonly coverId: string | null;
  readonly year: number | null;
  readonly artists: ReadonlyArray<{ readonly name: string }>;
}

interface ArtistTileData {
  readonly id: string;
  readonly name: string;
  readonly imageId?: string | null | undefined;
  readonly albumCount?: number | undefined;
  readonly trackCount?: number | undefined;
}

export const FocusTile = Mount.make(
  "FocusTile",
  { args: { index: Schema.Number } },
  (node: HTMLAnchorElement) =>
    Effect.sync(() => {
      node.focus();
      return Component.noop;
    }),
);

export const albumCoverTransitionName = (albumId: string): string =>
  `album-cover-${albumId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

export const albumHref = (albumId: string): string => `/albums/${encodeURIComponent(albumId)}`;

export const artistHref = (artistId: string): string => `/artists/${encodeURIComponent(artistId)}`;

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

export const AlbumTile = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly album: AlbumTileData;
    readonly onPlay: Msg;
    readonly onContextMenu?: (pos: { readonly x: number; readonly y: number }) => Msg;
    readonly selected?: boolean;
    readonly meta?: string;
    readonly index?: number;
    readonly focus?: boolean;
    readonly onFocus?: Msg;
    readonly onFocusDone?: Msg;
  },
) => {
  const href = albumHref(options.album.id);
  const onFocusDone = options.onFocusDone;
  const titleBase = h.a.class("tile-title").attr("href", href);
  const titleWithFocus =
    options.onFocus !== undefined ? titleBase.on("focus", options.onFocus) : titleBase;
  const titleLink =
    options.focus === true && onFocusDone !== undefined
      ? titleWithFocus.onMount(
          FocusTile({ index: options.index ?? 0 }).pipe(Mount.map(() => onFocusDone)),
        )
      : titleWithFocus;

  const onContextMenu = options.onContextMenu;
  const tileBase = h.div
    .key(options.album.id)
    .class("tile album-tile", options.selected === true && "selected");
  const tileWithMenu =
    onContextMenu === undefined
      ? tileBase
      : tileBase.on("contextmenu", ({ x, y }) => onContextMenu({ x, y }), { preventDefault: true });

  return tileWithMenu.children(
    h.div.class("tile-cover").children(
      h.a
        .class("tile-cover-link")
        .attrs({ href, tabindex: "-1", "aria-hidden": "true" })
        .style({ viewTransitionName: albumCoverTransitionName(options.album.id) })
        .children(
          CoverArt(h, {
            kind: "album",
            id: options.album.id,
            coverId: options.album.coverId,
            title: options.album.title,
            size: "md",
          }),
        ),
      h.button
        .attr("type", "button")
        .class("tile-play")
        .attr("aria-label", t("albums.play", { title: options.album.title }))
        .on("click", options.onPlay)
        .children(PlayIcon(h)),
    ),
    titleLink.children(options.album.title),
    h.small(options.meta ?? albumMeta(options.album)),
  );
};

export const ArtistTile = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly artist: ArtistTileData;
    readonly selected?: boolean;
    readonly index?: number;
    readonly focus?: boolean;
    readonly onFocus?: Msg;
    readonly onFocusDone?: Msg;
  },
) => {
  const onFocusDone = options.onFocusDone;
  const base = h.a
    .key(options.artist.id)
    .class("tile artist-tile", options.selected === true && "selected")
    .attr("href", artistHref(options.artist.id));
  const withFocus = options.onFocus !== undefined ? base.on("focus", options.onFocus) : base;
  const tile =
    options.focus === true && onFocusDone !== undefined
      ? withFocus.onMount(
          FocusTile({ index: options.index ?? 0 }).pipe(Mount.map(() => onFocusDone)),
        )
      : withFocus;

  return tile.children(
    CoverArt(h, {
      kind: "artist",
      id: options.artist.id,
      coverId: options.artist.imageId ?? null,
      title: options.artist.name,
      size: "md",
      shape: "round",
    }),
    h.span.class("tile-title").children(options.artist.name),
    h.small(artistMeta(options.artist)),
  );
};
