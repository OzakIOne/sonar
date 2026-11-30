import type { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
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

export const albumHref = (albumId: string): string => `/albums/${encodeURIComponent(albumId)}`;

export const artistHref = (artistId: string): string => `/artists/${encodeURIComponent(artistId)}`;

export const albumMeta = (album: AlbumTileData): string =>
  [album.artists.map((artist) => artist.name).join(" · "), album.year ?? undefined]
    .filter((part) => part !== undefined && part !== "")
    .join(" · ");

const countOrNothing = (count: number | undefined, noun: "albums" | "tracks") =>
  count === undefined || count === 0 ? undefined : countLabel({ count, noun });

export const artistMeta = (artist: ArtistTileData): string =>
  [countOrNothing(artist.albumCount, "albums"), countOrNothing(artist.trackCount, "tracks")]
    .filter((part) => part !== undefined)
    .join(" · ");

export const AlbumTile = <Msg>(
  h: Html.H<Msg>,
  options: { readonly album: AlbumTileData; readonly onPlay: Msg; readonly selected?: boolean },
) => {
  const href = albumHref(options.album.id);
  return h.div
    .key(options.album.id)
    .class("tile album-tile", options.selected === true && "selected")
    .children(
      h.div.class("tile-cover").children(
        h.a
          .class("tile-cover-link")
          .attrs({ href, tabindex: "-1", "aria-hidden": "true" })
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
      h.a.class("tile-title").attr("href", href).children(options.album.title),
      h.small(albumMeta(options.album)),
    );
};

export const ArtistTile = <Msg>(
  h: Html.H<Msg>,
  options: { readonly artist: ArtistTileData; readonly selected?: boolean },
) =>
  h.a
    .key(options.artist.id)
    .class("tile artist-tile", options.selected === true && "selected")
    .attr("href", artistHref(options.artist.id))
    .children(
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
