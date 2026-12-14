import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Predicate, Schema, Stream } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { For, Show, component } from "sigil/render";
import { computed, fromStream, onCleanup, watch, type Accessor } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { compactTrack } from "../lib/compact-track.ts";
import { openContextMenu } from "../lib/context-menu.ts";
import { formatDuration, plural, versionLabel } from "../lib/format.ts";
import { nowPlaying } from "../lib/now-playing.ts";
import { offline } from "../lib/offline.ts";
import { enqueue, enqueueNext, player, playQueue } from "../lib/player.ts";
import { hasInteractiveFocus, hasOpenDialog } from "../lib/shortcuts.ts";
import { Toasts, type ToastTone } from "../lib/toast.ts";
import { albumHref, artistHref } from "./album-tile.ts";
import {
  isCollectionOffline,
  startCollectionRadio,
  toggleCollectionOffline,
} from "./collection-commands.ts";
import { CoverArt } from "./cover-art.ts";
import { toggleOffline } from "./download-button.ts";
import { SvgIcon, ui } from "./page-kit.ts";
import { PlaylistPicker } from "./playlist-picker.ts";
import { fetchFailure } from "./queries.ts";
import type { Track as TrackSchema } from "./schemas.ts";
import { TagEditor } from "./tag-editor.ts";

const t = createTranslator("fr");

type Track = typeof TrackSchema.Type;

const playIcon = ["M8 5v14l11-7z"];
const shuffleIcon = ["M16 3h5v5", "M4 20 21 3", "M21 16v5h-5", "m15 15 6 6", "m4 4 5 5"];
const moreIcon = ["M5 12h.01", "M12 12h.01", "M19 12h.01"];
const closeIcon = ["m18 6-12 12", "m6 6 12 12"];

const styles = {
  host: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    position: "relative",
  }),
  bulkBar: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    flexWrap: "wrap",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "md",
    backgroundColor: "accentSoft",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "accentMuted",
  }),
  bulkCount: css.class({
    fontSize: "sm",
    fontWeight: "semibold",
    color: "fg",
  }),
  bulkActions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  list: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
  row: css.class({
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: "3",
    paddingInline: "2",
    paddingBlock: "1.5",
    borderRadius: "sm",
    _hover: { backgroundColor: "surface2" },
  }),
  rowChecked: css.class({
    backgroundColor: "accentSoft",
  }),
  art: css.class({
    position: "relative",
    flexShrink: 0,
    width: "40px",
    height: "40px",
  }),
  playOverlay: css.class({
    position: "absolute",
    inset: "0",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: "0",
    borderRadius: "sm",
    backgroundColor: "scrim",
    color: "fg",
    opacity: 0,
    cursor: "pointer",
    _hover: { opacity: 1 },
  }),
  main: css.class({
    flex: "1",
    minWidth: "0",
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
  title: css.class({
    fontSize: "sm",
    fontWeight: "medium",
    color: "fg",
    cursor: "pointer",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  sub: css.class({
    fontSize: "xs",
    color: "fgMuted",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  chips: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1",
    flexShrink: 0,
  }),
  duration: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    color: "fgMuted",
    flexShrink: 0,
  }),
  menuWrap: css.class({
    position: "relative",
    flexShrink: 0,
  }),
  menuPopup: css.class({
    position: "absolute",
    top: "100%",
    right: "0",
    marginTop: "1",
    minWidth: "200px",
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    padding: "1.5",
    borderRadius: "md",
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    boxShadow: "pop",
    zIndex: 30,
  }),
  menuItem: css.class({
    display: "flex",
    alignItems: "center",
    width: "full",
    paddingInline: "2",
    paddingBlock: "1.5",
    borderRadius: "xs",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
    _disabled: { opacity: 0.45, cursor: "not-allowed" },
  }),
  menuSeparator: css.class({
    height: "1px",
    backgroundColor: "borderSubtle",
    marginBlock: "1",
  }),
  tagger: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    padding: "3",
    borderRadius: "sm",
    backgroundColor: "surface1",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
  }),
  taggerHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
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

