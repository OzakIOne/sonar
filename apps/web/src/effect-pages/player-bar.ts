import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { For, Show, component } from "sigil/render";
import { type Accessor, computed, fromStream, onCleanup, watch } from "sigil/signal";
import { albumRoute, artistRoute, queueRoute, roomRoute } from "../app-route.ts";
import { css } from "../design.ts";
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
  playerActionOf,
  playerChord,
  playerShortcutLabel,
  playerShortcutPreferences,
  shortcutAria,
  shortcutCaps,
  syncPlayerShortcuts,
  type ShortcutOverrides,
} from "../lib/player-shortcuts.ts";
import { audibleRoomOf, roomPlayback } from "../lib/room-playback.ts";
import {
  goShortcuts,
  hasInteractiveFocus,
  hasOpenDialog,
  isApple,
  listShortcuts,
  navigationShortcuts,
  type Shortcut,
} from "../lib/shortcuts.ts";
import { CoverArt } from "./cover-art.ts";
import { FavoriteButton, TrackFavoriteQuery } from "./favorite-button.ts";
import { HandoffPanel } from "./handoff-panel.ts";
import { LyricsPanel } from "./lyrics-panel.ts";
import { SvgIcon, ui } from "./page-kit.ts";
import { makeState } from "../lib/state.ts";
import { Toasts } from "../lib/toast.ts";
import { fetchFailure } from "./queries.ts";
import { PlaylistPicker } from "./playlist-picker.ts";
import { PluginSlot } from "./plugin-slots.ts";

const t = createTranslator("fr");

const VolumeStep = 0.05;
const SkipSeconds = 10;
const UpNextLimit = 12;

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

const styles = {
  bar: css.class({
    position: "relative",
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr)",
    alignItems: "center",
    gap: "4",
    minHeight: "player",
    paddingInline: "4",
    paddingBlock: "2",
    backgroundColor: "surface1",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
  idle: css.class({
    position: "fixed",
    right: "4",
    bottom: "4",
    display: "flex",
    alignItems: "center",
    gap: "2",
    zIndex: 25,
  }),
  btn: css.class({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "1",
    minWidth: "controlSm",
    height: "controlSm",
    paddingInline: "1.5",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fgMuted",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2", color: "fg" },
  }),
  btnActive: css.class({
    color: "accent",
    backgroundColor: "accentSoft",
  }),
  btnPlay: css.class({
    width: "controlMd",
    height: "controlMd",
    borderRadius: "full",
    backgroundColor: "accent",
    color: "accentFg",
    _hover: { backgroundColor: "accentHover", color: "accentFg" },
  }),
  btnError: css.class({
    backgroundColor: "danger",
    color: "accentFg",
  }),
  now: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    minWidth: "0",
  }),
  meta: css.class({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1",
  }),
  title: css.class({
    fontSize: "sm",
    fontWeight: "medium",
    color: "fg",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  byline: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1",
    fontSize: "xs",
    color: "fgMuted",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  center: css.class({
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "1.5",
    minWidth: "0",
  }),
  transport: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1.5",
  }),
  timeline: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    width: "full",
  }),
  time: css.class({
    fontFamily: "mono",
    fontSize: "2xs",
    color: "fgMuted",
    backgroundColor: "transparent",
    borderWidth: "0",
    padding: "0",
    cursor: "pointer",
  }),
  seekBar: css.class({
    position: "relative",
    flex: "1",
    height: "16px",
    display: "flex",
    alignItems: "center",
  }),
  side: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: "1.5",
  }),
  volumeGroup: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1.5",
  }),
  panel: css.class({
    position: "fixed",
    right: "4",
    bottom: "84px",
    width: "min(420px, calc(100vw - 32px))",
    maxHeight: "65dvh",
    overflowY: "auto",
    display: "flex",
    flexDirection: "column",
    gap: "3",
    padding: "4",
    borderRadius: "md",
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    boxShadow: "pop",
    zIndex: 40,
  }),
  panelHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    fontWeight: "semibold",
    fontSize: "sm",
  }),
  panelList: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexDirection: "column",
    gap: "1",
  }),
  panelRow: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    paddingBlock: "1",
  }),
  panelTitle: css.class({
    flex: "1",
    minWidth: "0",
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    backgroundColor: "transparent",
    borderWidth: "0",
    padding: "0",
    textAlign: "left",
    cursor: "pointer",
  }),
  shortcutColumns: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
    gap: "4",
  }),
  shortcutDl: css.class({
    display: "grid",
    gridTemplateColumns: "auto 1fr",
    columnGap: "3",
    rowGap: "1.5",
    margin: "0",
    alignItems: "center",
  }),
  kbd: css.class({
    display: "inline-flex",
    alignItems: "center",
    paddingInline: "1.5",
    paddingBlock: "0.5",
    borderRadius: "xs",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface2",
    fontFamily: "mono",
    fontSize: "2xs",
  }),
  visuallyHidden: css.class({
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  }),
};

interface ArtistLink {
  readonly id: string;
  readonly name: string;
}

interface NowPlayingTrack {
  readonly trackId: string;
  readonly title: string;
  readonly artists: ReadonlyArray<ArtistLink>;
  readonly albumId: string | null;
  readonly albumTitle: string | null;
  readonly coverId: string | null;
  readonly durationMs: number;
}

