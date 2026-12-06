import { Command, Component, Head, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Drawer } from "@effect/ui-kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { AppRoute } from "../app-route.ts";
import { PluginSlot } from "./plugin-slots.ts";
import { api } from "../lib/client.ts";
import type { CompactTrack } from "../lib/compact-track.ts";
import { countLabel, formatDuration, formatTotalDuration } from "../lib/format.ts";
import {
  cycleRate,
  cycleRepeat,
  jumpTo,
  next,
  player,
  previous,
  removeAt,
  retry,
  seekBy,
  seekTo,
  setVolume,
  toggleMute,
  togglePlay,
  toggleShuffle,
  type PlaybackStatus,
  type PlayerState,
  type RepeatMode,
} from "../lib/player.ts";
import {
  PlayerShortcutAction,
  StoredPlayerShortcuts,
  playerActionOf,
  playerChord,
  playerShortcutLabel,
  playerShortcutPreferences,
  shortcutAria,
  shortcutCaps,
  syncPlayerShortcuts,
  type ShortcutOverrides,
} from "../lib/player-shortcuts.ts";
import {
  goShortcuts,
  hasInteractiveFocus,
  hasOpenDialog,
  isApple,
  listShortcuts,
  navigationShortcuts,
  type Shortcut,
} from "../lib/shortcuts.ts";
import { audibleRoomOf, roomPlayback, RoomPlaybackState } from "../lib/room-playback.ts";
import { ShowToast } from "../lib/toast.ts";
import { CoverArt } from "./cover-art.ts";
import { PlaylistPicker } from "./playlist-picker.ts";
import { FavoriteButton, FavoriteChange, FavoriteKey, TrackFavorite } from "./favorite-button.ts";
import { HandoffPanel } from "./handoff-panel.ts";
import { LyricsPanel } from "./lyrics-panel.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";

const t = createTranslator("fr");

const Repeat = Schema.Literals(["off", "all", "one"]);
const Status = Schema.Literals(["idle", "loading", "ready", "error"]);
const OfflineFailover = Schema.Literals(["none", "looping", "paused"]);
const PanelVia = Schema.Literals(["pointer", "keyboard"]);

const VolumeStep = 0.05;
const SkipSeconds = 10;
const UpNextLimit = 12;

const ArtistLink = Schema.Struct({ id: Schema.String, name: Schema.String });

const NowPlaying = Schema.NullOr(
  Schema.Struct({
    trackId: Schema.String,
    title: Schema.String,
    artists: Schema.Array(ArtistLink),
    albumId: Schema.NullOr(Schema.String),
    albumTitle: Schema.NullOr(Schema.String),
    coverId: Schema.NullOr(Schema.String),
    durationMs: Schema.Number,
  }),
);

type NowPlayingTrack = NonNullable<typeof NowPlaying.Type>;

const UpNextEntry = Schema.Struct({
  position: Schema.Number,
  trackId: Schema.String,
  title: Schema.String,
  artists: Schema.String,
  durationMs: Schema.Number,
});

type UpNext = typeof UpNextEntry.Type;

export const PlayerBarMessage = UiSchema.TaggedEnum({
  ReadPlayer: {
    track: NowPlaying,
    playing: Schema.Boolean,
    status: Status,
    offlineFailover: Schema.optionalKey(OfflineFailover),
    position: Schema.Number,
    buffered: Schema.Number,
    volume: Schema.Number,
    volumeBoost: Schema.Boolean,
    muted: Schema.Boolean,
    rate: Schema.Number,
    shuffle: Schema.Boolean,
    repeat: Repeat,
    upNext: Schema.Array(UpNextEntry),
    queueLength: Schema.Number,
    currentIndex: Schema.Number,
    queueRemainingMs: Schema.Number,
    nextTitle: Schema.NullOr(Schema.String),
  },
  ClickedToggle: {},
  ClickedNext: {},
  ClickedPrevious: {},
  ClickedShuffle: {},
  ClickedRepeat: {},
  ClickedMute: {},
  ClickedRate: {},
  ClickedRetry: {},
  ClickedQueue: {},
  ClickedLyrics: {},
  ClickedDevices: {},
  ClickedHelp: {},
  ClickedPanelClose: {},
  ClickedDuration: {},
  ClickedAddToPlaylist: {},
  ClosedPlaylistPicker: {},
  ToggledFavorite: FavoriteChange,
  SucceededSaveFavorite: FavoriteKey,
  FailedSaveFavorite: FavoriteKey,
  RequestedOpenSheet: {},
  RequestedCloseSheet: {},
  SeekedBackward: {},
  SeekedForward: {},
  StartedScrub: { seconds: Schema.Number },
  CommittedScrub: { seconds: Schema.Number },
  ChangedVolume: { volume: Schema.Number },
  JumpedTo: { position: Schema.Number },
  RemovedFromQueue: { position: Schema.Number },
  ChangedShortcuts: { shortcuts: Schema.toType(StoredPlayerShortcuts) },
  PressedShortcut: { key: Schema.Union([PlayerShortcutAction, Schema.Literal("escape")]) },
  ChangedRoomPlayback: { playback: RoomPlaybackState },
});

type PlayerEvents = typeof PlayerBarMessage.Type;

const nowPlaying = (track: CompactTrack | null): typeof NowPlaying.Type =>
  track === null
    ? null
    : {
        trackId: track.id,
        title: track.title,
        artists: track.artists.map((artist) => ({ id: artist.id, name: artist.name })),
        albumId: track.albumId.length > 0 ? track.albumId : null,
        albumTitle: track.albumTitle ?? null,
        coverId: track.coverId,
        durationMs: track.durationMs,
      };

const upNextOf = (state: PlayerState): ReadonlyArray<UpNext> =>
  state.order.slice(state.cursor + 1, state.cursor + 1 + UpNextLimit).flatMap((position) => {
    const track = state.queue[position];
    if (track === undefined) return [];
    return [
      {
        position,
        trackId: track.id,
        title: track.title,
        artists: track.artists.map((artist) => artist.name).join(" · "),
        durationMs: track.durationMs,
      },
    ];
  });

const currentIndexOf = (state: PlayerState): number => (state.cursor >= 0 ? state.cursor + 1 : 0);

const queueRemainingOf = (state: PlayerState): number =>
  state.order
    .slice(state.cursor + 1)
    .reduce((total, position) => total + (state.queue[position]?.durationMs ?? 0), 0);