const read = <Value>(value: Value | Accessor<Value>): Value =>
  Predicate.isFunction(value) ? value() : value;

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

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

const triggerPrefix = "track-menu-";
const menuTriggerId = (trackId: string): string => `${triggerPrefix}${trackId}`;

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

const TrackListState = Schema.Struct({
  menuTrackId: Schema.String,
  playlistTrackId: Schema.String,
  bulkPlaylistOpen: Schema.Boolean,
  taggingTrackId: Schema.String,
  selected: Schema.Number,
  checkedIds: Schema.Array(Schema.String),
  anchorIndex: Schema.Number,
  focusRequested: Schema.Boolean,
});

const trackListMachine = valueMachine({
  name: "track-list",
  schema: TrackListState,
  initial: () => ({
    menuTrackId: "",
    playlistTrackId: "",
    bulkPlaylistOpen: false,
    taggingTrackId: "",
    selected: -1,
    checkedIds: [],
    anchorIndex: -1,
    focusRequested: false,
  }),
  events: {
    Select: { index: Schema.Number, focus: Schema.Boolean },
    ClearFocus: {},
    ToggleMenu: { trackId: Schema.String },
    CloseMenu: {},
    OpenPlaylist: { trackId: Schema.String },
    OpenBulkPlaylist: {},
    ClosePlaylist: {},
    OpenTagging: { trackId: Schema.String },
    CloseTagging: {},
    SetChecked: { checkedIds: Schema.Array(Schema.String), anchorIndex: Schema.Number },
    ClearSelection: {},
  },
  on: {
    Select: (state, { index, focus }) => ({
      ...state,
      selected: index,
      focusRequested: focus,
    }),
    ClearFocus: (state) => ({ ...state, focusRequested: false }),
    ToggleMenu: (state, { trackId }) => ({
      ...state,
      menuTrackId: state.menuTrackId === trackId ? "" : trackId,
    }),
    CloseMenu: (state) => ({ ...state, menuTrackId: "" }),
    OpenPlaylist: (state, { trackId }) => ({
      ...state,
      menuTrackId: "",
      playlistTrackId: trackId,
      bulkPlaylistOpen: false,
    }),
    OpenBulkPlaylist: (state) => ({
      ...state,
      menuTrackId: "",
      playlistTrackId: "",
      bulkPlaylistOpen: true,
    }),
    ClosePlaylist: (state) => ({
      ...state,
      playlistTrackId: "",
      bulkPlaylistOpen: false,
    }),
    OpenTagging: (state, { trackId }) => ({
      ...state,
      menuTrackId: "",
      taggingTrackId: trackId,
    }),
    CloseTagging: (state) => ({ ...state, taggingTrackId: "" }),
    SetChecked: (state, { checkedIds, anchorIndex }) => ({
      ...state,
      checkedIds,
      anchorIndex,
    }),
    ClearSelection: (state) => ({
      ...state,
      checkedIds: [],
      anchorIndex: -1,
    }),
  },
});

export interface TrackListProps {
  readonly tracks: ReadonlyArray<Track> | Accessor<ReadonlyArray<Track>>;
  readonly label: string;
  readonly showAlbum: boolean;
  readonly listShortcuts?: boolean | undefined;
  readonly onPlay?: ((tracks: ReadonlyArray<Track>, start: number) => void) | undefined;
}