interface UpNext {
  readonly position: number;
  readonly trackId: string;
  readonly title: string;
  readonly artists: string;
  readonly durationMs: number;
}

interface PlayerSnapshot {
  readonly track: NowPlayingTrack | null;
  readonly playing: boolean;
  readonly status: PlaybackStatus;
  readonly offlineFailover: PlayerState["offlineFailover"];
  readonly position: number;
  readonly buffered: number;
  readonly volume: number;
  readonly volumeBoost: boolean;
  readonly muted: boolean;
  readonly rate: number;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
  readonly upNext: ReadonlyArray<UpNext>;
  readonly queueLength: number;
  readonly currentIndex: number;
  readonly queueRemainingMs: number;
  readonly nextTitle: string | null;
}

const nowPlayingOf = (track: CompactTrack | null): NowPlayingTrack | null =>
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

const readPlayer = (state: PlayerState): PlayerSnapshot => {
  const track = state.queue[state.order[state.cursor] ?? -1] ?? null;
  return {
    track: nowPlayingOf(track),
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
    currentIndex: state.cursor >= 0 ? state.cursor + 1 : 0,
    queueRemainingMs: state.order
      .slice(state.cursor + 1)
      .reduce((total, position) => total + (state.queue[position]?.durationMs ?? 0), 0),
    nextTitle: state.queue[state.order[state.cursor + 1] ?? -1]?.title ?? null,
  };
};

const fraction = (value: number, total: number): number => {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(1, Math.max(0, value / total));
};

const restartOrPrevious = (): void => {
  if (player.position() > 3) seekTo(0);
  else if (!previous()) seekTo(0);
};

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

const statusLabel = (status: PlaybackStatus, playing: boolean): string => {
  if (status === "error") return t("player.failed");
  if (status === "loading") return t("player.buffering");
  return playing ? t("player.pause") : t("player.play");
};

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

const keyCaps = (combo: ReadonlyArray<string>) =>
  combo.map((cap) => h.kbd({ class: `kbd ${styles.kbd}` }, capLabel(cap)));

const shortcutPair = (shortcut: Shortcut) => [
  h.div(
    { class: "shortcut-row" },
    h.dt(
      ...shortcut.combos.flatMap((combo, index) =>
        index === 0
          ? keyCaps(combo)
          : [h.span({ class: "shortcut-or", "aria-hidden": "true" }, "/"), ...keyCaps(combo)],
      ),
    ),
    h.dd(
      t(shortcut.label),
      shortcut.scope !== undefined ? h.span({ class: "muted" }, ` · ${t(shortcut.scope)}`) : null,
    ),
  ),
];

const goPair = (shortcut: (typeof goShortcuts)[number]) => [
  h.div(
    { class: "shortcut-row" },
    h.dt(
      h.kbd({ class: `kbd ${styles.kbd}` }, "G"),
      h.span({ class: "shortcut-then" }, t("player.help.then")),
      h.kbd({ class: `kbd ${styles.kbd}` }, shortcut.key.toUpperCase()),
    ),
    h.dd(t("player.help.go", { place: t(shortcut.place) })),
  ),
];

const helpContent = (overrides: ShortcutOverrides) =>
  h.div(
    { class: `shortcut-columns ${styles.shortcutColumns}` },
    h.section(
      { class: "shortcut-group" },
      h.h3({ class: "shortcut-group-title" }, t("player.help.playback")),
      h.dl(
        { class: styles.shortcutDl },
        ...PlayerShortcutAction.literals.flatMap((action) => {
          const chord = playerChord(overrides, action);
          return chord === null
            ? []
            : shortcutPair({
                label: playerShortcutLabel(action),
                combos: [shortcutCaps(chord)],
              });
        }),
        ...shortcutPair({ label: "player.help.close", combos: [["Escape"]] }),
      ),
    ),
    h.div(
      { class: "shortcut-stack" },
      h.section(
        { class: "shortcut-group" },
        h.h3({ class: "shortcut-group-title" }, t("player.help.navigation")),
        h.dl(
          { class: styles.shortcutDl },
          ...navigationShortcuts.flatMap((shortcut) => shortcutPair(shortcut)),
          ...goShortcuts.flatMap((shortcut) => goPair(shortcut)),
        ),
      ),
      h.section(
        { class: "shortcut-group" },
        h.h3({ class: "shortcut-group-title" }, t("player.help.lists")),
        h.dl(
          { class: styles.shortcutDl },
          ...listShortcuts.flatMap((shortcut) => shortcutPair(shortcut)),
        ),
      ),
    ),
  );

const PanelKind = Schema.Literals(["none", "queue", "lyrics", "devices", "help"]);
const PanelVia = Schema.Literals(["pointer", "keyboard"]);

const PlayerBarUiState = Schema.Struct({
  scrub: Schema.NullOr(Schema.Number),
  showRemaining: Schema.Boolean,
  panel: PanelKind,
  panelVia: PanelVia,
  sheetOpen: Schema.Boolean,
  playlistPicker: Schema.NullOr(Schema.Struct({ trackId: Schema.String, title: Schema.String })),
});