const nextTrackOf = (state: PlayerState): string | null =>
  state.queue[state.order[state.cursor + 1] ?? -1]?.title ?? null;

const fraction = (value: number, total: number): number => {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(1, Math.max(0, value / total));
};

const restartOrPrevious = (): void => {
  if (player.position() > 3) seekTo(0);
  else if (!previous()) seekTo(0);
};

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
const pauseIcon = ["M7 4h3v16H7zM14 4h3v16h-3z"];
const previousIcon = ["M19 20 9 12l10-8v16z", "M5 19V5"];
const nextIcon = ["m5 4 10 8-10 8V4z", "M19 5v14"];
const shuffleIcon = ["M16 3h5v5", "M4 20 21 3", "M21 16v5h-5", "m15 15 6 6", "m4 4 5 5"];
const repeatIcon = [
  "m17 2 4 4-4 4",
  "M3 11v-1a4 4 0 0 1 4-4h14",
  "m7 22-4-4 4-4",
  "M21 13v1a4 4 0 0 1-4 4H3",
];
const volumeLowIcon = ["M11 5 6 9H2v6h4l5 4V5z", "M15.5 9.5a4 4 0 0 1 0 5"];
const volumeHighIcon = [
  "M11 5 6 9H2v6h4l5 4V5z",
  "M15.5 9.5a4 4 0 0 1 0 5",
  "M18.5 6.5a8 8 0 0 1 0 11",
];
const muteIcon = ["M11 5 6 9H2v6h4l5 4V5z", "m22 9-6 6", "m16 9 6 6"];
const queueIcon = ["M8 6h13M8 12h13M8 18h13", "M3 6h.01M3 12h.01M3 18h.01"];
const lyricsIcon = ["M4 6h16", "M4 12h12", "M4 18h8", "M19 14v5a2 2 0 1 1-2-2h2"];
const devicesIcon = [
  "M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z",
  "M8 20h8",
  "M12 15v5",
];
const rewindIcon = ["M11 19 3 12l8-7v14z", "M21 19l-8-7 8-7v14z"];
const forwardIcon = ["m13 5 8 7-8 7V5z", "M3 5l8 7-8 7V5z"];
const helpIcon = [
  "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
  "M9.1 9a3 3 0 1 1 4.2 2.7c-.8.4-1.3 1.2-1.3 2.1v.2",
  "M12 17h.01",
];
const closeIcon = ["m18 6-12 12", "m6 6 12 12"];
const addToPlaylistIcon = ["M3 6h12", "M3 12h12", "M3 18h7", "M18 13v8", "M14 17h8"];
const chevronDownIcon = ["m6 9 6 6 6-6"];
const errorIcon = ["M12 8v5", "M12 16h.01", "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z"];

const volumeIconOf = (muted: boolean, volume: number): ReadonlyArray<string> =>
  muted || volume === 0 ? muteIcon : volume < 0.5 ? volumeLowIcon : volumeHighIcon;

const repeatLabel = (mode: RepeatMode): string => {
  switch (mode) {
    case "one":
      return t("player.repeatOne");
    case "all":
      return t("player.repeatAll");
    case "off":
      return t("player.repeatOff");
    default: {
      const _exhaustive: never = mode;
      return _exhaustive;
    }
  }
};

const rateNumber = (rate: number): string =>
  Number.isInteger(rate) ? String(rate) : String(rate).replace(".", ",");

const rateLabel = (rate: number): string => `${rateNumber(rate)}×`;

const capLabel = (cap: string): string => {
  if (cap === "Mod") return isApple ? "⌘" : "Ctrl";
  if (cap === "Alt") return isApple ? "⌥" : "Alt";
  if (cap === "Space") return t("player.key.space");
  if (cap === "Escape") return t("player.key.escape");
  if (cap === "Enter") return t("player.key.enter");
  return cap;
};

const favoriteKey = ({ userId, trackId }: { userId: string; trackId: string }) =>
  JSON.stringify([userId, trackId]);

class SaveFavorite extends Command.Service<SaveFavorite>()("player/SaveFavorite", {
  args: FavoriteChange,
  success: Schema.Void,
  error: ApiFailure,
  invalidates: ({ userId, trackId }) => [TrackFavorite.entry({ userId, trackId })],
}) {
  static readonly layer = this.toLayer(({ trackId, favorite }) =>
    fetchFailure(() => api.library.setFavorite({ trackId, favorite })),
  );
}

const TogglePlayback = Command.make("TogglePlayback", {}, () =>
  Effect.sync(() => {
    togglePlay();
    return Component.noop;
  }),
);

const SkipNext = Command.make("SkipNext", {}, () =>
  Effect.sync(() => {
    next();
    return Component.noop;
  }),
);

const SkipPrevious = Command.make("SkipPrevious", {}, () =>
  Effect.sync(() => {
    restartOrPrevious();
    return Component.noop;
  }),
);

const ToggleShuffleMode = Command.make("ToggleShuffleMode", {}, () =>
  Effect.sync(() => {
    toggleShuffle();
    return Component.noop;
  }),
);

const CycleRepeatMode = Command.make("CycleRepeatMode", {}, () =>
  Effect.sync(() => {
    cycleRepeat();
    return Component.noop;
  }),
);

export const CyclePlaybackRate = Command.make("CyclePlaybackRate", {}, () =>
  Effect.sync(() => {
    cycleRate();
    return Component.noop;
  }),
);

const ToggleMuteOutput = Command.make("ToggleMuteOutput", {}, () =>
  Effect.sync(() => {
    toggleMute();
    return Component.noop;
  }),
);

export const RetryStream = Command.make("RetryStream", {}, () =>
  Effect.sync(() => {
    retry();
    return Component.noop;
  }),
);

export const SeekToPosition = Command.make(
  "SeekToPosition",
  { args: { seconds: Schema.Number } },
  ({ seconds }) =>
    Effect.sync(() => {
      seekTo(seconds);
      return Component.noop;
    }),
);

export const SeekBySeconds = Command.make(
  "SeekBySeconds",
  { args: { delta: Schema.Number } },
  ({ delta }) =>
    Effect.sync(() => {
      seekBy(delta);
      return Component.noop;
    }),
);

const SetOutputVolume = Command.make(
  "SetOutputVolume",
  { args: { volume: Schema.Number } },
  ({ volume }) =>
    Effect.sync(() => {
      setVolume(volume);
      return Component.noop;
    }),
);

export const JumpToQueuePosition = Command.make(
  "JumpToQueuePosition",
  { args: { position: Schema.Number } },
  ({ position }) =>
    Effect.sync(() => {
      jumpTo(position);
      return Component.noop;
    }),
);