export const TrackList = component((props: TrackListProps) =>
  Effect.gen(function* () {
    const state = yield* useMachine(trackListMachine);
    const playingState = yield* fromStream(nowPlaying(), {
      trackId: player.current()?.id ?? null,
      playing: player.state().playing,
    });
    const offlineIds = yield* fromStream(
      offline.entries().pipe(Stream.map((entries) => entries.map((entry) => entry.trackId))),
      [],
    );
    const toasts = yield* Effect.serviceOption(Toasts);
    const run = yield* FiberSet.makeRuntime();

    const notify = (message: string, tone: ToastTone = "neutral") => {
      if (Option.isSome(toasts)) {
        void run(toasts.value.show({ message, tone }));
      }
    };

    const tracks = computed(() => read(props.tracks));
    const rowElements = new Map<string, HTMLDivElement>();

    watch(() => {
      const current = state.value();
      if (!current.focusRequested) return;
      const track = tracks()[current.selected];
      if (track === undefined) return;
      const el = rowElements.get(track.id);
      if (el !== undefined) {
        el.focus();
        state.send.ClearFocus();
      }
    });

    const doc = globalThis.document;
    if (doc !== undefined) {
      const onKeyDown = (event: KeyboardEvent) => {
        const current = state.value();
        if (event.key === "Escape" && current.menuTrackId !== "") {
          event.preventDefault();
          state.send.CloseMenu();
          return;
        }
        if (
          event.key === "Escape" &&
          current.checkedIds.length > 0 &&
          !event.defaultPrevented &&
          !hasOpenDialog()
        ) {
          event.preventDefault();
          state.send.ClearSelection();
          return;
        }
        if (
          props.listShortcuts === false ||
          current.menuTrackId !== "" ||
          current.playlistTrackId !== "" ||
          current.bulkPlaylistOpen
        ) {
          return;
        }
        if (
          event.defaultPrevented ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.repeat ||
          hasOpenDialog() ||
          isEditableTarget(event.target)
        ) {
          return;
        }
        if (event.key !== "j" && event.key !== "k") return;
        const list = tracks();
        if (list.length === 0) return;
        event.preventDefault();
        const delta = event.key === "j" ? 1 : -1;
        const last = list.length - 1;
        const nextIndex =
          current.selected < 0
            ? delta > 0
              ? 0
              : last
            : Math.min(last, Math.max(0, current.selected + delta));
        state.send.Select({ index: nextIndex, focus: true });
      };

      const onDocClick = (event: MouseEvent) => {
        if (state.value().menuTrackId === "") return;
        const target = event.target;
        if (target instanceof HTMLElement && target.closest(".track-menu-wrap") !== null) return;
        state.send.CloseMenu();
      };

      doc.addEventListener("keydown", onKeyDown);
      doc.addEventListener("click", onDocClick);
      onCleanup(() => {
        doc.removeEventListener("keydown", onKeyDown);
        doc.removeEventListener("click", onDocClick);
      });
    }

    const playAt = (index: number) => {
      state.send.Select({ index, focus: false });
      const list = tracks();
      if (props.onPlay !== undefined) props.onPlay(list, index);
      else playQueue({ tracks: list, start: index });
    };

    const toggleCheck = (index: number, shift: boolean) => {
      const list = tracks();
      const track = list[index];
      if (track === undefined) return;
      const current = state.value();
      const nextSet = new Set(current.checkedIds);
      if (shift && current.anchorIndex >= 0 && current.anchorIndex < list.length) {
        const start = Math.min(current.anchorIndex, index);
        const end = Math.max(current.anchorIndex, index);
        for (let cursor = start; cursor <= end; cursor += 1) {
          const item = list[cursor];
          if (item !== undefined) nextSet.add(item.id);
        }
        state.send.SetChecked({ checkedIds: [...nextSet], anchorIndex: index });
        return;
      }
      if (nextSet.has(track.id)) nextSet.delete(track.id);
      else nextSet.add(track.id);
      state.send.SetChecked({ checkedIds: [...nextSet], anchorIndex: index });
    };

    const runRadio = (track: Track) => {
      void run(
        fetchFailure(() => api.library.similarTracks(track.id, { limit: 20 })).pipe(
          Effect.match({
            onSuccess: (list) => {
              if (list.items.length === 0) {
                playQueue({ tracks: [track], start: 0 });
                notify(t("track.toast.radioEmpty"));
                return;
              }
              playQueue({ tracks: [track, ...list.items], start: 0 });
              notify(t("track.toast.radioStarted", { count: list.items.length }), "success");
            },
            onFailure: () => {
              notify(t("track.toast.radioFailed"), "danger");
            },
          }),
        ),
      );
    };

    const runShare = (trackId: string) => {
      void run(
        fetchFailure(() =>
          api.library.shares.create({ targetType: "track", targetId: trackId }),
        ).pipe(
          Effect.match({
            onSuccess: (link) => {
              const origin =
                globalThis.window === undefined ? "" : globalThis.window.location.origin;
              const fullUrl = `${origin}${link.path}`;
              const clipboard = globalThis.navigator?.clipboard;
              if (clipboard !== undefined) {
                void clipboard.writeText(fullUrl).catch(() => undefined);
              }
              notify(t("track.toast.shared", { url: fullUrl }), "success");
            },
            onFailure: () => {
              notify(t("track.toast.shareFailed"), "danger");
            },
          }),
        ),
      );
    };

    const runToggleOffline = (track: Track, remove: boolean) => {
      void run(
        toggleOffline({ track, remove }).pipe(
          Effect.match({
            onSuccess: () => {
              notify(t(remove ? "track.toast.offlineRemoved" : "track.toast.offline"));
            },
            onFailure: () => {
              notify(t("track.toast.offlineFailed"), "danger");
            },
          }),
        ),
      );
    };

    const checkedTrackIds = computed(() => {
      const ids = state.value().checkedIds;
      if (ids.length === 0) return [];
      const set = new Set(ids);
      return tracks()
        .filter((track) => set.has(track.id))
        .map((track) => track.id);
    });

    const bulkTitle = computed(() =>
      plural({
        count: checkedTrackIds().length,
        one: "track.bulk.count.one",
        other: "track.bulk.count.other",
      }),
    );

    const playlistTrack = computed(() => {
      const id = state.value().playlistTrackId;
      return id === "" ? undefined : tracks().find((track) => track.id === id);
    });

    const pickerOpen = computed(() => {
      const current = state.value();
      return current.bulkPlaylistOpen
        ? checkedTrackIds().length > 0
        : playlistTrack() !== undefined;
    });

    return h.div(
      { class: `track-list-host ${styles.host}` },
      Show({
        when: () => checkedTrackIds().length > 0,
        children: () =>
          h.div(
            {
              class: `bulk-bar ${styles.bulkBar}`,
              role: "region",
              "aria-label": bulkTitle,
            },
            h.span({ class: `bulk-bar-count ${styles.bulkCount}` }, bulkTitle),
            h.div(
              { class: `bulk-bar-actions ${styles.bulkActions}` },
              h.button(
                {
                  type: "button",
                  class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                  onClick: () => {
                    const set = new Set(state.value().checkedIds);
                    const checked = tracks().filter((track) => set.has(track.id));
                    if (checked.length === 0) return;
                    state.send.ClearSelection();
                    playQueue({ tracks: checked, start: 0 });
                  },
                },
                t("track.bulk.playNow"),
              ),
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                  onClick: () => {
                    const set = new Set(state.value().checkedIds);
                    const checked = tracks().filter((track) => set.has(track.id));
                    if (checked.length === 0) return;
                    state.send.ClearSelection();
                    for (const track of checked) enqueue(track);
                    notify(
                      plural({
                        count: checked.length,
                        one: "track.toast.queuedMany.one",
                        other: "track.toast.queuedMany.other",
                      }),
                      "success",
                    );
                  },
                },
                t("track.bulk.enqueue"),
              ),
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                  onClick: () => {
                    if (checkedTrackIds().length > 0) state.send.OpenBulkPlaylist();
                  },
                },
                t("track.bulk.playlist"),
              ),
              Show({
                when: () => checkedTrackIds().length < tracks().length,
                children: () =>
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                      onClick: () => {
                        const list = tracks();
                        state.send.SetChecked({
                          checkedIds: list.map((track) => track.id),
                          anchorIndex: list.length > 0 ? 0 : -1,
                        });
                      },
                    },
                    t("track.bulk.selectAll"),
                  ),
              }),
              h.button(
                {
                  type: "button",
                  class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                  onClick: () => state.send.ClearSelection(),
                },
                t("track.bulk.clear"),
              ),
            ),
          ),
      }),
      h.div(
        {
          class: [
            `track-list ${styles.list}`,
            () => checkedTrackIds().length > 0 && "track-list--selecting",
          ],
          role: "list",
          "aria-label": props.label,
        },
        For({
          each: tracks,
          key: (track) => track.id,
          children: (track, index) => {
            const tags = visibleTags(track);
            const version =
              track.version === undefined || track.version === null || track.version === "original"
                ? undefined
                : track.version;
            const hasArtists = track.artists.length > 0;
            const hasAlbum = props.showAlbum && track.albumTitle.length > 0;
            const firstArtist = track.artists[0];

            const isCurrent = () => playingState().trackId === track.id;
            const isChecked = () => state.value().checkedIds.includes(track.id);
            const isMenuOpen = () => state.value().menuTrackId === track.id;
            const isTagging = () => state.value().taggingTrackId === track.id;
            const isOffline = () => offlineIds().includes(track.id);
            const focusIndex = () => {
              const selected = state.value().selected;
              return selected >= 0 && selected < tracks().length ? selected : 0;
            };

            return h.div(
              { class: ui.stack },
              h.div(
                {
                  class: [
                    `track-row ${styles.row}`,
                    () => isChecked() && `track-row--checked ${styles.rowChecked}`,
                  ],
                  role: "listitem",
                  tabindex: () => (index() === focusIndex() ? "0" : "-1"),
                  "data-index": () => String(index()),
                  "data-selected": () => (index() === state.value().selected ? "true" : undefined),
                  "aria-current": () => (isCurrent() ? "true" : undefined),
                  ref: (el) => {
                    rowElements.set(track.id, el);
                  },
                  onDblClick: () => playAt(index()),
                  onFocus: () => state.send.Select({ index: index(), focus: false }),
                  onKeyDown: (event) => {
                    if (hasInteractiveFocus()) return;
                    if (event.key === "Enter") {
                      event.preventDefault();
                      playAt(index());
                      return;
                    }
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      const last = tracks().length - 1;
                      if (last < 0) return;
                      event.preventDefault();
                      const nextIdx = Math.min(
                        last,
                        Math.max(0, index() + (event.key === "ArrowDown" ? 1 : -1)),
                      );
                      state.send.Select({ index: nextIdx, focus: true });
                    }
                  },
                  onContextMenu: (event) => {
                    event.preventDefault();
                    state.send.CloseMenu();
                    openContextMenu({
                      x: event.clientX,
                      y: event.clientY,
                      target: {
                        kind: "track",
                        track: compactTrack(track),
                        artistId: firstArtist?.id ?? null,
                      },
                    });
                  },
                },
                h.input({
                  class: "track-check",
                  type: "checkbox",
                  "aria-label": t("track.select", { title: track.title }),
                  checked: isChecked,
                  onClick: (event) => toggleCheck(index(), event.shiftKey),
                }),
                h.div(
                  { class: `track-art ${styles.art}` },
                  CoverArt({
                    kind: "album",
                    id: track.albumId,
                    coverId: track.coverId,
                    title: track.albumTitle,
                    size: "sm",
                  }),
                  () =>
                    isCurrent()
                      ? h.span(
                          {
                            class: "eq",
                            "data-playing": () => (playingState().playing ? "true" : "false"),
                            "aria-hidden": "true",
                          },
                          h.i(),
                          h.i(),
                          h.i(),
                        )
                      : null,
                  h.button(
                    {
                      type: "button",
                      class: `play track-play ${styles.playOverlay}`,
                      tabindex: "-1",
                      "aria-label": t("track.play", { title: track.title }),
                      onClick: () => playAt(index()),
                    },
                    SvgIcon(playIcon),
                  ),
                ),
                h.div(
                  { class: `track-main ${styles.main}` },
                  h.span(
                    {
                      class: `track-title ${styles.title}`,
                      title: track.title,
                      onClick: () => playAt(index()),
                    },
                    track.title,
                    () =>
                      isCurrent()
                        ? h.span(
                            { class: `visually-hidden ${styles.visuallyHidden}` },
                            ` — ${t("track.nowPlaying")}`,
                          )
                        : null,
                  ),
                  h.span(
                    {
                      class: `track-sub ${styles.sub}`,
                      title: [
                        track.artists.map((artist) => artist.name).join(", "),
                        hasAlbum ? track.albumTitle : undefined,
                      ]
                        .filter((part) => part !== undefined && part.length > 0)
                        .join(" — "),
                    },
                    ...track.artists.flatMap((artist, position) => [
                      position > 0 ? ", " : null,
                      h.a({ href: artistHref(artist.id), tabindex: "-1" }, artist.name),
                    ]),
                    hasArtists && hasAlbum ? " — " : null,
                    hasAlbum
                      ? h.a({ href: albumHref(track.albumId), tabindex: "-1" }, track.albumTitle)
                      : null,
                  ),
                ),
                h.div(
                  { class: `track-chips ${styles.chips}` },
                  ...tags.map((view) =>
                    h.span(
                      {
                        class: `chip ${ui.badge}`,
                        "data-kind": view.tag.facet === "contexte" ? "ctx" : undefined,
                        title: view.tag.name,
                      },
                      view.tag.name,
                    ),
                  ),
                  version !== undefined
                    ? h.span({ class: `chip chip--version ${ui.badge}` }, versionLabel(version))
                    : null,
                ),
                h.span(
                  { class: `track-duration ${styles.duration}` },
                  formatDuration(track.durationMs / 1000),
                ),
                h.div(
                  { class: `track-menu-wrap ${styles.menuWrap}` },
                  h.button(
                    {
                      type: "button",
                      id: menuTriggerId(track.id),
                      class: `btn btn-ghost btn-icon btn-sm track-more ${ui.btn} ${ui.btnGhost} ${ui.btnIcon} ${ui.btnSm}`,
                      "aria-label": t("track.more", { title: track.title }),
                      "aria-haspopup": "menu",
                      "aria-expanded": () => (isMenuOpen() ? "true" : "false"),
                      onClick: () => state.send.ToggleMenu({ trackId: track.id }),
                    },
                    SvgIcon(moreIcon),
                  ),
                  Show({
                    when: isMenuOpen,
                    children: () =>
                      h.div(
                        { class: `menu-popup ${styles.menuPopup}`, role: "menu" },
                        h.button(
                          {
                            type: "button",
                            role: "menuitem",
                            class: `menu-item ${styles.menuItem}`,
                            onClick: () => {
                              state.send.CloseMenu();
                              enqueueNext(track);
                              notify(t("track.toast.next"));
                            },
                          },
                          t("track.menu.playNext"),
                        ),
                        h.button(
                          {
                            type: "button",
                            role: "menuitem",
                            class: `menu-item ${styles.menuItem}`,
                            onClick: () => {
                              state.send.CloseMenu();
                              enqueue(track);
                              notify(t("track.toast.queued"));
                            },
                          },
                          t("track.menu.enqueue"),
                        ),
                        h.button(
                          {
                            type: "button",
                            role: "menuitem",
                            class: `menu-item ${styles.menuItem}`,
                            onClick: () => {
                              state.send.CloseMenu();
                              runRadio(track);
                            },
                          },
                          t("track.menu.radio"),
                        ),
                        h.button(
                          {
                            type: "button",
                            role: "menuitem",
                            class: `menu-item ${styles.menuItem}`,
                            onClick: () => {
                              state.send.CloseMenu();
                              runShare(track.id);
                            },
                          },
                          t("track.menu.share"),
                        ),
                        h.button(
                          {
                            type: "button",
                            role: "menuitem",
                            class: `menu-item ${styles.menuItem}`,
                            onClick: () => state.send.OpenPlaylist({ trackId: track.id }),
                          },
                          t("track.menu.addToPlaylist"),
                        ),
                        h.button(
                          {
                            type: "button",
                            role: "menuitem",
                            class: `menu-item ${styles.menuItem}`,
                            onClick: () => state.send.OpenTagging({ trackId: track.id }),
                          },
                          t("track.menu.tag"),
                        ),
                        h.button(
                          {
                            type: "button",
                            role: "menuitem",
                            class: `menu-item ${styles.menuItem}`,
                            onClick: () => {
                              const remove = isOffline();
                              state.send.CloseMenu();
                              runToggleOffline(track, remove);
                            },
                          },
                          () =>
                            t(isOffline() ? "track.menu.removeOffline" : "track.menu.keepOffline"),
                        ),
                        h.div({
                          class: `menu-separator ${styles.menuSeparator}`,
                          role: "separator",
                        }),
                        h.a(
                          {
                            role: "menuitem",
                            class: `menu-item ${styles.menuItem}`,
                            href: albumHref(track.albumId),
                            onClick: () => state.send.CloseMenu(),
                          },
                          t("track.menu.goAlbum"),
                        ),
                        firstArtist !== undefined
                          ? h.a(
                              {
                                role: "menuitem",
                                class: `menu-item ${styles.menuItem}`,
                                href: artistHref(firstArtist.id),
                                onClick: () => state.send.CloseMenu(),
                              },
                              t("track.menu.goArtist"),
                            )
                          : h.button(
                              {
                                type: "button",
                                role: "menuitem",
                                class: `menu-item ${styles.menuItem}`,
                                disabled: true,
                              },
                              t("track.menu.goArtist"),
                            ),
                      ),
                  }),
                ),
              ),
              Show({
                when: isTagging,
                children: () =>
                  h.div(
                    { class: `track-tagger ${styles.tagger}`, role: "listitem" },
                    h.div(
                      { class: `track-tagger-head ${styles.taggerHead}` },
                      h.h3(t("track.tags.title", { title: track.title })),
                      h.button(
                        {
                          type: "button",
                          class: `btn btn-ghost btn-icon btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnIcon} ${ui.btnSm}`,
                          "aria-label": t("track.tags.close"),
                          onClick: () => state.send.CloseTagging(),
                        },
                        SvgIcon(closeIcon),
                      ),
                    ),
                    TagEditor({ target: { type: "track" as const, id: track.id } }),
                  ),
              }),
            );
          },
        }),
      ),
      Show({
        when: pickerOpen,
        children: () => {
          const isBulk = state.value().bulkPlaylistOpen;
          const ids = checkedTrackIds();
          const chosen = playlistTrack();
          return PlaylistPicker({
            trackId: isBulk ? (ids[0] ?? "") : (chosen?.id ?? ""),
            ...(isBulk ? { trackIds: ids } : {}),
            title: isBulk ? bulkTitle() : (chosen?.title ?? ""),
            open: pickerOpen,
            onClose: () => state.send.ClosePlaylist(),
          });
        },
      }),
    );
  }),
);

