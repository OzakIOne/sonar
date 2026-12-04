import { Command, Component, Mount, Query, Router, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Dialog, Menu } from "@effect/ui-kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { compactTrack } from "../lib/compact-track.ts";
import { OpenContextMenu } from "../lib/context-menu.ts";
import { formatDuration, plural, versionLabel } from "../lib/format.ts";
import { nowPlaying } from "../lib/now-playing.ts";
import { offline } from "../lib/offline.ts";
import { enqueue, enqueueNext, player, playQueue } from "../lib/player.ts";
import { hasInteractiveFocus, hasOpenDialog } from "../lib/shortcuts.ts";
import { ShowToast, ToastTone } from "../lib/toast.ts";
import { albumHref, artistHref } from "./album-tile.ts";
import { CoverArt } from "./cover-art.ts";
import { toggleOffline } from "./download-button.ts";
import { ListPlaylists } from "./playlists.ts";
import {
  isCollectionOffline,
  startCollectionRadio,
  toggleCollectionOffline,
} from "./collection-commands.ts";
import { ApiFailure, fetchFailure, RecentPlaylists } from "./queries.ts";
import { Playlist, Track } from "./schemas.ts";
import { TagEditor } from "./tag-editor.ts";

const t = createTranslator("fr");

type Track = typeof Track.Type;

const Tracks = Schema.Array(Track);

const menuCollisionPadding = { top: 8, right: 8, bottom: 132, left: 8 };

const icon = <Msg>(h: Html.H<Msg>, paths: ReadonlyArray<string>) =>
  h.svg
    .class("icon")
    .attr("aria-hidden", "true")
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
    .children(paths.map((d) => h.path.attr("d", d)));

const playIcon = ["M8 5v14l11-7z"];
const shuffleIcon = ["M16 3h5v5", "M4 20 21 3", "M21 16v5h-5", "m15 15 6 6", "m4 4 5 5"];
const moreIcon = ["M5 12h.01", "M12 12h.01", "M19 12h.01"];
const closeIcon = ["m18 6-12 12", "m6 6 12 12"];

const shuffled = <Item>(items: ReadonlyArray<Item>): ReadonlyArray<Item> => {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    const held = copy[index];
    const swapped = copy[other];
    if (held === undefined || swapped === undefined) continue;
    copy[index] = swapped;
    copy[other] = held;
  }
  return copy;
};

export const PlayTracks = Command.make(
  "trackList/PlayTracks",
  { args: { tracks: Tracks, start: Schema.Number, shuffle: Schema.Boolean } },
  ({ tracks, start, shuffle }) =>
    Effect.sync(() => {
      if (shuffle) playQueue(shuffled(tracks), 0);
      else playQueue(tracks, start);
      return Component.noop;
    }),
);

export const TrackListMessage = UiSchema.TaggedEnum({
  ClickedPlay: { index: Schema.Number },
  PressedRowKey: { index: Schema.Number, key: Schema.String },
  FocusedRow: { index: Schema.Number },
  PressedMove: { delta: Schema.Number },
  CompletedFocusRow: {},
  RequestedOpenMenu: { triggerId: Schema.NullOr(Schema.String) },
  OpenedContextMenu: { index: Schema.Number, x: Schema.Number, y: Schema.Number },
  RequestedCloseMenu: {},
  PickedMenuItem: { value: Schema.String },
  RequestedClosePlaylists: {},
  PickedPlaylist: { playlistId: Schema.String },
  UpdatedNewPlaylistName: { name: Schema.String },
  SubmittedNewPlaylist: {},
  ClickedCloseTags: {},
  ChangedNowPlaying: { trackId: Schema.NullOr(Schema.String), playing: Schema.Boolean },
  ChangedOffline: { trackIds: Schema.Array(Schema.String) },
  CompletedAction: { message: Schema.String, tone: ToastTone },
  CreatedPlaylist: { playlistId: Schema.String, name: Schema.String },
});

const TrackListModel = Schema.Struct({
  menuTrackId: Schema.String,
  playlistTrackId: Schema.String,
  newPlaylistName: Schema.String,
  taggingTrackId: Schema.String,
  selected: Schema.Number,
  focusRequested: Schema.Boolean,
  nowPlayingId: Schema.NullOr(Schema.String),
  playing: Schema.Boolean,
  offlineIds: Schema.Array(Schema.String),
});

const TrackListProps = Schema.Struct({
  tracks: Tracks,
  label: Schema.String,
  showAlbum: Schema.Boolean,
});