export const RemoveQueuePosition = Command.make(
  "RemoveQueuePosition",
  { args: { position: Schema.Number } },
  ({ position }) =>
    Effect.sync(() => {
      removeAt(position);
      return Component.noop;
    }),
);

const PlaybackShortcutKey = Schema.Literals([
  "space",
  "previous",
  "next",
  "louder",
  "quieter",
  "mute",
  "shuffle",
  "repeat",
  "rate",
]);

const RunShortcut = Command.make("RunShortcut", { args: { key: PlaybackShortcutKey } }, ({ key }) =>
  Effect.sync(() => {
    switch (key) {
      case "space":
        togglePlay();
        break;
      case "next":
        next();
        break;
      case "previous":
        restartOrPrevious();
        break;
      case "louder":
        setVolume(player.volume() + VolumeStep);
        break;
      case "quieter":
        setVolume(player.volume() - VolumeStep);
        break;
      case "mute":
        toggleMute();
        break;
      case "shuffle":
        toggleShuffle();
        break;
      case "repeat":
        cycleRepeat();
        break;
      case "rate":
        cycleRate();
        break;
      default: {
        const _exhaustive: never = key;
        return _exhaustive;
      }
    }
    return Component.noop;
  }),
);

const changeMessage = (state: PlayerState): PlayerEvents => {
  const track = state.queue[state.order[state.cursor] ?? -1] ?? null;
  return PlayerBarMessage.ReadPlayer({
    track: nowPlaying(track),
    playing: state.playing,
    status: state.status,
    offlineFailover: state.offlineFailover,
    position: state.position,
    buffered: state.buffered,
    volume: state.volume,
    volumeBoost: state.volumeBoost,
    muted: state.muted,
    rate: state.rate,
    shuffle: state.shuffle,
    repeat: state.repeat,
    upNext: upNextOf(state),
    queueLength: state.queue.length,
    currentIndex: currentIndexOf(state),
    queueRemainingMs: queueRemainingOf(state),
    nextTitle: nextTrackOf(state),
  });
};

const playerFeed = (): Stream.Stream<PlayerEvents> =>
  player.changes().pipe(Stream.map(changeMessage));

const statusLabel = (status: PlaybackStatus, playing: boolean): string => {
  if (status === "error") return t("player.failed");
  if (status === "loading") return t("player.buffering");
  return playing ? t("player.pause") : t("player.play");
};

const albumHref = (track: NowPlayingTrack): string | null =>
  track.albumId === null ? null : `/albums/${encodeURIComponent(track.albumId)}`;

const coverOf = <Msg>(h: Html.H<Msg>, track: NowPlayingTrack, size: "sm" | "lg") =>
  CoverArt(h, {
    kind: "album",
    id: track.albumId ?? track.trackId,
    coverId: track.coverId,
    title: track.albumTitle ?? track.title,
    size,
    priority: "eager",
  });

const artistsText = (track: NowPlayingTrack): string =>
  track.artists.map((artist) => artist.name).join(" · ");

const keyCaps = <Msg>(h: Html.H<Msg>, combo: ReadonlyArray<string>) =>
  combo.map((cap) => h.kbd.class("kbd").children(capLabel(cap)));

const shortcutRow = <Msg>(h: Html.H<Msg>, shortcut: Shortcut) =>
  h.div
    .class("shortcut-row")
    .children(
      h.dt.children(
        shortcut.combos.flatMap((combo, index) =>
          index === 0
            ? keyCaps(h, combo)
            : [
                h.span.class("shortcut-or").attr("aria-hidden", "true").children("/"),
                ...keyCaps(h, combo),
              ],
        ),
      ),
      h.dd.children(
        t(shortcut.label),
        shortcut.scope !== undefined && h.span.class("muted").children(` · ${t(shortcut.scope)}`),
      ),
    );

const goRow = <Msg>(h: Html.H<Msg>, shortcut: (typeof goShortcuts)[number]) =>
  h.div
    .key(`g-${shortcut.key}`)
    .class("shortcut-row")
    .children(
      h.dt.children(
        h.kbd.class("kbd").children("G"),
        h.span.class("shortcut-then").children(t("player.help.then")),
        h.kbd.class("kbd").children(shortcut.key.toUpperCase()),
      ),
      h.dd.children(t("player.help.go", { place: t(shortcut.place) })),
    );

const shortcutGroup = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly rows: ReadonlyArray<ReturnType<typeof shortcutRow<Msg>>>;
  },
) =>
  h.section
    .class("shortcut-group")
    .children(
      h.h3.class("shortcut-group-title").children(options.title),
      h.dl.children(options.rows),
    );

const helpContent = <Msg>(h: Html.H<Msg>, overrides: ShortcutOverrides) =>
  h.div.class("shortcut-columns").children(
    shortcutGroup(h, {
      title: t("player.help.playback"),
      rows: [
        ...PlayerShortcutAction.literals.flatMap((action) => {
          const chord = playerChord(overrides, action);
          return chord === null
            ? []
            : [
                shortcutRow(h, {
                  label: playerShortcutLabel(action),
                  combos: [shortcutCaps(chord)],
                }).key(action),
              ];
        }),
        shortcutRow(h, { label: "player.help.close", combos: [["Escape"]] }).key("escape"),
      ],
    }),
    h.div.class("shortcut-stack").children(
      shortcutGroup(h, {
        title: t("player.help.navigation"),
        rows: [
          ...navigationShortcuts.map((shortcut) => shortcutRow(h, shortcut).key(shortcut.label)),
          ...goShortcuts.map((shortcut) => goRow(h, shortcut)),
        ],
      }),
      shortcutGroup(h, {
        title: t("player.help.lists"),
        rows: listShortcuts.map((shortcut) => shortcutRow(h, shortcut).key(shortcut.label)),
      }),
    ),
  );