const playerBarUiMachine = valueMachine({
  name: "player-bar",
  schema: PlayerBarUiState,
  initial: () => ({
    scrub: null,
    showRemaining: false,
    panel: "none" as const,
    panelVia: "pointer" as const,
    sheetOpen: false,
    playlistPicker: null,
  }),
  events: {
    TogglePanel: { panel: PanelKind, via: PanelVia },
    ClosePanel: {},
    ToggleRemaining: {},
    SetScrub: { seconds: Schema.NullOr(Schema.Number) },
    OpenSheet: {},
    CloseSheet: {},
    OpenPlaylistPicker: { trackId: Schema.String, title: Schema.String },
    ClosePlaylistPicker: {},
    ResetOnStop: {},
  },
  on: {
    TogglePanel: (state, { panel, via }) => ({
      ...state,
      panel: state.panel === panel ? "none" : panel,
      panelVia: via,
    }),
    ClosePanel: (state) => ({ ...state, panel: "none" }),
    ToggleRemaining: (state) => ({ ...state, showRemaining: !state.showRemaining }),
    SetScrub: (state, { seconds }) => ({ ...state, scrub: seconds }),
    OpenSheet: (state) => ({ ...state, sheetOpen: true, panel: "none" }),
    CloseSheet: (state) => ({ ...state, sheetOpen: false }),
    OpenPlaylistPicker: (state, { trackId, title }) => ({
      ...state,
      playlistPicker: { trackId, title },
    }),
    ClosePlaylistPicker: (state) => ({ ...state, playlistPicker: null }),
    ResetOnStop: (state) => ({
      ...state,
      scrub: null,
      sheetOpen: false,
      playlistPicker: null,
    }),
  },
});

interface PlayerFavoriteUiState {
  readonly saving: ReadonlyArray<string>;
  readonly optimistic: ReadonlyArray<{ readonly key: string; readonly favorite: boolean }>;
}

const favoriteKey = (userId: string, trackId: string): string => `${userId}:${trackId}`;

const PlayerFavorite = component(
  (props: {
    readonly userId: string;
    readonly trackId: string;
    readonly favoriteState: Accessor<PlayerFavoriteUiState>;
    readonly onToggle: (favorite: boolean) => void;
  }) =>
    Effect.gen(function* () {
      const result = yield* TrackFavoriteQuery.use(() => ({
        userId: props.userId,
        trackId: props.trackId,
      }));
      return () => {
        const current = result();
        if (!AsyncResult.isSuccess(current)) return null;
        const state = props.favoriteState();
        const key = favoriteKey(props.userId, props.trackId);
        const optimistic = state.optimistic.find((entry) => entry.key === key)?.favorite;
        return FavoriteButton({
          trackId: props.trackId,
          favorited: optimistic ?? current.value,
          saving: state.saving.includes(key),
          optimistic,
          onToggle: props.onToggle,
        });
      };
    }),
);

export interface PlayerBarProps {
  readonly userId?: string | undefined;
  readonly userIdAccessor?: Accessor<string | undefined> | undefined;
}