class MenuPlaylists extends Query.Service<MenuPlaylists>()("trackList/Playlists", {
  args: {},
  success: Schema.Struct({ items: Schema.Array(Playlist) }),
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.playlists.list({ limit: 50, sort: "-updatedAt" })).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(Schema.Array(Playlist))(page.items).pipe(
          Effect.mapError(
            (issue) =>
              new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 }),
          ),
        ),
      ),
      Effect.map((items) => ({ items })),
    ),
  );
}

const done = (message: string, tone: typeof ToastTone.Type = "neutral") =>
  TrackListMessage.CompletedAction({ message, tone });

export const QueueTrack = Command.make(
  "trackList/QueueTrack",
  { args: { track: Track, next: Schema.Boolean } },
  ({ track, next }) =>
    Effect.sync(() => {
      if (next) enqueueNext(track);
      else enqueue(track);
      return done(t(next ? "track.toast.next" : "track.toast.queued"));
    }),
);

export const StartRadio = Command.make(
  "trackList/StartRadio",
  { args: { track: Track } },
  ({ track }) =>
    fetchFailure(() => api.library.similarTracks(track.id, { limit: 20 })).pipe(
      Effect.match({
        onSuccess: (list) => {
          if (list.items.length === 0) {
            playQueue([track], 0);
            return done(t("track.toast.radioEmpty"));
          }
          playQueue([track, ...list.items], 0);
          return done(t("track.toast.radioStarted", { count: list.items.length }), "success");
        },
        onFailure: () => done(t("track.toast.radioFailed"), "danger"),
      }),
    ),
);

export const ShareTrack = Command.make(
  "trackList/ShareTrack",
  { args: { trackId: Schema.String } },
  ({ trackId }) =>
    fetchFailure(() => api.library.shares.create({ targetType: "track", targetId: trackId })).pipe(
      Effect.match({
        onSuccess: (link) => {
          const origin = typeof window === "undefined" ? "" : window.location.origin;
          const fullUrl = `${origin}${link.path}`;
          if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
            void navigator.clipboard.writeText(fullUrl).catch(() => undefined);
          }
          return done(t("track.toast.shared", { url: fullUrl }), "success");
        },
        onFailure: () => done(t("track.toast.shareFailed"), "danger"),
      }),
    ),
);

export const ToggleOfflineTrack = Command.make(
  "trackList/ToggleOfflineTrack",
  { args: { track: Track, remove: Schema.Boolean } },
  ({ track, remove }) =>
    toggleOffline({ track, remove }).pipe(
      Effect.match({
        onSuccess: () => done(t(remove ? "track.toast.offlineRemoved" : "track.toast.offline")),
        onFailure: () => done(t("track.toast.offlineFailed"), "danger"),
      }),
    ),
);

const PlaylistItemOrigin = Schema.Literals(["manual", "pin"]);

export class AddToPlaylist extends Command.Service<AddToPlaylist>()("trackList/AddToPlaylist", {
  args: {
    playlistId: Schema.String,
    name: Schema.String,
    trackId: Schema.String,
    origin: PlaylistItemOrigin,
  },
  success: TrackListMessage,
  invalidates: () => [MenuPlaylists.entry({}), RecentPlaylists.entry({}), ListPlaylists.entry({})],
}) {
  static readonly layer = this.toLayer(({ playlistId, name, trackId, origin }) =>
    Effect.tryPromise({
      try: () => api.playlists.addItem(playlistId, { trackId, origin }),
      catch: (cause) => cause,
    }).pipe(
      Effect.match({
        onSuccess: () => done(t("track.toast.addedTo", { name }), "success"),
        onFailure: () => done(t("track.toast.addFailed", { name }), "danger"),
      }),
    ),
  );
}

export class CreatePlaylistWith extends Command.Service<CreatePlaylistWith>()(
  "trackList/CreatePlaylistWith",
  {
    args: { name: Schema.String, trackId: Schema.String },
    success: TrackListMessage,
    invalidates: () => [
      MenuPlaylists.entry({}),
      RecentPlaylists.entry({}),
      ListPlaylists.entry({}),
    ],
  },
) {
  static readonly layer = this.toLayer(({ name, trackId }) =>
    Effect.tryPromise({
      try: () =>
        api.playlists.create({ name, mode: "manual", items: [{ trackId, origin: "manual" }] }),
      catch: (cause) => cause,
    }).pipe(
      Effect.match({
        onSuccess: (playlist) =>
          TrackListMessage.CreatedPlaylist({ playlistId: playlist.id, name: playlist.name }),
        onFailure: () => done(t("track.toast.addFailed", { name }), "danger"),
      }),
    ),
  );
}