const PlayerBarDefinition = Html.component({
  name: "PlayerBar",
  props: Schema.Struct({ userId: Schema.optionalKey(Schema.String) }),
  model: Schema.Struct({
    track: NowPlaying,
    playing: Schema.Boolean,
    status: Status,
    offlineFailover: OfflineFailover,
    position: Schema.Number,
    buffered: Schema.Number,
    volume: Schema.Number,
    volumeBoost: Schema.Boolean,
    muted: Schema.Boolean,
    rate: Schema.Number,
    shuffle: Schema.Boolean,
    repeat: Repeat,
    upNext: Schema.Array(UpNextEntry),
    queueLength: Schema.Number,
    currentIndex: Schema.Number,
    queueRemainingMs: Schema.Number,
    nextTitle: Schema.NullOr(Schema.String),
    scrub: Schema.NullOr(Schema.Number),
    showRemaining: Schema.Boolean,
    queueOpen: Schema.Boolean,
    lyricsOpen: Schema.Boolean,
    devicesOpen: Schema.Boolean,
    helpOpen: Schema.Boolean,
    panelVia: PanelVia,
    sheetOpen: Schema.Boolean,
    savingFavorites: Schema.Array(Schema.String),
    optimisticFavorites: Schema.Array(
      Schema.Struct({ key: Schema.String, favorite: Schema.Boolean }),
    ),
    playlistPicker: Schema.NullOr(Schema.Struct({ trackId: Schema.String, title: Schema.String })),
    shortcuts: Schema.toType(StoredPlayerShortcuts),
    roomId: Schema.NullOr(Schema.String),
  }),
  message: PlayerBarMessage,
  restore: false,
}).make({
  init: () => {
    const state = player.state();
    return {
      track: nowPlaying(player.current()),
      playing: state.playing,
      status: state.status,
      offlineFailover: state.offlineFailover,
      position: state.position,
      buffered: state.buffered,
      volume: state.volume,
      volumeBoost: state.volumeBoost,
      muted: state.muted,
      rate: state.rate,
      shuffle: state.shuffle,
      repeat: state.repeat,
      upNext: upNextOf(state),
      queueLength: state.queue.length,
      currentIndex: currentIndexOf(state),
      queueRemainingMs: queueRemainingOf(state),
      nextTitle: nextTrackOf(state),
      scrub: null,
      showRemaining: false,
      queueOpen: false,
      lyricsOpen: false,
      devicesOpen: false,
      helpOpen: false,
      panelVia: "pointer",
      sheetOpen: false,
      savingFavorites: [],
      optimisticFavorites: [],
      playlistPicker: null,
      shortcuts: playerShortcutPreferences.get(),
      roomId: audibleRoomOf(roomPlayback.current()),
    };
  },
  head: ({ model }) =>
    model.playing && model.track !== null
      ? [Head.title(t("player.pageTitle", { title: model.track.title }))]
      : [],
  update: ($, message) =>
    PlayerBarMessage.match(message, {
      ReadPlayer: (played) =>
        $.evolve({
          ...played,
          offlineFailover: played.offlineFailover ?? $.model.offlineFailover,
          scrub: played.track?.trackId === $.model.track?.trackId ? $.model.scrub : null,
          sheetOpen: played.track === null ? false : $.model.sheetOpen,
          playlistPicker: played.track === null ? null : $.model.playlistPicker,
        }),
      ClickedToggle: () => $.run(TogglePlayback.make()),
      ClickedNext: () => $.run(SkipNext.make()),
      ClickedPrevious: () => $.run(SkipPrevious.make()),
      ClickedShuffle: () => $.run(ToggleShuffleMode.make()),
      ClickedRepeat: () => $.run(CycleRepeatMode.make()),
      ClickedMute: () => $.run(ToggleMuteOutput.make()),
      ClickedRate: () => $.run(CyclePlaybackRate.make()),
      ClickedRetry: () => $.run(RetryStream.make()),
      ClickedQueue: () =>
        $.evolve({
          queueOpen: !$.model.queueOpen,
          lyricsOpen: false,
          devicesOpen: false,
          helpOpen: false,
          panelVia: "pointer",
        }),
      ClickedLyrics: () =>
        $.evolve({
          lyricsOpen: !$.model.lyricsOpen,
          queueOpen: false,
          devicesOpen: false,
          helpOpen: false,
          panelVia: "pointer",
        }),
      ClickedDevices: () =>
        $.evolve({
          devicesOpen: !$.model.devicesOpen,
          queueOpen: false,
          lyricsOpen: false,
          helpOpen: false,
          panelVia: "pointer",
        }),
      ClickedHelp: () =>
        $.evolve({
          helpOpen: !$.model.helpOpen,
          queueOpen: false,
          lyricsOpen: false,
          devicesOpen: false,
          panelVia: "pointer",
        }),
      ClickedPanelClose: () =>
        $.evolve({ queueOpen: false, lyricsOpen: false, devicesOpen: false, helpOpen: false }),
      ClickedDuration: () => $.evolve({ showRemaining: !$.model.showRemaining }),
      ClickedAddToPlaylist: () =>
        $.model.track === null
          ? $.model
          : $.evolve({
              playlistPicker: { trackId: $.model.track.trackId, title: $.model.track.title },
            }),
      ClosedPlaylistPicker: () => $.evolve({ playlistPicker: null }),
      ToggledFavorite: ({ userId, trackId, favorite }) => {
        if (userId !== $.props.userId || trackId !== $.model.track?.trackId) return $.model;
        const key = favoriteKey({ userId, trackId });
        if ($.model.savingFavorites.includes(key)) return $.model;
        return $.evolve({
          savingFavorites: [...$.model.savingFavorites, key],
          optimisticFavorites: [
            ...$.model.optimisticFavorites.filter((entry) => entry.key !== key),
            { key, favorite },
          ],
        }).run(
          SaveFavorite.make({ userId, trackId, favorite }).pipe(
            Command.match({
              onSuccess: () => PlayerBarMessage.SucceededSaveFavorite({ userId, trackId }),
              onFailure: () => PlayerBarMessage.FailedSaveFavorite({ userId, trackId }),
            }),
            Command.afterRefetch("5 seconds"),
          ),
        );
      },
      SucceededSaveFavorite: (target) => {
        const key = favoriteKey(target);
        return $.evolve({
          savingFavorites: $.model.savingFavorites.filter((item) => item !== key),
          optimisticFavorites: $.model.optimisticFavorites.filter((entry) => entry.key !== key),
        });
      },
      FailedSaveFavorite: (target) => {
        const key = favoriteKey(target);
        const step = $.evolve({
          savingFavorites: $.model.savingFavorites.filter((item) => item !== key),
          optimisticFavorites: $.model.optimisticFavorites.filter((entry) => entry.key !== key),
        });
        return target.userId === $.props.userId
          ? step.run(ShowToast.make({ message: t("player.favoriteFailed"), tone: "danger" }))
          : step;
      },
      RequestedOpenSheet: () =>
        $.evolve({
          sheetOpen: true,
          queueOpen: false,
          lyricsOpen: false,
          devicesOpen: false,
          helpOpen: false,
        }),
      RequestedCloseSheet: () => $.evolve({ sheetOpen: false }),
      SeekedBackward: () => $.run(SeekBySeconds.make({ delta: -SkipSeconds })),
      SeekedForward: () => $.run(SeekBySeconds.make({ delta: SkipSeconds })),
      StartedScrub: ({ seconds }) => $.evolve({ scrub: seconds }),
      CommittedScrub: ({ seconds }) =>
        $.evolve({ scrub: null }).run(SeekToPosition.make({ seconds })),
      ChangedVolume: ({ volume }) => $.run(SetOutputVolume.make({ volume })),
      JumpedTo: ({ position }) =>
        $.evolve({ queueOpen: false }).run(JumpToQueuePosition.make({ position })),
      RemovedFromQueue: ({ position }) => $.run(RemoveQueuePosition.make({ position })),
      ChangedShortcuts: ({ shortcuts }) => $.evolve({ shortcuts }),
      ChangedRoomPlayback: ({ playback }) => $.evolve({ roomId: audibleRoomOf(playback) }),
      PressedShortcut: ({ key }) => {
        switch (key) {
          case "escape":
            return $.evolve({
              queueOpen: false,
              lyricsOpen: false,
              devicesOpen: false,
              helpOpen: false,
            });
          case "queue":
            return $.model.track === null
              ? $.model
              : $.evolve({
                  queueOpen: !$.model.queueOpen,
                  lyricsOpen: false,
                  devicesOpen: false,
                  helpOpen: false,
                  panelVia: "keyboard",
                });
          case "help":
            return $.evolve({
              helpOpen: !$.model.helpOpen,
              queueOpen: false,
              lyricsOpen: false,
              devicesOpen: false,
              panelVia: "keyboard",
            });
          case "space":
          case "previous":
          case "next":
          case "louder":
          case "quieter":
          case "mute":
          case "shuffle":
          case "repeat":
          case "rate":
            return $.run(RunShortcut.make({ key }));
          default: {
            const _exhaustive: never = key;
            return _exhaustive;
          }
        }
      },
    }),
  subscriptions: ({ model }) => [
    Subscription.make("player", playerFeed()),
    Subscription.make("player-shortcut-storage", syncPlayerShortcuts),
    Subscription.make(
      "player-room",
      roomPlayback
        .changes()
        .pipe(Stream.map((playback) => PlayerBarMessage.ChangedRoomPlayback({ playback }))),
    ),
    Subscription.make(
      "player-shortcuts",
      playerShortcutPreferences.changes.pipe(
        Stream.map((shortcuts) => PlayerBarMessage.ChangedShortcuts({ shortcuts })),
      ),
    ),
    HtmlSubscription.onDocument(
      "keydown",
      (key) => {
        if (
          key.modal ||
          hasOpenDialog() ||
          key.defaultPrevented ||
          key.editable ||
          key.ctrl ||
          key.meta ||
          key.repeat ||
          key.composing
        )
          return undefined;
        if (key.key === " " && !key.alt && hasInteractiveFocus()) return undefined;
        const shortcut =
          key.key === "Escape" && !key.alt ? "escape" : playerActionOf(model.shortcuts, key);
        if (shortcut === undefined) return undefined;
        if (shortcut === "queue" && model.track === null) return undefined;
        if (
          shortcut === "escape" &&
          !model.queueOpen &&
          !model.lyricsOpen &&
          !model.devicesOpen &&
          !model.helpOpen
        )
          return undefined;
        return PlayerBarMessage.PressedShortcut({ key: shortcut });
      },
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const ariaShortcut = (action: PlayerShortcutAction) =>
      shortcutAria(playerChord(model.shortcuts, action));
    const helpDialog = (floating: boolean) =>
      h.div
        .class("player-panel", "player-panel--help")
        .style(floating ? { position: "fixed", bottom: "var(--space-3)" } : {})
        .attr("role", "dialog")
        .attr("aria-label", t("player.shortcutsTitle"))
        .attr("data-via", model.panelVia)
        .children(
          h.div
            .class("player-panel-head")
            .children(
              h.span.children(t("player.shortcutsTitle")),
              h.button
                .attr("type", "button")
                .class("player-panel-close")
                .attr("aria-label", t("player.closePanel"))
                .on("click", PlayerBarMessage.ClickedPanelClose())
                .children(icon(h, closeIcon)),
            ),
          helpContent(h, model.shortcuts),
        );

    const track = model.track;
    if (track === null) {
      return h.div.class("player-idle").children(
        h.button
          .attr("type", "button")
          .class("player-btn", "player-idle-devices", model.devicesOpen && "active")
          .attr("aria-expanded", model.devicesOpen ? "true" : "false")
          .attr("aria-label", t("player.devices"))
          .attr("title", t("player.devices"))
          .on("click", PlayerBarMessage.ClickedDevices())
          .children(icon(h, devicesIcon)),
        model.devicesOpen
          ? HandoffPanel(h, {
              props: { canPublish: false },
              onEmit: { RequestedClose: () => PlayerBarMessage.ClickedPanelClose() },
            })
          : h.span.attr("hidden", ""),
        model.helpOpen ? helpDialog(true) : h.span.attr("hidden", ""),
      );
    }
    const duration = Math.max(track.durationMs, 1000) / 1000;
    const shown = model.scrub ?? model.position;
    const played = fraction(shown, duration);
    const effectiveVolume = model.muted ? 0 : model.volume;
    const hasNext = model.nextTitle !== null || model.repeat !== "off";
    const nextLabel =
      model.nextTitle === null ? t("player.next") : t("player.nextUp", { title: model.nextTitle });
    const album = albumHref(track);
    const queueLabel =
      model.currentIndex > 0
        ? `${t("player.queue", { count: model.queueLength })} · ${t("player.position", {
            index: model.currentIndex,
            total: model.queueLength,
          })}`
        : t("player.queue", { count: model.queueLength });

    const playButton = (extra: string | false) =>
      model.status === "error"
        ? h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--play", "player-btn--error", extra)
            .attr("aria-label", t("player.retry"))
            .attr("title", t("player.retry"))
            .on("click", PlayerBarMessage.ClickedRetry())
            .children(icon(h, errorIcon))
        : h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--play", model.status === "loading" && "loading", extra)
            .attr("aria-label", model.playing ? t("player.pause") : t("player.play"))
            .attr("title", model.playing ? t("player.pause") : t("player.play"))
            .attr("aria-keyshortcuts", ariaShortcut("space"))
            .on("click", PlayerBarMessage.ClickedToggle())
            .children(icon(h, model.playing ? pauseIcon : playIcon));

    const nextButton = (extra: string | false) =>
      h.button
        .attr("type", "button")
        .class("player-btn", "player-btn--step", extra)
        .attr("aria-disabled", hasNext ? "false" : "true")
        .attr("aria-label", nextLabel)
        .attr("aria-keyshortcuts", ariaShortcut("next"))
        .attr("title", nextLabel)
        .on("click", PlayerBarMessage.ClickedNext())
        .children(icon(h, nextIcon));

    const transport = h.div.class("player-transport").children(
      h.button
        .attr("type", "button")
        .class("player-btn", "player-btn--mode", model.shuffle && "active")
        .attr("aria-pressed", model.shuffle ? "true" : "false")
        .attr("aria-label", t("player.shuffle"))
        .attr("aria-keyshortcuts", ariaShortcut("shuffle"))
        .attr("title", t("player.shuffle"))
        .on("click", PlayerBarMessage.ClickedShuffle())
        .children(icon(h, shuffleIcon)),
      h.button
        .attr("type", "button")
        .class("player-btn", "player-btn--step")
        .attr("aria-label", t("player.previous"))
        .attr("aria-keyshortcuts", ariaShortcut("previous"))
        .attr("title", t("player.previous"))
        .on("click", PlayerBarMessage.ClickedPrevious())
        .children(icon(h, previousIcon)),
      h.button
        .attr("type", "button")
        .class("player-btn", "player-btn--skip")
        .attr("aria-label", t("player.seekBack"))
        .attr("title", t("player.seekBack"))
        .on("click", PlayerBarMessage.SeekedBackward())
        .children(icon(h, rewindIcon)),
      playButton(false),
      h.button
        .attr("type", "button")
        .class("player-btn", "player-btn--skip")
        .attr("aria-label", t("player.seekForward"))
        .attr("title", t("player.seekForward"))
        .on("click", PlayerBarMessage.SeekedForward())
        .children(icon(h, forwardIcon)),
      nextButton(false),
      h.button
        .attr("type", "button")
        .class("player-btn", "player-btn--mode", model.repeat !== "off" && "active")
        .attr("aria-pressed", model.repeat !== "off" ? "true" : "false")
        .attr("aria-label", repeatLabel(model.repeat))
        .attr("aria-keyshortcuts", ariaShortcut("repeat"))
        .attr("title", repeatLabel(model.repeat))
        .on("click", PlayerBarMessage.ClickedRepeat())
        .children(
          icon(h, repeatIcon),
          model.repeat === "one"
            ? h.span.class("player-badge").attr("aria-hidden", "true").children("1")
            : h.span.attr("hidden", ""),
        ),
    );

    const timeline = h.div.class("player-timeline").children(
      h.span.class("player-time").children(formatDuration(shown)),
      h.div.class("player-seek-bar").children(
        h.div
          .class("player-seek-track")
          .attr("aria-hidden", "true")
          .children(
            h.div
              .class("player-seek-buffer")
              .style({ transform: `scaleX(${fraction(model.buffered, duration)})` }),
            h.div.class("player-seek-played").style({ transform: `scaleX(${played})` }),
          ),
        h.div
          .class("player-seek-rail")
          .attr("aria-hidden", "true")
          .style({ transform: `translateX(${played * 100}%)` })
          .children(h.div.class("player-seek-thumb")),
        h.input
          .class("player-range", "player-range--overlay")
          .attr("type", "range")
          .attr("min", "0")
          .attr("max", String(Math.round(duration)))
          .attr("step", "1")
          .attr("data-swipe-ignore", "")
          .attr("aria-label", t("player.seek"))
          .attr("aria-valuetext", `${formatDuration(shown)} / ${formatDuration(duration)}`)
          .value(String(Math.min(Math.round(shown), Math.round(duration))))
          .on("input", ({ value }) => PlayerBarMessage.StartedScrub({ seconds: Number(value) }))
          .on("change", ({ value }) => PlayerBarMessage.CommittedScrub({ seconds: Number(value) })),
      ),
      h.button
        .attr("type", "button")
        .class("player-time", "player-time--duration")
        .attr("aria-label", model.showRemaining ? t("player.elapsed") : t("player.remaining"))
        .attr("title", model.showRemaining ? t("player.elapsed") : t("player.remaining"))
        .on("click", PlayerBarMessage.ClickedDuration())
        .children(
          model.showRemaining
            ? `-${formatDuration(Math.max(0, duration - shown))}`
            : formatDuration(duration),
        ),
    );

    const rateButton = h.button
      .attr("type", "button")
      .class("player-btn", "player-btn--rate", model.rate !== 1 && "active")
      .attr("aria-label", t("player.rateValue", { value: rateNumber(model.rate) }))
      .attr("aria-keyshortcuts", ariaShortcut("rate"))
      .attr("title", t("player.rate"))
      .on("click", PlayerBarMessage.ClickedRate())
      .children(rateLabel(model.rate));

    const volumeGroup = h.div.class("player-volume-group").children(
      h.button
        .attr("type", "button")
        .class("player-btn", model.muted && "active")
        .attr("aria-pressed", model.muted ? "true" : "false")
        .attr("aria-label", model.muted ? t("player.unmute") : t("player.mute"))
        .attr("aria-keyshortcuts", ariaShortcut("mute"))
        .attr("title", model.muted ? t("player.unmute") : t("player.mute"))
        .on("click", PlayerBarMessage.ClickedMute())
        .children(icon(h, volumeIconOf(model.muted, model.volume))),
      h.input
        .class("player-range", "player-volume")
        .attr("type", "range")
        .attr("min", "0")
        .attr("max", model.volumeBoost ? "2" : "1")
        .attr("step", "0.01")
        .attr("aria-label", t("player.volume"))
        .attr(
          "aria-keyshortcuts",
          [ariaShortcut("louder"), ariaShortcut("quieter")].filter(Boolean).join(" ") || undefined,
        )
        .attr(
          "aria-valuetext",
          t("player.volumeValue", { value: Math.round(effectiveVolume * 100) }),
        )
        .attr("title", t("player.volumeValue", { value: Math.round(effectiveVolume * 100) }))
        .value(String(effectiveVolume))
        .on("input", ({ value }) => PlayerBarMessage.ChangedVolume({ volume: Number(value) })),
    );

    const albumClass = track.artists.length > 0 ? "player-album" : "player-artist";
    const byline = h.div.class("player-byline").children(
      track.artists.flatMap((artist, index) => [
        index > 0 ? h.span.class("player-sep").attr("aria-hidden", "true").children("·") : null,
        h.a
          .key(artist.id)
          .class("player-artist")
          .attr("href", `/artists/${encodeURIComponent(artist.id)}`)
          .attr("title", t("player.openArtist", { name: artist.name }))
          .children(artist.name),
      ]),
      track.albumTitle === null
        ? null
        : album === null
          ? h.span.class(albumClass).attr("title", track.albumTitle).children(track.albumTitle)
          : h.a
              .class(albumClass)
              .attr("href", album)
              .attr("title", t("player.openAlbum", { title: track.albumTitle }))
              .children(track.albumTitle),
    );

    const favorite = (surface: "desktop" | "mobile") => {
      if (h.props.userId === undefined) return undefined;
      const target = { userId: h.props.userId, trackId: track.trackId };
      const key = favoriteKey(target);
      const optimistic = model.optimisticFavorites.find((entry) => entry.key === key)?.favorite;
      return FavoriteButton(h, {
        key: `${surface}:${key}`,
        props: {
          ...target,
          saving: model.savingFavorites.includes(key),
          ...(optimistic !== undefined ? { optimistic } : {}),
        },
        onEmit: { Toggled: PlayerBarMessage.ToggledFavorite },
      });
    };

    const addToPlaylist = h.button
      .attr("type", "button")
      .class("player-btn", model.playlistPicker !== null && "active")
      .attr("aria-haspopup", "dialog")
      .attr("aria-expanded", model.playlistPicker !== null ? "true" : "false")
      .attr("aria-label", t("track.menu.addToPlaylist"))
      .attr("title", t("track.menu.addToPlaylist"))
      .on("click", PlayerBarMessage.ClickedAddToPlaylist())
      .children(icon(h, addToPlaylistIcon));

    const now = h.div.class("player-now").children(
      album === null
        ? h.span.class("player-cover").children(coverOf(h, track, "sm"))
        : h.a
            .class("player-cover")
            .attr("href", album)
            .attr("aria-label", t("player.openAlbum", { title: track.albumTitle ?? track.title }))
            .children(coverOf(h, track, "sm")),
      h.div.class("player-meta").children(
        album === null
          ? h.span.class("player-title").attr("title", track.title).children(track.title)
          : h.a
              .class("player-title")
              .attr("href", album)
              .attr("title", track.title)
              .children(track.title),
        byline,
        model.roomId !== null &&
          h.a
            .class("player-room-badge")
            .attr("href", AppRoute.printPath(AppRoute.Room({ params: { roomId: model.roomId } })))
            .attr("title", t("room.playerBadgeHint"))
            .children(t("room.playerBadge")),
        PluginSlot(h, { props: { slot: "player.badge" } }),
      ),
      favorite("desktop"),
      addToPlaylist,
    );

    const side = h.div.class("player-side").children(
      rateButton,
      h.button
        .attr("type", "button")
        .class("player-btn", model.queueOpen && "active")
        .attr("aria-expanded", model.queueOpen ? "true" : "false")
        .attr("aria-label", queueLabel)
        .attr("aria-keyshortcuts", ariaShortcut("queue"))
        .attr("title", queueLabel)
        .on("click", PlayerBarMessage.ClickedQueue())
        .children(
          icon(h, queueIcon),
          h.span
            .class("player-btn-badge")
            .attr("aria-hidden", "true")
            .children(String(model.queueLength)),
        ),
      h.button
        .attr("type", "button")
        .class("player-btn", model.lyricsOpen && "active")
        .attr("aria-expanded", model.lyricsOpen ? "true" : "false")
        .attr("aria-label", t("player.lyrics"))
        .attr("title", t("player.lyrics"))
        .on("click", PlayerBarMessage.ClickedLyrics())
        .children(icon(h, lyricsIcon)),
      h.button
        .attr("type", "button")
        .class("player-btn", model.devicesOpen && "active")
        .attr("aria-expanded", model.devicesOpen ? "true" : "false")
        .attr("aria-label", t("player.devices"))
        .attr("title", t("player.devices"))
        .on("click", PlayerBarMessage.ClickedDevices())
        .children(icon(h, devicesIcon)),
      h.button
        .attr("type", "button")
        .class("player-btn", "player-btn--help", model.helpOpen && "active")
        .attr("aria-expanded", model.helpOpen ? "true" : "false")
        .attr("aria-label", t("player.shortcutsTitle"))
        .attr("aria-keyshortcuts", ariaShortcut("help"))
        .attr("title", t("player.shortcutsTitle"))
        .on("click", PlayerBarMessage.ClickedHelp())
        .children(icon(h, helpIcon)),
      h.span.class("player-divider").attr("aria-hidden", "true"),
      volumeGroup,
    );

    const mini = Drawer(h, {
      props: { open: model.sheetOpen, swipeDirection: "down" },
      onEmit: {
        RequestedOpen: () => PlayerBarMessage.RequestedOpenSheet(),
        RequestedClose: () => PlayerBarMessage.RequestedCloseSheet(),
        Settled: () => undefined,
        Snapped: () => undefined,
      },
      view: (sheet) =>
        h.div.class("player-mini").children(
          h.div
            .class("player-mini-progress")
            .attr("aria-hidden", "true")
            .children(
              h.div.class("player-mini-progress-fill").style({ transform: `scaleX(${played})` }),
            ),
          sheet
            .trigger(
              h.button
                .attr("type", "button")
                .class("player-mini-open")
                .attr("aria-label", t("player.openNowPlaying", { title: track.title })),
            )
            .children(
              coverOf(h, track, "sm"),
              h.span
                .class("player-mini-meta")
                .children(
                  h.span.class("player-mini-title").children(track.title),
                  h.span.class("player-mini-artists").children(artistsText(track)),
                ),
            ),
          playButton("player-btn--mini"),
          nextButton("player-btn--mini-next"),
          sheet.portal(h.dialog.class("player-sheet-dialog"))?.children(
            sheet.backdrop(h.div.class("player-sheet-backdrop")),
            sheet.viewport(h.div.class("player-sheet-viewport")).children(
              sheet.popup(h.div.class("player-sheet")).children(
                h.div.class("player-sheet-grabber").attr("aria-hidden", "true"),
                h.div
                  .class("player-sheet-head")
                  .children(
                    sheet
                      .close(
                        h.button
                          .attr("type", "button")
                          .class("player-btn")
                          .attr("aria-label", t("player.closeNowPlaying")),
                      )
                      .children(icon(h, chevronDownIcon)),
                    sheet.title(h.h2.class("player-sheet-title")).children(t("player.nowPlaying")),
                    h.a
                      .class("player-btn")
                      .attr("href", "/queue")
                      .attr("aria-label", t("player.openQueue"))
                      .on("click", PlayerBarMessage.RequestedCloseSheet())
                      .children(icon(h, queueIcon)),
                  ),
                h.div.class("player-sheet-cover").children(coverOf(h, track, "lg")),
                h.div.class("player-sheet-meta").children(
                  album === null
                    ? h.p.class("player-sheet-track").children(track.title)
                    : h.a
                        .class("player-sheet-track")
                        .attr("href", album)
                        .on("click", PlayerBarMessage.RequestedCloseSheet())
                        .children(track.title),
                  h.p.class("player-sheet-artists").children(
                    track.artists.flatMap((artist, index) => [
                      index > 0
                        ? h.span.class("player-sep").attr("aria-hidden", "true").children("·")
                        : null,
                      h.a
                        .key(artist.id)
                        .class("player-sheet-artist")
                        .attr("href", `/artists/${encodeURIComponent(artist.id)}`)
                        .on("click", PlayerBarMessage.RequestedCloseSheet())
                        .children(artist.name),
                    ]),
                  ),
                ),
                timeline,
                transport,
                h.div.class("player-sheet-tools").children(
                  favorite("mobile"),
                  addToPlaylist,
                  rateButton,
                  h.button
                    .attr("type", "button")
                    .class("player-btn", model.devicesOpen && "active")
                    .attr("aria-expanded", model.devicesOpen ? "true" : "false")
                    .attr("aria-label", t("player.devices"))
                    .attr("title", t("player.devices"))
                    .on("click", PlayerBarMessage.ClickedDevices())
                    .children(icon(h, devicesIcon)),
                  volumeGroup,
                ),
              ),
            ),
          ),
        ),
    });

    const offlineBanner =
      model.offlineFailover === "none"
        ? null
        : h.div
            .class("player-offline-banner")
            .attr("role", "status")
            .attr("aria-live", "polite")
            .children(
              h.span.children(
                model.offlineFailover === "paused"
                  ? t("player.offline.paused")
                  : t("player.offline.looping"),
              ),
              model.offlineFailover === "paused" &&
                h.button
                  .attr("type", "button")
                  .class("btn btn-secondary btn-sm")
                  .on("click", PlayerBarMessage.ClickedRetry())
                  .children(t("player.offline.retry")),
            );

    return h.footer.class("player").children(
      offlineBanner,
      h.span
        .class("visually-hidden")
        .attr("role", "status")
        .attr("aria-live", "polite")
        .children(
          model.currentIndex > 0
            ? `${t("player.position", { index: model.currentIndex, total: model.queueLength })} — ${track.title} — ${statusLabel(model.status, model.playing)}`
            : `${track.title} — ${statusLabel(model.status, model.playing)}`,
        ),
      now,
      h.div.class("player-center").children(transport, timeline),
      side,
      mini,
      model.queueOpen
        ? h.div
            .class("player-panel", "player-panel--queue")
            .attr("role", "dialog")
            .attr("aria-label", t("player.upNext"))
            .attr("data-via", model.panelVia)
            .children(
              h.div
                .class("player-panel-head")
                .children(
                  h.span.children(t("player.upNext")),
                  h.button
                    .attr("type", "button")
                    .class("player-panel-close")
                    .attr("aria-label", t("player.closePanel"))
                    .on("click", PlayerBarMessage.ClickedPanelClose())
                    .children(icon(h, closeIcon)),
                ),
              h.p
                .class("player-panel-summary")
                .children(
                  `${countLabel({ count: Math.max(0, model.queueLength - model.currentIndex), noun: "tracks" })} · ${formatTotalDuration(model.queueRemainingMs / 1000)}`,
                ),
              model.upNext.length === 0
                ? h.p.class("player-panel-empty").children(t("queue.empty"))
                : h.ol.class("player-panel-list").children(
                    model.upNext.map((entry) =>
                      h.li
                        .key(`${entry.trackId}:${entry.position}`)
                        .class("player-panel-row")
                        .children(
                          h.button
                            .attr("type", "button")
                            .class("player-panel-title")
                            .attr("aria-label", t("player.skipTo", { title: entry.title }))
                            .on("click", PlayerBarMessage.JumpedTo({ position: entry.position }))
                            .children(
                              h.span.children(entry.title),
                              h.small.children(entry.artists),
                            ),
                          h.span
                            .class("player-panel-time")
                            .children(formatDuration(entry.durationMs / 1000)),
                          h.button
                            .attr("type", "button")
                            .class("player-panel-remove")
                            .attr("aria-label", t("player.removeFromQueue", { title: entry.title }))
                            .on(
                              "click",
                              PlayerBarMessage.RemovedFromQueue({ position: entry.position }),
                            )
                            .children(icon(h, closeIcon)),
                        ),
                    ),
                  ),
              h.a.class("player-panel-link").attr("href", "/queue").children(t("player.fullQueue")),
            )
        : h.span.attr("hidden", ""),
      model.lyricsOpen
        ? LyricsPanel(h, {
            key: track.trackId,
            props: {
              trackId: track.trackId,
              title: track.title,
              positionSeconds: model.position,
            },
            onEmit: { RequestedClose: () => PlayerBarMessage.ClickedPanelClose() },
          })
        : h.span.attr("hidden", ""),
      model.devicesOpen
        ? HandoffPanel(h, {
            props: { canPublish: true },
            onEmit: { RequestedClose: () => PlayerBarMessage.ClickedPanelClose() },
          })
        : h.span.attr("hidden", ""),
      model.helpOpen ? helpDialog(false) : h.span.attr("hidden", ""),
      PlaylistPicker(h, {
        key: "player-playlist-picker",
        props: {
          trackId: model.playlistPicker?.trackId ?? "",
          title: model.playlistPicker?.title ?? "",
          open: model.playlistPicker !== null,
        },
        onEmit: { Closed: () => PlayerBarMessage.ClosedPlaylistPicker() },
      }),
    );
  },
});

export const PlayerBar = PlayerBarDefinition.pipe(Component.provide(SaveFavorite.layer));
