import { createTranslator } from "@sonar/i18n";
import { h } from "sigil/dom";
import type { View } from "sigil/render";
import { css } from "../design.ts";
import { albumRoute, artistRoute, roomRoute } from "../app-route.ts";
import { CoverArt } from "./cover-art.ts";
import { PlayButton, NextButton, type PlayerBarContext } from "./player-controls.ts";
import type { NowPlayingTrack } from "./player-snapshot.ts";
import { PluginSlot } from "./plugin-slots.ts";

const t = createTranslator("fr");

const ellipsis = { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" } as const;

const linkHover = {
  "&:hover": { color: { hoverFine: "fg" }, textDecoration: { hoverFine: "underline" } },
} as const;

const bylineItem = { minWidth: "0", ...ellipsis } as const;

export const separatorStyle = css.class({ flex: "none", color: "fgSubtle" });

export const nowStyles = {
  now: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    minWidth: "0",
    mobile: { display: "none" },
  }),
  cover: css.class({
    display: "block",
    width: "44px",
    height: "44px",
    flex: "none",
    borderRadius: "sm",
    "& .cover": { width: "100%", height: "100%", minWidth: "0", borderRadius: "inherit" },
  }),
  meta: css.class({ display: "grid", gap: "0.5", minWidth: "0" }),
  title: css.class(linkHover, {
    display: "block",
    ...ellipsis,
    color: "fg",
    fontSize: "sm",
    fontWeight: "semibold",
    lineHeight: 1.3,
  }),
  byline: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1",
    minWidth: "0",
    overflow: "hidden",
    color: "fgMuted",
    fontSize: "xs",
    lineHeight: 1.3,
  }),
  artist: css.class(linkHover, bylineItem),
  album: css.class(linkHover, bylineItem, {
    "&::before": { content: '"·" / ""', marginRight: "1", color: "fgSubtle" },
  }),
};

const miniStyles = {
  mini: css.class({
    display: "none",
    mobile: {
      position: "relative",
      display: "grid",
      gridTemplateColumns: "minmax(0, 1fr) auto auto",
      alignItems: "center",
      gap: "1",
      height: "var(--player-height)",
      padding: "0 calc(8px + var(--safe-right)) 0 calc(12px + var(--safe-left))",
    },
  }),
  progress: css.class({
    position: "absolute",
    top: "0",
    left: "0",
    right: "0",
    height: "2px",
    background: "border",
    overflow: "hidden",
    pointerEvents: "none",
  }),
  progressFill: css.class({
    width: "100%",
    height: "100%",
    background: "accent",
    transformOrigin: "left center",
  }),
  open: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    minWidth: "0",
    height: "100%",
    padding: "8px 0",
    textAlign: "left",
    transition: "transform var(--dur-press) var(--ease-out)",
    "&:active": { transform: { motionSafe: "scale(0.97)" } },
    "& .cover": { width: "40px", height: "40px", minWidth: "40px", flex: "none" },
  }),
  meta: css.class({ display: "grid", gap: "0.5", minWidth: "0" }),
  title: css.class(ellipsis, {
    lineHeight: 1.3,
    color: "fg",
    fontSize: "sm",
    fontWeight: "semibold",
  }),
  artists: css.class(ellipsis, { lineHeight: 1.3, color: "fgMuted", fontSize: "xs" }),
};

export const albumHrefOf = (active: NowPlayingTrack): string | null =>
  active.albumId === null ? null : albumRoute.href({ params: { albumId: active.albumId } });

const coverOf = (input: { readonly active: NowPlayingTrack; readonly size: "sm" | "lg" }) =>
  CoverArt({
    kind: "album",
    id: input.active.albumId ?? input.active.trackId,
    coverId: input.active.coverId,
    title: input.active.albumTitle ?? input.active.title,
    size: input.size,
    priority: "eager",
  });

export const sheetCoverOf = (active: NowPlayingTrack) => coverOf({ active, size: "lg" });

export const NowPlaying = <Requirement>(input: {
  readonly active: NowPlayingTrack;
  readonly roomId: () => string | null;
  readonly actions: ReadonlyArray<View<string, never, Requirement> | null>;
}) => {
  const active = input.active;
  const album = albumHrefOf(active);
  const albumClass =
    active.artists.length > 0
      ? `player-album ${nowStyles.album}`
      : `player-artist ${nowStyles.artist}`;
  const cover = coverOf({ active, size: "sm" });
  return h.div(
    { class: `player-now ${nowStyles.now}` },
    album === null
      ? h.span({ class: `player-cover ${nowStyles.cover}` }, cover)
      : h.a(
          {
            class: `player-cover ${nowStyles.cover}`,
            href: album,
            "aria-label": t("player.openAlbum", { title: active.albumTitle ?? active.title }),
          },
          cover,
        ),
    h.div(
      { class: `player-meta ${nowStyles.meta}` },
      album === null
        ? h.span({ class: `player-title ${nowStyles.title}`, title: active.title }, active.title)
        : h.a(
            { class: `player-title ${nowStyles.title}`, href: album, title: active.title },
            active.title,
          ),
      h.div(
        { class: `player-byline ${nowStyles.byline}` },
        ...active.artists.flatMap((artist, index) => [
          index > 0
            ? h.span({ class: `player-sep ${separatorStyle}`, "aria-hidden": "true" }, "·")
            : null,
          h.a(
            {
              class: `player-artist ${nowStyles.artist}`,
              href: artistRoute.href({ params: { artistId: artist.id } }),
              title: t("player.openArtist", { name: artist.name }),
            },
            artist.name,
          ),
        ]),
        active.albumTitle === null
          ? null
          : album === null
            ? h.span({ class: albumClass, title: active.albumTitle }, active.albumTitle)
            : h.a(
                {
                  class: albumClass,
                  href: album,
                  title: t("player.openAlbum", { title: active.albumTitle }),
                },
                active.albumTitle,
              ),
      ),
      () => {
        const activeRoom = input.roomId();
        return activeRoom === null
          ? null
          : h.a(
              {
                class: "player-room-badge",
                href: roomRoute.href({ params: { roomId: activeRoom } }),
                title: t("room.playerBadgeHint"),
              },
              t("room.playerBadge"),
            );
      },
      PluginSlot({ slot: "player.badge" }),
    ),
    ...input.actions,
  );
};

export const MiniPlayer = (input: {
  readonly context: PlayerBarContext;
  readonly active: NowPlayingTrack;
}) =>
  h.div(
    { class: `player-mini ${miniStyles.mini}` },
    h.div(
      { class: `player-mini-progress ${miniStyles.progress}`, "aria-hidden": "true" },
      h.div({
        class: `player-mini-progress-fill ${miniStyles.progressFill}`,
        style: () => ({ transform: `scaleX(${input.context.played()})` }),
      }),
    ),
    h.button(
      {
        type: "button",
        class: `player-mini-open ${miniStyles.open}`,
        "aria-label": t("player.openNowPlaying", { title: input.active.title }),
        onClick: () => input.context.ui.send.OpenSheet(),
      },
      coverOf({ active: input.active, size: "sm" }),
      h.span(
        { class: `player-mini-meta ${miniStyles.meta}` },
        h.span({ class: `player-mini-title ${miniStyles.title}` }, input.active.title),
        h.span(
          { class: `player-mini-artists ${miniStyles.artists}` },
          input.active.artists.map((artist) => artist.name).join(" · "),
        ),
      ),
    ),
    PlayButton({ context: input.context, mini: true }),
    NextButton({ context: input.context, mini: true }),
  );