const CollectionActionsState = Schema.Struct({
  menuOpen: Schema.Boolean,
  busy: Schema.Boolean,
});

const collectionActionsMachine = valueMachine({
  name: "collection-actions",
  schema: CollectionActionsState,
  initial: () => ({ menuOpen: false, busy: false }),
  events: {
    ToggleMenu: {},
    CloseMenu: {},
    SetBusy: { busy: Schema.Boolean },
  },
  on: {
    ToggleMenu: (state) => ({ ...state, menuOpen: !state.menuOpen }),
    CloseMenu: (state) => ({ ...state, menuOpen: false }),
    SetBusy: (state, { busy }) => ({ ...state, busy, menuOpen: false }),
  },
});

export interface CollectionActionsProps {
  readonly tracks: ReadonlyArray<Track> | Accessor<ReadonlyArray<Track>>;
  readonly artistId?: string | undefined;
  readonly offline?: boolean | undefined;
}

export const CollectionActions = component((props: CollectionActionsProps) =>
  Effect.gen(function* () {
    const state = yield* useMachine(collectionActionsMachine);
    const offlineIds = yield* fromStream(
      props.offline === true
        ? offline.entries().pipe(Stream.map((entries) => entries.map((entry) => entry.trackId)))
        : Stream.empty,
      [],
    );
    const toasts = yield* Effect.serviceOption(Toasts);
    const run = yield* FiberSet.makeRuntime();

    const notify = (message: string, tone: ToastTone = "neutral") => {
      if (Option.isSome(toasts)) {
        void run(toasts.value.show({ message, tone }));
      }
    };

    const tracks = computed(() => read(props.tracks));
    const empty = computed(() => tracks().length === 0);

    const offlineLabel = computed(() => {
      if (state.value().busy) return t("track.toast.collectionOfflineBusy");
      return t(
        isCollectionOffline({
          trackIds: tracks().map((track) => track.id),
          offlineIds: offlineIds(),
        })
          ? "track.menu.removeOffline"
          : "track.menu.keepOffline",
      );
    });

    const queueTracks = (next: boolean) => {
      state.send.CloseMenu();
      const list = tracks();
      if (next && player.state().order.length > 0) {
        list.toReversed().forEach((track) => enqueueNext(track));
      } else {
        list.forEach((track) => enqueue(track));
      }
      notify(
        plural({
          count: list.length,
          one: "track.toast.queuedMany.one",
          other: "track.toast.queuedMany.other",
        }),
      );
    };

    return h.div(
      { class: `page-actions ${ui.pageActions}` },
      h.button(
        {
          type: "button",
          class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
          disabled: empty,
          onClick: () => {
            playQueue({ tracks: tracks(), start: 0 });
          },
        },
        SvgIcon(playIcon),
        t("library.play"),
      ),
      h.button(
        {
          type: "button",
          class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
          disabled: empty,
          onClick: () => {
            playQueue({ tracks: shuffled(tracks()), start: 0 });
          },
        },
        SvgIcon(shuffleIcon),
        t("library.shuffle"),
      ),
      h.div(
        { class: styles.menuWrap },
        h.button(
          {
            type: "button",
            class: `btn btn-ghost btn-icon ${ui.btn} ${ui.btnGhost} ${ui.btnIcon}`,
            disabled: empty,
            "aria-label": t("library.more"),
            "aria-haspopup": "menu",
            "aria-expanded": () => (state.value().menuOpen ? "true" : "false"),
            onClick: () => state.send.ToggleMenu(),
          },
          SvgIcon(moreIcon),
        ),
        Show({
          when: () => state.value().menuOpen,
          children: () =>
            h.div(
              { class: `menu-popup ${styles.menuPopup}`, role: "menu" },
              h.button(
                {
                  type: "button",
                  role: "menuitem",
                  class: `menu-item ${styles.menuItem}`,
                  onClick: () => queueTracks(true),
                },
                t("track.menu.playNext"),
              ),
              h.button(
                {
                  type: "button",
                  role: "menuitem",
                  class: `menu-item ${styles.menuItem}`,
                  onClick: () => queueTracks(false),
                },
                t("track.menu.enqueue"),
              ),
              h.button(
                {
                  type: "button",
                  role: "menuitem",
                  class: `menu-item ${styles.menuItem}`,
                  disabled: () => state.value().busy,
                  onClick: () => {
                    if (state.value().busy) return;
                    state.send.SetBusy({ busy: true });
                    void run(
                      startCollectionRadio(tracks()).pipe(
                        Effect.tap((outcome) =>
                          Effect.sync(() => {
                            state.send.SetBusy({ busy: false });
                            notify(outcome.message, outcome.tone);
                          }),
                        ),
                      ),
                    );
                  },
                },
                t("track.menu.radio"),
              ),
              props.offline === true
                ? h.button(
                    {
                      type: "button",
                      role: "menuitem",
                      class: `menu-item ${styles.menuItem}`,
                      disabled: () => state.value().busy,
                      onClick: () => {
                        if (state.value().busy) return;
                        const remove = isCollectionOffline({
                          trackIds: tracks().map((track) => track.id),
                          offlineIds: offlineIds(),
                        });
                        state.send.SetBusy({ busy: true });
                        void run(
                          toggleCollectionOffline({ tracks: tracks(), remove }).pipe(
                            Effect.tap((outcome) =>
                              Effect.sync(() => {
                                state.send.SetBusy({ busy: false });
                                notify(outcome.message, outcome.tone);
                              }),
                            ),
                          ),
                        );
                      },
                    },
                    offlineLabel,
                  )
                : null,
              props.artistId !== undefined
                ? h.a(
                    {
                      role: "menuitem",
                      class: `menu-item ${styles.menuItem}`,
                      href: artistHref(props.artistId),
                      onClick: () => state.send.CloseMenu(),
                    },
                    t("track.menu.goArtist"),
                  )
                : null,
            ),
        }),
      ),
    );
  }),
);