const FocusTrackRow = Mount.make(
  "FocusTrackRow",
  { args: { index: Schema.Number } },
  (node: HTMLElement) =>
    Effect.sync(() => {
      node.focus();
      return TrackListMessage.CompletedFocusRow();
    }),
);

const triggerPrefix = "track-menu-";

const menuTriggerId = (trackId: string): string => `${triggerPrefix}${trackId}`;

const trackIdOfTrigger = (triggerId: string | null): string =>
  triggerId !== null && triggerId.startsWith(triggerPrefix)
    ? triggerId.slice(triggerPrefix.length)
    : "";

const visibleTags = (track: Track) => {
  const seen = new Set<string>();
  return track.tags
    .filter((view) => !view.tag.hidden && view.tag.facet !== "version")
    .filter((view) => {
      if (seen.has(view.tag.id)) return false;
      seen.add(view.tag.id);
      return true;
    })
    .slice(0, 2);
};

const menuItems = (options: {
  readonly track: Track | undefined;
  readonly offlineIds: ReadonlyArray<string>;
}) => {
  const artist = options.track?.artists[0];
  return [
    { value: "next", label: t("track.menu.playNext") },
    { value: "enqueue", label: t("track.menu.enqueue") },
    { value: "radio", label: t("track.menu.radio") },
    { value: "share", label: t("track.menu.share") },
    { value: "playlist", label: t("track.menu.addToPlaylist") },
    { value: "tag", label: t("track.menu.tag") },
    {
      value: "offline",
      label: t(
        options.track !== undefined && options.offlineIds.includes(options.track.id)
          ? "track.menu.removeOffline"
          : "track.menu.keepOffline",
      ),
    },
    { value: "album", label: t("track.menu.goAlbum") },
    { value: "artist", label: t("track.menu.goArtist"), disabled: artist === undefined },
  ];
};

const closedMenu = { menuTrackId: "" };
const closedPlaylistPicker = { playlistTrackId: "", newPlaylistName: "" };

