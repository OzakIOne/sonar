import { Effect, Equal, FiberSet, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { type Accessor, computed, fromStream, onCleanup, watch } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import {
  cycleRate,
  cycleRepeat,
  next,
  player,
  retry,
  setVolume,
  toggleMute,
  togglePlay,
  toggleShuffle,
} from "../lib/player.ts";
import {
  PlayerShortcutAction,
  playerActionOf,
  playerChord,
  playerShortcutPreferences,
  shortcutAria,
  syncPlayerShortcuts,
} from "../lib/player-shortcuts.ts";
import { audibleRoomOf, roomPlayback } from "../lib/room-playback.ts";
import { hasInteractiveFocus, hasOpenDialog } from "../lib/shortcuts.ts";
import { makeState } from "../lib/state.ts";
import { Toasts } from "../lib/toast.ts";
import { AnnotationControls } from "./annotation-controls.ts";
import { FavoriteButton, TrackFavoriteQuery } from "./favorite-button.ts";
import { HandoffPanel, HandoffPrompt } from "./handoff-panel.ts";
import { LyricsPanel } from "./lyrics-panel.ts";
import { SvgIcon, ui } from "./page-kit.ts";
import { type PanelName, playerBarUiMachine } from "./player-bar-machine.ts";
import {
  AddToPlaylistButton,
  buttonStyles,
  dividerStyle,
  type PlayerBarContext,
  queueCountBadge,
  Transport,
  VolumeGroup,
} from "./player-controls.ts";
import { ShortcutHelp } from "./player-help.ts";
import { devicesIcon, helpIcon, lyricsIcon, queueIcon } from "./player-icons.ts";
import { MiniPlayer, NowPlaying } from "./player-now.ts";
import { panelHead, panelStyles } from "./player-panel.ts";
import { RateMenu } from "./player-rate-menu.ts";
import { QueuePanel } from "./player-queue-panel.ts";
import { NowPlayingSheet } from "./player-sheet.ts";
import { fraction, readPlayer, restartOrPrevious, statusLabel } from "./player-snapshot.ts";
import { Timeline } from "./player-timeline.ts";
import { PlaylistPicker } from "./playlist-picker.ts";
import { fetchFailure } from "./queries.ts";
import { t } from "../lib/locale.ts";

const VolumeStep = 0.05;

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

const barStyles = {
  bar: css.class({
    position: "relative",
    zIndex: "var(--z-player)",
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr)",
    alignItems: "center",
    gap: "4",
    minHeight: "var(--player-height)",
    padding: "6px 16px",
    background: "surface2",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "border",
    mobile: {
      display: "block",
      minHeight: "var(--player-height)",
      height: "var(--player-height)",
      padding: "0",
    },
  }),
  center: css.class({
    display: "grid",
    gap: "0.5",
    justifyItems: "center",
    minWidth: "0",
    mobile: { display: "none" },
  }),
  side: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: "1",
    minWidth: "0",
    mobile: { display: "none" },
  }),
  idle: css.class({
    position: "fixed",
    right: "16px",
    bottom: "calc(16px + var(--safe-bottom))",
    zIndex: "var(--z-player, 30)",
    mobile: { right: "12px", bottom: "calc(56px + 12px + var(--safe-bottom))" },
  }),
  offline: css.class({
    position: "absolute",
    left: "0",
    right: "0",
    bottom: "100%",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "3",
    padding: "8px 16px",
    background: "surface2",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "border",
    color: "fg",
    fontSize: "sm",
  }),
};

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
      const key = favoriteKey(props.userId, props.trackId);
      return Show({
        when: () => AsyncResult.isSuccess(result()),
        children: () =>
          FavoriteButton({
            favorite: () => {
              const optimistic = props
                .favoriteState()
                .optimistic.find((entry) => entry.key === key);
              if (optimistic !== undefined) return optimistic.favorite;
              const current = result();
              return AsyncResult.isSuccess(current) && current.value;
            },
            saving: () => props.favoriteState().saving.includes(key),
            onToggle: props.onToggle,
          }),
      });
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
      const confirmed = favorites.get().optimistic.filter((entry) => entry.key === key);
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
                  optimistic: [
                    ...state.optimistic.filter((entry) => entry.key !== key),
                    ...confirmed,
                  ],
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

    const ratingFor = (active: { readonly trackId: string }) => {
      const userId = props.userIdAccessor !== undefined ? props.userIdAccessor() : props.userId;
      if (userId === undefined) return null;
      return AnnotationControls({
        targetType: "track",
        targetId: active.trackId,
        withFavorite: false,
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

    const panelToggle = (input: {
      readonly panel: PanelName;
      readonly icon: ReadonlyArray<string>;
      readonly label: string | Accessor<string>;
      readonly className: string;
      readonly shortcut?: PlayerShortcutAction | undefined;
      readonly badge?: Accessor<number> | undefined;
    }) =>
      h.button(
        {
          type: "button",
          class: [input.className, () => uiState.value().panel === input.panel && `active`],
          "aria-expanded": () => (uiState.value().panel === input.panel ? "true" : "false"),
          "aria-label": input.label,
          "aria-keyshortcuts": () =>
            input.shortcut === undefined ? undefined : ariaShortcut(input.shortcut),
          title: input.label,
          onClick: () => uiState.send.TogglePanel({ panel: input.panel, via: "pointer" }),
        },
        SvgIcon(input.icon),
        input.badge === undefined ? null : queueCountBadge(input.badge),
      );

    const helpDialog = (floating: boolean) =>
      h.div(
        {
          class: `player-panel player-panel--help ${panelStyles.help}`,
          style: floating ? { position: "fixed", bottom: "12px" } : {},
          role: "dialog",
          "aria-label": t("player.shortcutsTitle"),
          "data-via": () => uiState.value().panelVia,
        },
        panelHead({ title: t("player.shortcutsTitle"), onClose: () => uiState.send.ClosePanel() }),
        () => ShortcutHelp(shortcuts()),
      );

    const hasTrack = computed(() => snap().track !== null);

    return () => {
      if (!hasTrack()) {
        return h.div(
          { class: `player-idle ${barStyles.idle}` },
          panelToggle({
            panel: "devices",
            icon: devicesIcon,
            label: t("player.devices"),
            className: `player-btn player-idle-devices ${buttonStyles.idleDevices}`,
          }),
          Show({
            when: () => uiState.value().panel === "devices",
            children: () =>
              HandoffPanel({ canPublish: false, onClose: () => uiState.send.ClosePanel() }),
          }),
          HandoffPrompt({ hidden: () => uiState.value().panel !== "none" }),
          Show({
            when: () => uiState.value().panel === "help",
            children: () => helpDialog(true),
          }),
        );
      }

      const track = computed(() => snap().track, { equals: Equal.equals });
      const duration = computed(() => Math.max(track()?.durationMs ?? 1000, 1000) / 1000);
      const shown = computed(() => uiState.value().scrub ?? snap().position);
      const played = computed(() => fraction(shown(), duration()));
      const context: PlayerBarContext = {
        snap,
        ui: uiState,
        ariaShortcut,
        track,
        duration,
        shown,
        played,
      };
      const queueLabel = computed(() => {
        const current = snap();
        return current.currentIndex > 0
          ? `${t("player.queue", { count: current.queueLength })} · ${t("player.position", {
              index: current.currentIndex,
              total: current.queueLength,
            })}`
          : t("player.queue", { count: current.queueLength });
      });

      return h.footer(
        { class: `player ${barStyles.bar}` },
        () => {
          const failover = snap().offlineFailover;
          if (failover === "none") return null;
          return h.div(
            {
              class: `player-offline-banner ${barStyles.offline}`,
              role: "status",
              "aria-live": "polite",
            },
            h.span(
              failover === "paused" ? t("player.offline.paused") : t("player.offline.looping"),
            ),
            failover === "paused"
              ? h.button(
                  {
                    type: "button",
                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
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
            class: `visually-hidden`,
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
          return NowPlaying({
            active,
            roomId,
            actions: [favoriteFor(active), ratingFor(active), AddToPlaylistButton(context)],
          });
        },
        h.div(
          { class: `player-center ${barStyles.center}` },
          Transport(context),
          Timeline(context),
        ),
        h.div(
          { class: `player-side ${barStyles.side}` },
          RateMenu(context),
          panelToggle({
            panel: "queue",
            icon: queueIcon,
            label: queueLabel,
            className: `player-btn ${buttonStyles.base}`,
            shortcut: "queue",
            badge: () => snap().queueLength,
          }),
          panelToggle({
            panel: "lyrics",
            icon: lyricsIcon,
            label: t("player.lyrics"),
            className: `player-btn ${buttonStyles.base}`,
          }),
          panelToggle({
            panel: "devices",
            icon: devicesIcon,
            label: t("player.devices"),
            className: `player-btn ${buttonStyles.base}`,
          }),
          panelToggle({
            panel: "help",
            icon: helpIcon,
            label: t("player.shortcutsTitle"),
            className: `player-btn player-btn--help ${buttonStyles.help}`,
            shortcut: "help",
          }),
          h.span({ class: `player-divider ${dividerStyle}`, "aria-hidden": "true" }),
          VolumeGroup(context),
        ),
        Show({
          when: () => track() !== null,
          children: () => {
            const active = track();
            return active === null ? null : MiniPlayer({ context, active });
          },
        }),
        Show({
          when: () => uiState.value().sheetOpen,
          children: () => {
            const active = track();
            return active === null
              ? null
              : NowPlayingSheet({
                  context,
                  active,
                  annotations: [favoriteFor(active), ratingFor(active)],
                });
          },
        }),
        Show({
          when: () => uiState.value().panel === "queue",
          children: () => QueuePanel(context),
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
            HandoffPanel({ canPublish: true, onClose: () => uiState.send.ClosePanel() }),
        }),
        HandoffPrompt({
          hidden: () => uiState.value().panel !== "none" || uiState.value().sheetOpen,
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