export const PlayerBar = component((props: PlayerBarProps) =>
  Effect.gen(function* () {
    const snap = yield* fromStream(
      player.changes().pipe(Stream.map(readPlayer)),
      readPlayer(player.state()),
    );
    const roomId = yield* fromStream(
      roomPlayback.changes().pipe(Stream.map(audibleRoomOf)),
      audibleRoomOf(roomPlayback.current()),
    );
    const shortcuts = yield* fromStream(
      playerShortcutPreferences.changes,
      playerShortcutPreferences.get(),
    );
    yield* Effect.forkScoped(Stream.runDrain(syncPlayerShortcuts));

    const uiState = yield* useMachine(playerBarUiMachine);
    const toasts = yield* Toasts;
    const favoriteRun = yield* FiberSet.makeRuntime();
    const favorites = makeState<PlayerFavoriteUiState>({ saving: [], optimistic: [] });
    const favoriteSnapshot = yield* fromStream(favorites.changes(), favorites.get());

    const toggleFavorite = (input: {
      readonly userId: string;
      readonly trackId: string;
      readonly favorite: boolean;
    }): void => {
      const { userId, trackId, favorite } = input;
      const key = favoriteKey(userId, trackId);
      if (favorites.get().saving.includes(key)) return;
      favorites.update((state) => ({
        saving: state.saving.includes(key) ? state.saving : [...state.saving, key],
        optimistic: [...state.optimistic.filter((entry) => entry.key !== key), { key, favorite }],
      }));
      void favoriteRun(
        fetchFailure(() => api.library.setFavorite({ trackId, favorite })).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.sync(() => {
                favorites.update((state) => ({
                  ...state,
                  saving: state.saving.filter((item) => item !== key),
                }));
              }),
            onFailure: () =>
              Effect.gen(function* () {
                favorites.update((state) => ({
                  saving: state.saving.filter((item) => item !== key),
                  optimistic: state.optimistic.filter((entry) => entry.key !== key),
                }));
                yield* toasts.show({ message: t("player.favoriteFailed"), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const favoriteFor = (active: { readonly trackId: string }) => {
      const userId = props.userIdAccessor !== undefined ? props.userIdAccessor() : props.userId;
      if (userId === undefined) return null;
      return PlayerFavorite({
        userId,
        trackId: active.trackId,
        favoriteState: favoriteSnapshot,
        onToggle: (favorite) => toggleFavorite({ userId, trackId: active.trackId, favorite }),
      });
    };

    let lastTrackId: string | null = snap().track?.trackId ?? null;
    watch(() => {
      const track = snap().track;
      const nextTrackId = track?.trackId ?? null;
      if (nextTrackId !== lastTrackId) {
        lastTrackId = nextTrackId;
        if (nextTrackId === null) {
          uiState.send.ResetOnStop();
        } else if (uiState.value().scrub !== null) {
          uiState.send.SetScrub({ seconds: null });
        }
      }
    });

    const doc = globalThis.document;
    if (doc !== undefined) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (
          event.defaultPrevented ||
          event.isComposing ||
          event.ctrlKey ||
          event.metaKey ||
          event.repeat ||
          hasOpenDialog() ||
          isEditableTarget(event.target)
        ) {
          return;
        }
        if (event.key === " " && !event.altKey && hasInteractiveFocus()) return;

        if (event.key === "Escape" && !event.altKey) {
          if (uiState.value().panel !== "none") {
            event.preventDefault();
            uiState.send.ClosePanel();
          } else if (uiState.value().sheetOpen) {
            event.preventDefault();
            uiState.send.CloseSheet();
          }
          return;
        }

        const action = playerActionOf(shortcuts(), {
          key: event.key,
          alt: event.altKey,
        });
        if (action === undefined) return;
        if (action === "queue" && snap().track === null) return;

        event.preventDefault();
        switch (action) {
          case "queue":
            uiState.send.TogglePanel({ panel: "queue", via: "keyboard" });
            break;
          case "help":
            uiState.send.TogglePanel({ panel: "help", via: "keyboard" });
            break;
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
        }
      };
      doc.addEventListener("keydown", onKeyDown);
      onCleanup(() => {
        doc.removeEventListener("keydown", onKeyDown);
      });
    }

    const ariaShortcut = (action: PlayerShortcutAction) =>
      shortcutAria(playerChord(shortcuts(), action));

    const helpDialog = (floating: boolean) =>
      h.div(
        {
          class: `player-panel player-panel--help ${styles.panel}`,
          style: floating ? { position: "fixed", bottom: "var(--space-3)" } : {},
          role: "dialog",
          "aria-label": t("player.shortcutsTitle"),
          "data-via": () => uiState.value().panelVia,
        },
        h.div(
          { class: `player-panel-head ${styles.panelHead}` },
          h.span(t("player.shortcutsTitle")),
          h.button(
            {
              type: "button",
              class: `player-panel-close ${styles.btn}`,
              "aria-label": t("player.closePanel"),
              onClick: () => uiState.send.ClosePanel(),
            },
            SvgIcon(closeIcon),
          ),
        ),
        () => helpContent(shortcuts()),
      );

    const hasTrack = computed(() => snap().track !== null);

    return () => {
      if (!hasTrack()) {
        return h.div(
          { class: `player-idle ${styles.idle}` },
          h.button(
            {
              type: "button",
              class: [
                `player-btn player-idle-devices ${styles.btn}`,
                () => uiState.value().panel === "devices" && `active ${styles.btnActive}`,
              ],
              "aria-expanded": () => (uiState.value().panel === "devices" ? "true" : "false"),
              "aria-label": t("player.devices"),
              title: t("player.devices"),
              onClick: () => uiState.send.TogglePanel({ panel: "devices", via: "pointer" }),
            },
            SvgIcon(devicesIcon),
          ),
          Show({
            when: () => uiState.value().panel === "devices",
            children: () =>
              HandoffPanel({
                canPublish: false,
                onClose: () => uiState.send.ClosePanel(),
              }),
          }),
          Show({
            when: () => uiState.value().panel === "help",
            children: () => helpDialog(true),
          }),
        );
      }

      const track = computed(() => snap().track);
      const duration = computed(() => Math.max(track()?.durationMs ?? 1000, 1000) / 1000);
      const shown = computed(() => uiState.value().scrub ?? snap().position);
      const played = computed(() => fraction(shown(), duration()));
      const effectiveVolume = computed(() => (snap().muted ? 0 : snap().volume));
      const hasNext = computed(() => snap().nextTitle !== null || snap().repeat !== "off");
      const nextLabel = computed(() => {
        const title = snap().nextTitle;
        return title === null ? t("player.next") : t("player.nextUp", { title });
      });
      const queueLabel = computed(() => {
        const current = snap();
        return current.currentIndex > 0
          ? `${t("player.queue", { count: current.queueLength })} · ${t("player.position", {
              index: current.currentIndex,
              total: current.queueLength,
            })}`
          : t("player.queue", { count: current.queueLength });
      });

      const playButton = (extra: string | false) => () =>
        snap().status === "error"
          ? h.button(
              {
                type: "button",
                class: [
                  `player-btn player-btn--play player-btn--error ${styles.btn} ${styles.btnPlay} ${styles.btnError}`,
                  extra,
                ],
                "aria-label": t("player.retry"),
                title: t("player.retry"),
                onClick: () => {
                  retry();
                },
              },
              SvgIcon(errorIcon),
            )
          : h.button(
              {
                type: "button",
                class: [
                  `player-btn player-btn--play ${styles.btn} ${styles.btnPlay}`,
                  () => snap().status === "loading" && "loading",
                  extra,
                ],
                "aria-label": () => (snap().playing ? t("player.pause") : t("player.play")),
                title: () => (snap().playing ? t("player.pause") : t("player.play")),
                "aria-keyshortcuts": () => ariaShortcut("space"),
                onClick: () => {
                  togglePlay();
                },
              },
              () => SvgIcon(snap().playing ? pauseIcon : playIcon),
            );

      const nextButton = (extra: string | false) =>
        h.button(
          {
            type: "button",
            class: [`player-btn player-btn--step ${styles.btn}`, extra],
            "aria-disabled": () => (hasNext() ? "false" : "true"),
            "aria-label": nextLabel,
            "aria-keyshortcuts": () => ariaShortcut("next"),
            title: nextLabel,
            onClick: () => {
              next();
            },
          },
          SvgIcon(nextIcon),
        );

      const makeTransport = () =>
        h.div(
          { class: `player-transport ${styles.transport}` },
          h.button(
            {
              type: "button",
              class: [
                `player-btn player-btn--mode ${styles.btn}`,
                () => snap().shuffle && `active ${styles.btnActive}`,
              ],
              "aria-pressed": () => (snap().shuffle ? "true" : "false"),
              "aria-label": t("player.shuffle"),
              "aria-keyshortcuts": () => ariaShortcut("shuffle"),
              title: t("player.shuffle"),
              onClick: () => {
                toggleShuffle();
              },
            },
            SvgIcon(shuffleIcon),
          ),
          h.button(
            {
              type: "button",
              class: `player-btn player-btn--step ${styles.btn}`,
              "aria-label": t("player.previous"),
              "aria-keyshortcuts": () => ariaShortcut("previous"),
              title: t("player.previous"),
              onClick: () => {
                restartOrPrevious();
              },
            },
            SvgIcon(previousIcon),
          ),
          h.button(
            {
              type: "button",
              class: `player-btn player-btn--skip ${styles.btn}`,
              "aria-label": t("player.seekBack"),
              title: t("player.seekBack"),
              onClick: () => {
                seekBy(-SkipSeconds);
              },
            },
            SvgIcon(rewindIcon),
          ),
          playButton(false),
          h.button(
            {
              type: "button",
              class: `player-btn player-btn--skip ${styles.btn}`,
              "aria-label": t("player.seekForward"),
              title: t("player.seekForward"),
              onClick: () => {
                seekBy(SkipSeconds);
              },
            },
            SvgIcon(forwardIcon),
          ),
          nextButton(false),
          h.button(
            {
              type: "button",
              class: [
                `player-btn player-btn--mode ${styles.btn}`,
                () => snap().repeat !== "off" && `active ${styles.btnActive}`,
              ],
              "aria-pressed": () => (snap().repeat !== "off" ? "true" : "false"),
              "aria-label": () => repeatLabel(snap().repeat),
              "aria-keyshortcuts": () => ariaShortcut("repeat"),
              title: () => repeatLabel(snap().repeat),
              onClick: () => {
                cycleRepeat();
              },
            },
            SvgIcon(repeatIcon),
            () =>
              snap().repeat === "one"
                ? h.span({ class: "player-badge", "aria-hidden": "true" }, "1")
                : null,
          ),
        );

      const makeTimeline = () =>
        h.div(
          { class: `player-timeline ${styles.timeline}` },
          h.span({ class: `player-time ${styles.time}` }, () => formatDuration(shown())),
          h.div(
            { class: `player-seek-bar ${styles.seekBar}` },
            h.div(
              { class: "player-seek-track", "aria-hidden": "true" },
              h.div({
                class: "player-seek-buffer",
                style: () => ({
                  transform: `scaleX(${fraction(snap().buffered, duration())})`,
                }),
              }),
              h.div({
                class: "player-seek-played",
                style: () => ({ transform: `scaleX(${played()})` }),
              }),
            ),
            h.div(
              {
                class: "player-seek-rail",
                "aria-hidden": "true",
                style: () => ({ transform: `translateX(${played() * 100}%)` }),
              },
              h.div({ class: "player-seek-thumb" }),
            ),
            h.input({
              class: "player-range player-range--overlay",
              type: "range",
              min: "0",
              max: () => String(Math.round(duration())),
              step: "1",
              "data-swipe-ignore": "",
              "aria-label": t("player.seek"),
              "aria-valuetext": () => `${formatDuration(shown())} / ${formatDuration(duration())}`,
              value: () => String(Math.min(Math.round(shown()), Math.round(duration()))),
              onInput: (event) => {
                uiState.send.SetScrub({ seconds: Number(event.currentTarget.value) });
              },
              onChange: (event) => {
                const seconds = Number(event.currentTarget.value);
                uiState.send.SetScrub({ seconds: null });
                seekTo(seconds);
              },
            }),
          ),
          h.button(
            {
              type: "button",
              class: `player-time player-time--duration ${styles.time}`,
              "aria-label": () =>
                uiState.value().showRemaining ? t("player.elapsed") : t("player.remaining"),
              title: () =>
                uiState.value().showRemaining ? t("player.elapsed") : t("player.remaining"),
              onClick: () => uiState.send.ToggleRemaining(),
            },
            () =>
              uiState.value().showRemaining
                ? `-${formatDuration(Math.max(0, duration() - shown()))}`
                : formatDuration(duration()),
          ),
        );

      const makeRateButton = () =>
        h.button(
          {
            type: "button",
            class: [
              `player-btn player-btn--rate ${styles.btn}`,
              () => snap().rate !== 1 && `active ${styles.btnActive}`,
            ],
            "aria-label": () => t("player.rateValue", { value: rateNumber(snap().rate) }),
            "aria-keyshortcuts": () => ariaShortcut("rate"),
            title: t("player.rate"),
            onClick: () => {
              cycleRate();
            },
          },
          () => rateLabel(snap().rate),
        );

      const makeVolumeGroup = () =>
        h.div(
          { class: `player-volume-group ${styles.volumeGroup}` },
          h.button(
            {
              type: "button",
              class: [
                `player-btn ${styles.btn}`,
                () => snap().muted && `active ${styles.btnActive}`,
              ],
              "aria-pressed": () => (snap().muted ? "true" : "false"),
              "aria-label": () => (snap().muted ? t("player.unmute") : t("player.mute")),
              "aria-keyshortcuts": () => ariaShortcut("mute"),
              title: () => (snap().muted ? t("player.unmute") : t("player.mute")),
              onClick: () => {
                toggleMute();
              },
            },
            () => SvgIcon(volumeIconOf(snap().muted, snap().volume)),
          ),
          h.input({
            class: "player-range player-volume",
            type: "range",
            min: "0",
            max: () => (snap().volumeBoost ? "2" : "1"),
            step: "0.01",
            "aria-label": t("player.volume"),
            "aria-keyshortcuts": () =>
              [ariaShortcut("louder"), ariaShortcut("quieter")].filter(Boolean).join(" ") ||
              undefined,
            "aria-valuetext": () =>
              t("player.volumeValue", { value: Math.round(effectiveVolume() * 100) }),
            title: () => t("player.volumeValue", { value: Math.round(effectiveVolume() * 100) }),
            value: () => String(effectiveVolume()),
            onInput: (event) => {
              setVolume(Number(event.currentTarget.value));
            },
          }),
        );

      const makeAddToPlaylistButton = () =>
        h.button(
          {
            type: "button",
            class: [
              `player-btn ${styles.btn}`,
              () => uiState.value().playlistPicker !== null && `active ${styles.btnActive}`,
            ],
            "aria-haspopup": "dialog",
            "aria-expanded": () => (uiState.value().playlistPicker !== null ? "true" : "false"),
            "aria-label": t("track.menu.addToPlaylist"),
            title: t("track.menu.addToPlaylist"),
            onClick: () => {
              const current = track();
              if (current !== null) {
                uiState.send.OpenPlaylistPicker({
                  trackId: current.trackId,
                  title: current.title,
                });
              }
            },
          },
          SvgIcon(addToPlaylistIcon),
        );

      return h.footer(
        { class: `player ${styles.bar}` },
        () => {
          const failover = snap().offlineFailover;
          if (failover === "none") return null;
          return h.div(
            { class: "player-offline-banner", role: "status", "aria-live": "polite" },
            h.span(
              failover === "paused" ? t("player.offline.paused") : t("player.offline.looping"),
            ),
            failover === "paused"
              ? h.button(
                  {
                    type: "button",
                    class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                    onClick: () => {
                      retry();
                    },
                  },
                  t("player.offline.retry"),
                )
              : null,
          );
        },
        h.span(
          {
            class: `visually-hidden ${styles.visuallyHidden}`,
            role: "status",
            "aria-live": "polite",
          },
          () => {
            const current = snap();
            const active = current.track;
            if (active === null) return "";
            const label = statusLabel(current.status, current.playing);
            return current.currentIndex > 0
              ? `${t("player.position", { index: current.currentIndex, total: current.queueLength })} — ${active.title} — ${label}`
              : `${active.title} — ${label}`;
          },
        ),
        () => {
          const active = track();
          if (active === null) return null;
          const album =
            active.albumId === null
              ? null
              : albumRoute.href({ params: { albumId: active.albumId } });
          const albumClass = active.artists.length > 0 ? "player-album" : "player-artist";
          const cover = CoverArt({
            kind: "album",
            id: active.albumId ?? active.trackId,
            coverId: active.coverId,
            title: active.albumTitle ?? active.title,
            size: "sm",
            priority: "eager",
          });
          return h.div(
            { class: `player-now ${styles.now}` },
            album === null
              ? h.span({ class: "player-cover" }, cover)
              : h.a(
                  {
                    class: "player-cover",
                    href: album,
                    "aria-label": t("player.openAlbum", {
                      title: active.albumTitle ?? active.title,
                    }),
                  },
                  cover,
                ),
            h.div(
              { class: `player-meta ${styles.meta}` },
              album === null
                ? h.span(
                    { class: `player-title ${styles.title}`, title: active.title },
                    active.title,
                  )
                : h.a(
                    {
                      class: `player-title ${styles.title}`,
                      href: album,
                      title: active.title,
                    },
                    active.title,
                  ),
              h.div(
                { class: `player-byline ${styles.byline}` },
                ...active.artists.flatMap((artist, index) => [
                  index > 0 ? h.span({ class: "player-sep", "aria-hidden": "true" }, "·") : null,
                  h.a(
                    {
                      class: "player-artist",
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
                const activeRoom = roomId();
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
            favoriteFor(active),
            makeAddToPlaylistButton(),
          );
        },
        h.div({ class: `player-center ${styles.center}` }, makeTransport(), makeTimeline()),
        h.div(
          { class: `player-side ${styles.side}` },
          makeRateButton(),
          h.button(
            {
              type: "button",
              class: [
                `player-btn ${styles.btn}`,
                () => uiState.value().panel === "queue" && `active ${styles.btnActive}`,
              ],
              "aria-expanded": () => (uiState.value().panel === "queue" ? "true" : "false"),
              "aria-label": queueLabel,
              "aria-keyshortcuts": () => ariaShortcut("queue"),
              title: queueLabel,
              onClick: () => uiState.send.TogglePanel({ panel: "queue", via: "pointer" }),
            },
            SvgIcon(queueIcon),
            h.span({ class: "player-btn-badge", "aria-hidden": "true" }, () =>
              String(snap().queueLength),
            ),
          ),
          h.button(
            {
              type: "button",
              class: [
                `player-btn ${styles.btn}`,
                () => uiState.value().panel === "lyrics" && `active ${styles.btnActive}`,
              ],
              "aria-expanded": () => (uiState.value().panel === "lyrics" ? "true" : "false"),
              "aria-label": t("player.lyrics"),
              title: t("player.lyrics"),
              onClick: () => uiState.send.TogglePanel({ panel: "lyrics", via: "pointer" }),
            },
            SvgIcon(lyricsIcon),
          ),
          h.button(
            {
              type: "button",
              class: [
                `player-btn ${styles.btn}`,
                () => uiState.value().panel === "devices" && `active ${styles.btnActive}`,
              ],
              "aria-expanded": () => (uiState.value().panel === "devices" ? "true" : "false"),
              "aria-label": t("player.devices"),
              title: t("player.devices"),
              onClick: () => uiState.send.TogglePanel({ panel: "devices", via: "pointer" }),
            },
            SvgIcon(devicesIcon),
          ),
          h.button(
            {
              type: "button",
              class: [
                `player-btn player-btn--help ${styles.btn}`,
                () => uiState.value().panel === "help" && `active ${styles.btnActive}`,
              ],
              "aria-expanded": () => (uiState.value().panel === "help" ? "true" : "false"),
              "aria-label": t("player.shortcutsTitle"),
              "aria-keyshortcuts": () => ariaShortcut("help"),
              title: t("player.shortcutsTitle"),
              onClick: () => uiState.send.TogglePanel({ panel: "help", via: "pointer" }),
            },
            SvgIcon(helpIcon),
          ),
          h.span({ class: "player-divider", "aria-hidden": "true" }),
          makeVolumeGroup(),
        ),
        Show({
          when: () => track() !== null,
          children: () => {
            const active = track();
            if (active === null) return null;
            return h.div(
              { class: "player-mini" },
              h.div(
                { class: "player-mini-progress", "aria-hidden": "true" },
                h.div({
                  class: "player-mini-progress-fill",
                  style: () => ({ transform: `scaleX(${played()})` }),
                }),
              ),
              h.button(
                {
                  type: "button",
                  class: "player-mini-open",
                  "aria-label": t("player.openNowPlaying", { title: active.title }),
                  onClick: () => uiState.send.OpenSheet(),
                },
                CoverArt({
                  kind: "album",
                  id: active.albumId ?? active.trackId,
                  coverId: active.coverId,
                  title: active.albumTitle ?? active.title,
                  size: "sm",
                  priority: "eager",
                }),
                h.span(
                  { class: "player-mini-meta" },
                  h.span({ class: "player-mini-title" }, active.title),
                  h.span(
                    { class: "player-mini-artists" },
                    active.artists.map((artist) => artist.name).join(" · "),
                  ),
                ),
              ),
              playButton("player-btn--mini"),
              nextButton("player-btn--mini-next"),
            );
          },
        }),
        Show({
          when: () => uiState.value().sheetOpen,
          children: () => {
            const active = track();
            if (active === null) return null;
            const album =
              active.albumId === null
                ? null
                : albumRoute.href({ params: { albumId: active.albumId } });
            return h.div(
              { class: "player-sheet-dialog" },
              h.div({
                class: `player-sheet-backdrop ${ui.dialogBackdrop}`,
                onClick: () => uiState.send.CloseSheet(),
              }),
              h.div(
                { class: "player-sheet-viewport" },
                h.div(
                  {
                    class: `player-sheet ${ui.dialogContent}`,
                    role: "dialog",
                    "aria-label": t("player.nowPlaying"),
                  },
                  h.div({ class: "player-sheet-grabber", "aria-hidden": "true" }),
                  h.div(
                    { class: "player-sheet-head" },
                    h.button(
                      {
                        type: "button",
                        class: `player-btn ${styles.btn}`,
                        "aria-label": t("player.closeNowPlaying"),
                        onClick: () => uiState.send.CloseSheet(),
                      },
                      SvgIcon(chevronDownIcon),
                    ),
                    h.h2({ class: "player-sheet-title" }, t("player.nowPlaying")),
                    h.a(
                      {
                        class: `player-btn ${styles.btn}`,
                        href: queueRoute.href(),
                        "aria-label": t("player.openQueue"),
                        onClick: () => uiState.send.CloseSheet(),
                      },
                      SvgIcon(queueIcon),
                    ),
                  ),
                  h.div(
                    { class: "player-sheet-cover" },
                    CoverArt({
                      kind: "album",
                      id: active.albumId ?? active.trackId,
                      coverId: active.coverId,
                      title: active.albumTitle ?? active.title,
                      size: "lg",
                      priority: "eager",
                    }),
                  ),
                  h.div(
                    { class: "player-sheet-meta" },
                    album === null
                      ? h.p({ class: "player-sheet-track" }, active.title)
                      : h.a(
                          {
                            class: "player-sheet-track",
                            href: album,
                            onClick: () => uiState.send.CloseSheet(),
                          },
                          active.title,
                        ),
                    h.p(
                      { class: "player-sheet-artists" },
                      ...active.artists.flatMap((artist, index) => [
                        index > 0
                          ? h.span({ class: "player-sep", "aria-hidden": "true" }, "·")
                          : null,
                        h.a(
                          {
                            class: "player-sheet-artist",
                            href: artistRoute.href({ params: { artistId: artist.id } }),
                            onClick: () => uiState.send.CloseSheet(),
                          },
                          artist.name,
                        ),
                      ]),
                    ),
                  ),
                  makeTimeline(),
                  makeTransport(),
                  h.div(
                    { class: "player-sheet-tools" },
                    favoriteFor(active),
                    makeAddToPlaylistButton(),
                    makeRateButton(),
                    h.button(
                      {
                        type: "button",
                        class: `player-btn ${styles.btn}`,
                        "aria-expanded": () =>
                          uiState.value().panel === "devices" ? "true" : "false",
                        "aria-label": t("player.devices"),
                        title: t("player.devices"),
                        onClick: () => {
                          uiState.send.CloseSheet();
                          uiState.send.TogglePanel({ panel: "devices", via: "pointer" });
                        },
                      },
                      SvgIcon(devicesIcon),
                    ),
                    makeVolumeGroup(),
                  ),
                ),
              ),
            );
          },
        }),
        Show({
          when: () => uiState.value().panel === "queue",
          children: () =>
            h.div(
              {
                class: `player-panel player-panel--queue ${styles.panel}`,
                role: "dialog",
                "aria-label": t("player.upNext"),
                "data-via": () => uiState.value().panelVia,
              },
              h.div(
                { class: `player-panel-head ${styles.panelHead}` },
                h.span(t("player.upNext")),
                h.button(
                  {
                    type: "button",
                    class: `player-panel-close ${styles.btn}`,
                    "aria-label": t("player.closePanel"),
                    onClick: () => uiState.send.ClosePanel(),
                  },
                  SvgIcon(closeIcon),
                ),
              ),
              h.p({ class: "player-panel-summary" }, () => {
                const current = snap();
                return `${countLabel({ count: Math.max(0, current.queueLength - current.currentIndex), noun: "tracks" })} · ${formatTotalDuration(current.queueRemainingMs / 1000)}`;
              }),
              () =>
                snap().upNext.length === 0
                  ? h.p({ class: "player-panel-empty" }, t("queue.empty"))
                  : h.ol(
                      { class: `player-panel-list ${styles.panelList}` },
                      For({
                        each: () => snap().upNext,
                        key: (entry) => `${entry.trackId}:${entry.position}`,
                        children: (entry) =>
                          h.li(
                            { class: `player-panel-row ${styles.panelRow}` },
                            h.button(
                              {
                                type: "button",
                                class: `player-panel-title ${styles.panelTitle}`,
                                "aria-label": t("player.skipTo", { title: entry.title }),
                                onClick: () => {
                                  uiState.send.ClosePanel();
                                  jumpTo(entry.position);
                                },
                              },
                              h.span(entry.title),
                              h.small(entry.artists),
                            ),
                            h.span(
                              { class: "player-panel-time" },
                              formatDuration(entry.durationMs / 1000),
                            ),
                            h.button(
                              {
                                type: "button",
                                class: `player-panel-remove ${styles.btn}`,
                                "aria-label": t("player.removeFromQueue", { title: entry.title }),
                                onClick: () => {
                                  removeAt(entry.position);
                                },
                              },
                              SvgIcon(closeIcon),
                            ),
                          ),
                      }),
                    ),
              h.a({ class: "player-panel-link", href: queueRoute.href() }, t("player.fullQueue")),
            ),
        }),
        Show({
          when: () => uiState.value().panel === "lyrics",
          children: () =>
            LyricsPanel({
              trackId: () => track()?.trackId ?? "",
              title: () => track()?.title ?? "",
              positionSeconds: () => snap().position,
              onClose: () => uiState.send.ClosePanel(),
            }),
        }),
        Show({
          when: () => uiState.value().panel === "devices",
          children: () =>
            HandoffPanel({
              canPublish: true,
              onClose: () => uiState.send.ClosePanel(),
            }),
        }),
        Show({
          when: () => uiState.value().panel === "help",
          children: () => helpDialog(false),
        }),
        Show({
          when: () => uiState.value().playlistPicker !== null,
          children: () => {
            const picked = uiState.value().playlistPicker;
            return PlaylistPicker({
              trackId: picked?.trackId ?? "",
              title: picked?.title ?? "",
              open: () => uiState.value().playlistPicker !== null,
              onClose: () => uiState.send.ClosePlaylistPicker(),
            });
          },
        }),
      );
    };
  }),
);