export const TrackList = Html.component({
  name: "TrackList",
  props: TrackListProps,
  model: TrackListModel,
  message: TrackListMessage,
  restore: (model) => ({ ...model, ...closedMenu, ...closedPlaylistPicker, focusRequested: false }),
  queries: {
    playlists: { query: MenuPlaylists, args: () => ({}) },
  },
})
  .make({
    init: () => ({
      ...closedMenu,
      ...closedPlaylistPicker,
      taggingTrackId: "",
      selected: -1,
      focusRequested: false,
      nowPlayingId: null,
      playing: false,
      offlineIds: [],
    }),
    update: {
      ClickedPlay: ($, { index }) =>
        $.evolve({ selected: index }).run(
          PlayTracks.make({ tracks: $.props.tracks, start: index, shuffle: false }),
        ),
      PressedRowKey: ($, { index, key }) => {
        if (key === "Enter")
          return $.evolve({ selected: index }).run(
            PlayTracks.make({ tracks: $.props.tracks, start: index, shuffle: false }),
          );
        if (key === "ArrowDown" || key === "ArrowUp") {
          const last = $.props.tracks.length - 1;
          if (last < 0) return $.model;
          const next = Math.min(last, Math.max(0, index + (key === "ArrowDown" ? 1 : -1)));
          return $.evolve({ selected: next, focusRequested: true });
        }
        return $.model;
      },
      FocusedRow: ($, { index }) => $.evolve({ selected: index }),
      PressedMove: ($, { delta }) => {
        if (
          $.model.menuTrackId !== "" ||
          $.model.playlistTrackId !== "" ||
          $.props.tracks.length === 0
        ) {
          return $.model;
        }
        const last = $.props.tracks.length - 1;
        const selected =
          $.model.selected < 0
            ? delta > 0
              ? 0
              : last
            : Math.min(last, Math.max(0, $.model.selected + delta));
        return $.evolve({ selected, focusRequested: true });
      },
      CompletedFocusRow: ($) => $.evolve({ focusRequested: false }),
      RequestedOpenMenu: ($, { triggerId }) => {
        const trackId = trackIdOfTrigger(triggerId);
        if (trackId === "") return $.model;
        return $.evolve({ menuTrackId: trackId });
      },
      OpenedContextMenu: ($, { index, x, y }) => {
        const track = $.props.tracks[index];
        if (track === undefined) return $.model;
        return $.evolve(closedMenu).run(
          OpenContextMenu.make({
            x,
            y,
            target: {
              kind: "track",
              track: compactTrack(track),
              artistId: track.artists[0]?.id ?? null,
            },
          }),
        );
      },
      RequestedCloseMenu: ($) => $.evolve(closedMenu),
      PickedMenuItem: ($, { value }) => {
        const track = $.props.tracks.find((candidate) => candidate.id === $.model.menuTrackId);
        if (track === undefined) return $.evolve(closedMenu);
        const closed = $.evolve(closedMenu);
        if (value === "next" || value === "enqueue")
          return closed.run(QueueTrack.make({ track, next: value === "next" }));
        if (value === "radio") return closed.run(StartRadio.make({ track }));
        if (value === "share") return closed.run(ShareTrack.make({ trackId: track.id }));
        if (value === "playlist")
          return $.evolve({ ...closedMenu, playlistTrackId: track.id, newPlaylistName: "" });
        if (value === "tag") return $.evolve({ ...closedMenu, taggingTrackId: track.id });
        if (value === "offline")
          return closed.run(
            ToggleOfflineTrack.make({ track, remove: $.model.offlineIds.includes(track.id) }),
          );
        return closed;
      },
      RequestedClosePlaylists: ($) => $.evolve(closedPlaylistPicker),
      PickedPlaylist: ($, { playlistId }) => {
        const trackId = $.model.playlistTrackId;
        if (trackId === "") return $.evolve(closedPlaylistPicker);
        const playlists = AsyncResult.isSuccess($.queries.playlists)
          ? $.queries.playlists.value.items
          : [];
        const playlist = playlists.find((candidate) => candidate.id === playlistId);
        const name = playlist?.name ?? "";
        const origin =
          playlist !== undefined && playlist.mode !== "manual" && playlist.rule !== null
            ? "pin"
            : "manual";
        return $.evolve(closedPlaylistPicker).run(
          AddToPlaylist.make({ playlistId, name, trackId, origin }),
        );
      },
      UpdatedNewPlaylistName: ($, { name }) => $.evolve({ newPlaylistName: name }),
      SubmittedNewPlaylist: ($) => {
        const trackId = $.model.playlistTrackId;
        if (trackId === "") return $.evolve(closedPlaylistPicker);
        const trimmed = $.model.newPlaylistName.trim();
        const name = trimmed.length > 0 ? trimmed : t("track.menu.newPlaylist");
        return $.evolve(closedPlaylistPicker).run(CreatePlaylistWith.make({ name, trackId }));
      },
      ClickedCloseTags: ($) => $.evolve({ taggingTrackId: "" }),
      ChangedNowPlaying: ($, { trackId, playing }) => $.evolve({ nowPlayingId: trackId, playing }),
      ChangedOffline: ($, { trackIds }) => $.evolve({ offlineIds: trackIds }),
      CompletedAction: ($, { message, tone }) => $.run(ShowToast.make({ message, tone })),
      CreatedPlaylist: ($, { playlistId, name }) =>
        $.run(ShowToast.make({ message: t("track.toast.created", { name }), tone: "success" })).run(
          Router.push(AppRoute, AppRoute.Playlist({ params: { playlistId } })).pipe(Command.asNoop),
        ),
    },
    subscriptions: ({ model }) => [
      Subscription.make("trackList/now-playing", "player", () =>
        nowPlaying().pipe(Stream.map((state) => TrackListMessage.ChangedNowPlaying(state))),
      ),
      Subscription.make("trackList/offline", "offline", () =>
        offline.entries().pipe(
          Stream.map((entries) => entries.map((entry) => entry.trackId)),
          Stream.map((trackIds) => TrackListMessage.ChangedOffline({ trackIds })),
        ),
      ),
      model.menuTrackId === "" &&
        model.playlistTrackId === "" &&
        HtmlSubscription.onDocument(
          "keydown",
          ({ key, defaultPrevented, modal, editable, alt, ctrl, meta, repeat }) => {
            if (defaultPrevented || modal || editable || alt || ctrl || meta || repeat)
              return undefined;
            if (hasOpenDialog()) return undefined;
            if (key === "j") return TrackListMessage.PressedMove({ delta: 1 });
            if (key === "k") return TrackListMessage.PressedMove({ delta: -1 });
            return undefined;
          },
          { preventDefault: true },
        ),
    ],
    view: (h, model) => {
      const tracks = h.props.tracks;
      const menuTrack = tracks.find((track) => track.id === model.menuTrackId);
      const playlistTrack = tracks.find((track) => track.id === model.playlistTrackId);
      const playlists = AsyncResult.isSuccess(h.queries.playlists)
        ? h.queries.playlists.value.items.filter((playlist) => !playlist.frozen)
        : [];
      const focusIndex = model.selected >= 0 && model.selected < tracks.length ? model.selected : 0;
      const menuEvents = {
        Picked: ({ value }: { readonly value: string }) =>
          TrackListMessage.PickedMenuItem({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined,
      };
      const firstArtist = menuTrack?.artists[0];

      return Menu(h, {
        props: {
          open: menuTrack !== undefined,
          items: menuItems({ track: menuTrack, offlineIds: model.offlineIds }),
          triggerId: menuTrack === undefined ? null : menuTriggerId(menuTrack.id),
          side: "bottom",
          align: "end",
          collisionPadding: menuCollisionPadding,
        },
        onEmit: {
          ...menuEvents,
          RequestedOpen: ({ triggerId }) => TrackListMessage.RequestedOpenMenu({ triggerId }),
          RequestedClose: () => TrackListMessage.RequestedCloseMenu(),
        },
        view: (menu) =>
          h.div.class("track-list-host").children(
            h.div
              .class("track-list")
              .attrs({ role: "list", "aria-label": h.props.label })
              .children(
                tracks.flatMap((track, index) => {
                  const current = model.nowPlayingId === track.id;
                  const tags = visibleTags(track);
                  const version =
                    track.version === undefined ||
                    track.version === null ||
                    track.version === "original"
                      ? undefined
                      : track.version;
                  const hasArtists = track.artists.length > 0;
                  const hasAlbum = h.props.showAlbum && track.albumTitle.length > 0;
                  const rowBase = h.div
                    .key(track.id)
                    .class("track-row")
                    .attrs({
                      role: "listitem",
                      tabindex: index === focusIndex ? "0" : "-1",
                      "data-index": String(index),
                      "data-selected": index === model.selected ? "true" : undefined,
                      "aria-current": current ? "true" : undefined,
                    })
                    .on("dblclick", TrackListMessage.ClickedPlay({ index }))
                    .on("focus", TrackListMessage.FocusedRow({ index }))
                    .on(
                      "keydown",
                      ({ key }) =>
                        !hasInteractiveFocus() &&
                        (key === "Enter" || key === "ArrowDown" || key === "ArrowUp")
                          ? TrackListMessage.PressedRowKey({ index, key })
                          : undefined,
                      { preventDefault: true },
                    )
                    .on(
                      "contextmenu",
                      ({ x, y }) => TrackListMessage.OpenedContextMenu({ index, x, y }),
                      { preventDefault: true },
                    );
                  const row = (
                    model.focusRequested && index === model.selected
                      ? rowBase.onMount(
                          FocusTrackRow({ index }).pipe(
                            Mount.map(() => TrackListMessage.CompletedFocusRow()),
                          ),
                        )
                      : rowBase
                  ).children(
                    h.div.class("track-art").children(
                      CoverArt(h, {
                        kind: "album",
                        id: track.albumId,
                        coverId: track.coverId,
                        title: track.albumTitle,
                        size: "sm",
                      }),
                      current &&
                        h.span
                          .class("eq")
                          .attrs({
                            "data-playing": model.playing ? "true" : "false",
                            "aria-hidden": "true",
                          })
                          .children(h.i(), h.i(), h.i()),
                      h.button
                        .attr("type", "button")
                        .class("play", "track-play")
                        .attrs({
                          tabindex: "-1",
                          "aria-label": t("track.play", { title: track.title }),
                        })
                        .on("click", TrackListMessage.ClickedPlay({ index }))
                        .children(icon(h, playIcon)),
                    ),
                    h.div.class("track-main").children(
                      h.span
                        .class("track-title")
                        .attr("title", track.title)
                        .on("click", TrackListMessage.ClickedPlay({ index }))
                        .children(
                          track.title,
                          current &&
                            h.span.class("visually-hidden").children(` — ${t("track.nowPlaying")}`),
                        ),
                      h.span
                        .class("track-sub")
                        .attr(
                          "title",
                          [
                            track.artists.map((artist) => artist.name).join(", "),
                            hasAlbum ? track.albumTitle : undefined,
                          ]
                            .filter((part) => part !== undefined && part.length > 0)
                            .join(" — "),
                        )
                        .children(
                          track.artists.flatMap((artist, position) => [
                            position > 0 && ", ",
                            h.a
                              .attrs({ href: artistHref(artist.id), tabindex: "-1" })
                              .children(artist.name),
                          ]),
                          hasArtists && hasAlbum && " — ",
                          hasAlbum &&
                            h.a
                              .attrs({ href: albumHref(track.albumId), tabindex: "-1" })
                              .children(track.albumTitle),
                        ),
                    ),
                    h.div.class("track-chips").children(
                      tags.map((view) =>
                        h.span
                          .class("chip")
                          .attr("data-kind", view.tag.facet === "contexte" ? "ctx" : undefined)
                          .attr("title", view.tag.name)
                          .children(view.tag.name),
                      ),
                      version !== undefined &&
                        h.span.class("chip", "chip--version").children(versionLabel(version)),
                    ),
                    h.span
                      .class("track-duration")
                      .children(formatDuration(track.durationMs / 1000)),
                    menu
                      .trigger({
                        element: h.button
                          .attr("type", "button")
                          .attr("id", menuTriggerId(track.id))
                          .class("btn", "btn-ghost", "btn-icon", "btn-sm", "track-more")
                          .attr("aria-label", t("track.more", { title: track.title })),
                      })
                      .children(icon(h, moreIcon)),
                  );
                  if (model.taggingTrackId !== track.id) return [row];
                  return [
                    row,
                    h.div
                      .key(`${track.id}:tagger`)
                      .class("track-tagger")
                      .attr("role", "listitem")
                      .children(
                        h.div
                          .class("track-tagger-head")
                          .children(
                            h.h3(t("track.tags.title", { title: track.title })),
                            h.button
                              .attr("type", "button")
                              .class("btn", "btn-ghost", "btn-icon", "btn-sm")
                              .attr("aria-label", t("track.tags.close"))
                              .on("click", TrackListMessage.ClickedCloseTags())
                              .children(icon(h, closeIcon)),
                          ),
                        TagEditor(h, {
                          key: track.id,
                          props: { target: { type: "track" as const, id: track.id } },
                        }),
                      ),
                  ];
                }),
              ),
            menu.positioner(h.div.class("menu-positioner")).children(
              menu.popup(h.div.class("menu-popup")).children(
                menu
                  .item({ element: h.div.class("menu-item"), value: "next" })
                  .children(t("track.menu.playNext")),
                menu
                  .item({ element: h.div.class("menu-item"), value: "enqueue" })
                  .children(t("track.menu.enqueue")),
                menu
                  .item({ element: h.div.class("menu-item"), value: "radio" })
                  .children(t("track.menu.radio")),
                menu
                  .item({ element: h.div.class("menu-item"), value: "share" })
                  .children(t("track.menu.share")),
                menu
                  .item({ element: h.div.class("menu-item"), value: "playlist" })
                  .children(t("track.menu.addToPlaylist")),
                menu
                  .item({ element: h.div.class("menu-item"), value: "tag" })
                  .children(t("track.menu.tag")),
                menu
                  .item({ element: h.div.class("menu-item"), value: "offline" })
                  .children(
                    t(
                      menuTrack !== undefined && model.offlineIds.includes(menuTrack.id)
                        ? "track.menu.removeOffline"
                        : "track.menu.keepOffline",
                    ),
                  ),
                menu.separator(h.div.class("menu-separator")),
                menu
                  .linkItem({
                    element: h.a
                      .class("menu-item")
                      .attr("href", menuTrack === undefined ? "#" : albumHref(menuTrack.albumId)),
                    value: "album",
                  })
                  .children(t("track.menu.goAlbum")),
                menu
                  .linkItem({
                    element: h.a
                      .class("menu-item")
                      .attr("href", firstArtist === undefined ? "#" : artistHref(firstArtist.id)),
                    value: "artist",
                  })
                  .children(t("track.menu.goArtist")),
              ),
            ),
            Dialog(h, {
              key: "playlist-picker",
              props: { open: playlistTrack !== undefined },
              onEmit: {
                RequestedOpen: () => undefined,
                RequestedClose: () => TrackListMessage.RequestedClosePlaylists(),
                Settled: () => undefined,
              },
              view: (dialog) =>
                h.div.class("confirm-dialog-host").children(
                  dialog.portal(h.dialog.class("confirm-dialog"))?.children(
                    dialog.backdrop(h.div.class("confirm-dialog-backdrop")),
                    dialog.viewport(h.div.class("confirm-dialog-viewport")).children(
                      dialog.popup(h.div.class("confirm-dialog-popup")).children(
                        dialog
                          .title(h.h2.class("confirm-dialog-title"))
                          .children(t("track.menu.addToPlaylist")),
                        playlistTrack !== undefined &&
                          dialog
                            .description(h.p.class("confirm-dialog-description"))
                            .children(playlistTrack.title),
                        playlists.length > 0 &&
                          h.div.class("playlist-picker-list").children(
                            playlists.map((playlist) =>
                              h.button
                                .key(playlist.id)
                                .attr("type", "button")
                                .class("row", "row-button")
                                .on(
                                  "click",
                                  TrackListMessage.PickedPlaylist({ playlistId: playlist.id }),
                                )
                                .children(playlist.name),
                            ),
                          ),
                        h.form
                          .class("inline-form")
                          .on("submit", TrackListMessage.SubmittedNewPlaylist())
                          .children(
                            h.input
                              .class("input")
                              .attr("placeholder", t("track.menu.newPlaylist"))
                              .attr("aria-label", t("track.menu.newPlaylist"))
                              .value(model.newPlaylistName)
                              .on("input", ({ value }) =>
                                TrackListMessage.UpdatedNewPlaylistName({ name: value }),
                              ),
                            h.button
                              .attr("type", "submit")
                              .class("btn", "btn-primary", "btn-sm")
                              .children(t("track.menu.newPlaylist")),
                          ),
                        h.div
                          .class("confirm-dialog-actions")
                          .children(
                            dialog
                              .close(h.button.attr("type", "button").class("btn", "btn-secondary"))
                              .children(t("ui.confirm.cancel")),
                          ),
                      ),
                    ),
                  ),
                ),
            }),
          ),
      });
    },
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(MenuPlaylists.layer, AddToPlaylist.layer, CreatePlaylistWith.layer),
    ),
  );

const CollectionActionsMessage = UiSchema.TaggedEnum({
  ClickedPlay: {},
  ClickedShuffle: {},
  RequestedOpenMenu: {},
  RequestedCloseMenu: {},
  PickedMenuItem: { value: Schema.String },
  CompletedAction: { message: Schema.String, tone: ToastTone },
  ChangedOffline: { trackIds: Schema.Array(Schema.String) },
});

const ToggleCollectionOffline = Command.make(
  "trackList/ToggleCollectionOffline",
  { args: { tracks: Tracks, remove: Schema.Boolean } },
  (options) =>
    toggleCollectionOffline(options).pipe(
      Effect.map((outcome) => CollectionActionsMessage.CompletedAction(outcome)),
    ),
);

const StartCollectionRadio = Command.make(
  "trackList/StartCollectionRadio",
  { args: { tracks: Tracks } },
  ({ tracks }) =>
    startCollectionRadio(tracks).pipe(
      Effect.map((outcome) => CollectionActionsMessage.CompletedAction(outcome)),
    ),
);

const QueueTracks = Command.make(
  "trackList/QueueTracks",
  { args: { tracks: Tracks, next: Schema.Boolean } },
  ({ tracks, next }) =>
    Effect.sync(() => {
      if (next && player.state().order.length > 0) {
        tracks.toReversed().forEach((track) => enqueueNext(track));
      } else {
        tracks.forEach((track) => enqueue(track));
      }
      return CollectionActionsMessage.CompletedAction({
        message: plural({
          count: tracks.length,
          one: "track.toast.queuedMany.one",
          other: "track.toast.queuedMany.other",
        }),
        tone: "neutral",
      });
    }),
);

export const CollectionActions = Html.component({
  name: "CollectionActions",
  props: Schema.Struct({
    tracks: Tracks,
    artistId: Schema.optional(Schema.String),
    offline: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ menuOpen: Schema.Boolean, offlineIds: Schema.Array(Schema.String) }),
  message: CollectionActionsMessage,
  restore: (model) => ({ ...model, menuOpen: false }),
}).make({
  init: () => ({ menuOpen: false, offlineIds: [] }),
  update: {
    ClickedPlay: ($) =>
      $.run(PlayTracks.make({ tracks: $.props.tracks, start: 0, shuffle: false })),
    ClickedShuffle: ($) =>
      $.run(PlayTracks.make({ tracks: $.props.tracks, start: 0, shuffle: true })),
    RequestedOpenMenu: ($) => $.evolve({ menuOpen: true }),
    RequestedCloseMenu: ($) => $.evolve({ menuOpen: false }),
    PickedMenuItem: ($, { value }) => {
      const closed = $.evolve({ menuOpen: false });
      if (value === "radio")
        return closed.run(StartCollectionRadio.make({ tracks: $.props.tracks }));
      if (value === "offline") {
        const remove = isCollectionOffline({
          trackIds: $.props.tracks.map((track) => track.id),
          offlineIds: $.model.offlineIds,
        });
        return closed.run(ToggleCollectionOffline.make({ tracks: $.props.tracks, remove }));
      }
      if (value !== "next" && value !== "enqueue") return closed;
      return closed.run(QueueTracks.make({ tracks: $.props.tracks, next: value === "next" }));
    },
    CompletedAction: ($, { message, tone }) => $.run(ShowToast.make({ message, tone })),
    ChangedOffline: ($, { trackIds }) => $.evolve({ offlineIds: trackIds }),
  },
  subscriptions: ({ props }) => [
    props.offline === true &&
      Subscription.make("collectionActions/offline", "offline", () =>
        offline.entries().pipe(
          Stream.map((entries) => entries.map((entry) => entry.trackId)),
          Stream.map((trackIds) => CollectionActionsMessage.ChangedOffline({ trackIds })),
        ),
      ),
  ],
  view: (h, model) => {
    const empty = h.props.tracks.length === 0;
    const artistId = Option.fromUndefinedOr(h.props.artistId);
    const offlineLabel = t(
      isCollectionOffline({
        trackIds: h.props.tracks.map((track) => track.id),
        offlineIds: model.offlineIds,
      })
        ? "track.menu.removeOffline"
        : "track.menu.keepOffline",
    );
    return Menu(h, {
      props: {
        open: model.menuOpen,
        items: [
          { value: "next", label: t("track.menu.playNext") },
          { value: "enqueue", label: t("track.menu.enqueue") },
          { value: "radio", label: t("track.menu.radio") },
          ...(h.props.offline === true ? [{ value: "offline", label: offlineLabel }] : []),
          ...(Option.isSome(artistId)
            ? [{ value: "artist", label: t("track.menu.goArtist") }]
            : []),
        ],
        disabled: empty,
        side: "bottom",
        align: "end",
        collisionPadding: menuCollisionPadding,
      },
      onEmit: {
        Picked: ({ value }) => CollectionActionsMessage.PickedMenuItem({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined,
        RequestedOpen: () => CollectionActionsMessage.RequestedOpenMenu(),
        RequestedClose: () => CollectionActionsMessage.RequestedCloseMenu(),
      },
      view: (menu) =>
        h.div.class("page-actions").children(
          h.button
            .attr("type", "button")
            .class("btn", "btn-primary")
            .disabled(empty)
            .on("click", CollectionActionsMessage.ClickedPlay())
            .children(icon(h, playIcon), t("library.play")),
          h.button
            .attr("type", "button")
            .class("btn", "btn-secondary")
            .disabled(empty)
            .on("click", CollectionActionsMessage.ClickedShuffle())
            .children(icon(h, shuffleIcon), t("library.shuffle")),
          menu
            .trigger({
              element: h.button
                .attr("type", "button")
                .class("btn", "btn-ghost", "btn-icon")
                .attr("aria-label", t("library.more")),
            })
            .children(icon(h, moreIcon)),
          menu.positioner(h.div.class("menu-positioner")).children(
            menu.popup(h.div.class("menu-popup")).children(
              menu
                .item({ element: h.div.class("menu-item"), value: "next" })
                .children(t("track.menu.playNext")),
              menu
                .item({ element: h.div.class("menu-item"), value: "enqueue" })
                .children(t("track.menu.enqueue")),
              menu
                .item({ element: h.div.class("menu-item"), value: "radio" })
                .children(t("track.menu.radio")),
              h.props.offline === true &&
                menu
                  .item({ element: h.div.class("menu-item"), value: "offline" })
                  .children(offlineLabel),
              Option.isSome(artistId) &&
                menu
                  .linkItem({
                    element: h.a.class("menu-item").attr("href", artistHref(artistId.value)),
                    value: "artist",
                  })
                  .children(t("track.menu.goArtist")),
            ),
          ),
        ),
    });
  },
});
