import { Effect, FiberSet, Option, Predicate, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { Show, component } from "sigil/render";
import { Router } from "sigil/router";
import { computed, fromStream, onCleanup, watch } from "sigil/signal";
import {
  albumRoute,
  artistRoute,
  importsRoute,
  libraryRoute,
  playlistsRoute,
  pluginsRoute,
  queueRoute,
  settingsRoute,
} from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { next, player, playQueue, togglePlay, toggleShuffle } from "../lib/player.ts";
import {
  playerChord,
  playerShortcutPreferences,
  shortcutCaps,
  type ShortcutOverrides,
} from "../lib/player-shortcuts.ts";
import { type GoRoute, goShortcuts, hasOpenDialog, isApple } from "../lib/shortcuts.ts";
import { makeState } from "../lib/state.ts";
import { fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";
import { t } from "../lib/locale.ts";
import { fuzzyMatch, isContiguousMatch } from "../lib/fuzzy-match.ts";
import { SvgIcon } from "./page-kit.ts";
import { nextIcon, playIcon, queueIcon, shuffleIcon, plusIcon } from "./player-icons.ts";
import {
  albumIcon,
  artistIcon,
  discoverIcon,
  historyIcon,
  homeIcon,
  importIcon,
  offlineIcon,
  playlistIcon,
  pluginIcon,
  queryIcon,
  releasesIcon,
  settingsIcon,
  tagIcon,
  trackIcon,
} from "./menu-icons.ts";

const paletteOpenRequests = makeState(0);

export const requestOpenCommandPalette = (): void => {
  paletteOpenRequests.update((count) => count + 1);
};

const styles = {
  backdrop: css.class({
    position: "fixed",
    inset: "0",
    backgroundColor: "scrim",
    zIndex: 60,
  }),
  viewport: css.class({
    position: "fixed",
    inset: "0",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    paddingTop: "12dvh",
    paddingInline: "4",
    mobile: { paddingTop: "calc(8px + var(--safe-top))", paddingInline: "2" },
    zIndex: 61,
    pointerEvents: "none",
  }),
  palette: css.class({
    pointerEvents: "auto",
    width: "min(560px, 100%)",
    maxHeight: "70dvh",
    mobile: { maxHeight: "calc(100dvh - 16px - var(--safe-top))" },
    display: "flex",
    flexDirection: "column",
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    borderRadius: "lg",
    boxShadow: "modal",
    overflow: "hidden",
  }),
  input: css.class({
    width: "full",
    paddingInline: "4",
    paddingBlock: "3",
    borderWidth: "0",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "md",
    coarse: { fontSize: "16px" },
    outlineStyle: "none",
  }),
  list: css.class({
    overflowY: "auto",
    padding: "2",
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  group: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
  groupLabel: css.class({
    paddingInline: "2",
    paddingBlock: "1",
    fontSize: "xs",
    fontWeight: "semibold",
    color: "fgMuted",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    width: "full",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    coarse: { minHeight: "controlLg" },
    _hover: { backgroundColor: "surface2" },
    _selected: { backgroundColor: "accentSoft" },
  }),
  rowIcon: css.class({
    display: "inline-flex",
    width: "iconMd",
    height: "iconMd",
    flexShrink: 0,
    color: "fgMuted",
  }),
  rowLabel: css.class({
    flex: "1",
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  match: css.class({
    color: "accent",
    fontWeight: "semibold",
  }),
  hint: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    color: "fgMuted",
    flexShrink: 0,
  }),
  empty: css.class({
    margin: "0",
    padding: "4",
    textAlign: "center",
    color: "fgMuted",
    fontSize: "sm",
  }),
};

const SearchResults = Schema.Struct({
  tracks: Schema.Array(Track),
  albums: Schema.Array(
    Schema.Struct({ id: Schema.String, title: Schema.String, year: Schema.NullOr(Schema.Number) }),
  ),
  artists: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

const noResults: typeof SearchResults.Type = { tracks: [], albums: [], artists: [] };

const SearchLibraryQuery = Query.make({
  name: "commandPalette/SearchLibrary",
  arg: Schema.Struct({ q: Schema.String }),
  lookup: ({ q }) =>
    q.length < 2
      ? Effect.succeed(noResults)
      : fetchFailure(async () => {
          const result = await api.library.search({ q, limit: 8 });
          return {
            tracks: result.tracks.items,
            albums: result.albums.items,
            artists: result.artists.items,
          };
        }),
  staleTime: 30_000,
});

type PlayerActionId = "togglePlay" | "next" | "shuffle";

type StaticRouteTarget = GoRoute;

type PaletteTarget =
  | { readonly kind: "static"; readonly route: StaticRouteTarget }
  | { readonly kind: "album"; readonly albumId: string }
  | { readonly kind: "artist"; readonly artistId: string };

const goRouteForKey = (key: string): StaticRouteTarget | undefined =>
  goShortcuts.find((shortcut) => shortcut.key === key)?.route;

type PaletteActionItem =
  | {
      readonly kind: "action";
      readonly actionKind: "player";
      readonly id: string;
      readonly label: string;
      readonly icon: ReadonlyArray<string>;
      readonly playerAction: PlayerActionId;
    }
  | {
      readonly kind: "action";
      readonly actionKind: "route";
      readonly id: string;
      readonly label: string;
      readonly icon: ReadonlyArray<string>;
      readonly hint: string;
      readonly target: PaletteTarget;
    };

interface PaletteRouteItem {
  readonly kind: "route";
  readonly id: string;
  readonly label: string;
  readonly icon: ReadonlyArray<string>;
  readonly hint: string;
  readonly target: PaletteTarget;
}

interface PaletteTrackItem {
  readonly kind: "track";
  readonly id: string;
  readonly label: string;
  readonly icon: ReadonlyArray<string>;
  readonly hint: string;
  readonly track: typeof Track.Type;
}

type PaletteRow = PaletteActionItem | PaletteRouteItem | PaletteTrackItem;

interface PaletteSection {
  readonly id: string;
  readonly title: string;
  readonly items: ReadonlyArray<PaletteRow>;
}

const actionsList = (playingAlbumId: string | null): ReadonlyArray<PaletteActionItem> => {
  const items: Array<PaletteActionItem> = [
    {
      kind: "action",
      actionKind: "player",
      id: "toggle-play",
      icon: playIcon,
      label: t("palette.action.togglePlay"),
      playerAction: "togglePlay",
    },
    {
      kind: "action",
      actionKind: "player",
      id: "next-track",
      icon: nextIcon,
      label: t("palette.action.next"),
      playerAction: "next",
    },
    {
      kind: "action",
      actionKind: "player",
      id: "toggle-shuffle",
      icon: shuffleIcon,
      label: t("palette.action.shuffle"),
      playerAction: "shuffle",
    },
  ];
  if (playingAlbumId !== null) {
    items.push({
      kind: "action",
      actionKind: "route",
      id: "open-playing-album",
      icon: albumIcon,
      label: t("palette.action.openPlayingAlbum"),
      hint: "",
      target: { kind: "album", albumId: playingAlbumId },
    });
  }
  items.push(
    {
      kind: "action",
      actionKind: "route",
      id: "new-playlist",
      icon: plusIcon,
      label: t("palette.action.newPlaylist"),
      hint: "g p",
      target: { kind: "static", route: playlistsRoute },
    },
    {
      kind: "action",
      actionKind: "route",
      id: "go-queue",
      icon: queueIcon,
      label: t("palette.action.queue"),
      hint: "g f",
      target: { kind: "static", route: queueRoute },
    },
    {
      kind: "action",
      actionKind: "route",
      id: "go-imports",
      icon: importIcon,
      label: t("palette.action.imports"),
      hint: "g i",
      target: { kind: "static", route: importsRoute },
    },
    {
      kind: "action",
      actionKind: "route",
      id: "go-plugins",
      icon: pluginIcon,
      label: t("palette.action.plugins"),
      hint: "g x",
      target: { kind: "static", route: pluginsRoute },
    },
    {
      kind: "action",
      actionKind: "route",
      id: "go-settings",
      icon: settingsIcon,
      label: t("palette.action.settings"),
      hint: "g s",
      target: { kind: "static", route: settingsRoute },
    },
  );
  return items;
};

const goToDestinations = goShortcuts.filter((shortcut) => shortcut.paletteGoTo);

const goToIcons: Readonly<Record<string, ReadonlyArray<string>>> = {
  h: homeIcon,
  l: trackIcon,
  a: albumIcon,
  r: artistIcon,
  p: playlistIcon,
  t: tagIcon,
  q: queryIcon,
  d: discoverIcon,
  n: releasesIcon,
  o: offlineIcon,
  e: historyIcon,
};

const hasContiguousMatch = (query: string, texts: ReadonlyArray<string>): boolean =>
  texts.some((text) => Option.exists(fuzzyMatch(query, text), isContiguousMatch));

const bestScore = (query: string, texts: ReadonlyArray<string>): Option.Option<number> =>
  texts.reduce<Option.Option<number>>(
    (best, text) =>
      Option.match(fuzzyMatch(query, text), {
        onNone: () => best,
        onSome: (match) =>
          Option.some(
            Option.match(best, {
              onNone: () => match.score,
              onSome: (score) => Math.max(score, match.score),
            }),
          ),
      }),
    Option.none(),
  );

const rankByFuzzy = <Item>(options: {
  readonly query: string;
  readonly onlyContiguous: boolean;
  readonly items: ReadonlyArray<Item>;
  readonly texts: (item: Item) => ReadonlyArray<string>;
}): ReadonlyArray<Item> =>
  options.items
    .flatMap((item) =>
      Option.match(bestScore(options.query, options.texts(item)), {
        onNone: () => [],
        onSome: (score) =>
          options.onlyContiguous && !hasContiguousMatch(options.query, options.texts(item))
            ? []
            : [{ item, score }],
      }),
    )
    .toSorted((left, right) => right.score - left.score)
    .map((entry) => entry.item);

const highlightLabel = (label: string, query: string) => {
  const positions = Option.match(fuzzyMatch(query, label), {
    onNone: () => new Set<number>(),
    onSome: (match) => new Set(match.positions),
  });
  if (positions.size === 0) return [label];
  const segments: Array<{ text: string; marked: boolean }> = [];
  Array.from(label).forEach((char, index) => {
    const marked = positions.has(index);
    const last = segments.at(-1);
    if (last !== undefined && last.marked === marked) {
      last.text += char;
      return;
    }
    segments.push({ text: char, marked });
  });
  return segments.map((segment) =>
    segment.marked
      ? h.span({ class: `palette-match ${styles.match}` }, segment.text)
      : segment.text,
  );
};

const currentPlayingAlbumId = (): string | null => {
  const track = player.current();
  return track !== null && track.albumId.length > 0 ? track.albumId : null;
};

const playingAlbumFeed = (): Stream.Stream<string | null> =>
  player.changes().pipe(
    Stream.map((state) => {
      const track = state.queue[state.order[state.cursor] ?? -1];
      return track !== undefined && track.albumId.length > 0 ? track.albumId : null;
    }),
    Stream.changes,
  );

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

const focusLibraryInput = (): void => {
  const doc = globalThis.document;
  if (doc === undefined) return;
  const focus = (): void => {
    const input = doc.querySelector(".library-search");
    if (input instanceof HTMLInputElement) input.focus();
  };
  if (Predicate.isFunction(globalThis.requestAnimationFrame)) requestAnimationFrame(focus);
  else focus();
};

const rowHint = (row: PaletteRow, shortcuts: ShortcutOverrides): string => {
  if (row.kind !== "action" || row.actionKind !== "player") return row.hint;
  const chord = playerChord(
    shortcuts,
    row.playerAction === "togglePlay" ? "space" : row.playerAction,
  );
  if (chord === null) return "";
  const caps = shortcutCaps(chord);
  return isApple && chord.alt
    ? caps.map((cap) => (cap === "Alt" ? "⌥" : cap)).join("")
    : caps.join("+");
};

const PaletteState = Schema.Struct({
  open: Schema.Boolean,
  query: Schema.String,
  selected: Schema.Number,
});

const paletteMachine = valueMachine({
  name: "command-palette",
  schema: PaletteState,
  initial: () => ({ open: false, query: "", selected: 0 }),
  events: {
    Toggle: {},
    Open: {},
    Close: {},
    SetQuery: { query: Schema.String },
    SetSelected: { index: Schema.Number },
  },
  on: {
    Toggle: (state) => ({ open: !state.open, query: "", selected: 0 }),
    Open: () => ({ open: true, query: "", selected: 0 }),
    Close: () => ({ open: false, query: "", selected: 0 }),
    SetQuery: (state, { query }) => ({ ...state, query, selected: 0 }),
    SetSelected: (state, { index }) => ({ ...state, selected: index }),
  },
});

export const CommandPalette = component(() =>
  Effect.gen(function* () {
    const router = yield* Router;
    const state = yield* useMachine(paletteMachine);
    const playingAlbumId = yield* fromStream(playingAlbumFeed(), currentPlayingAlbumId());
    const shortcuts = yield* fromStream(
      playerShortcutPreferences.changes,
      playerShortcutPreferences.get(),
    );
    const searchResult = yield* SearchLibraryQuery.use(() => ({
      q: state.value().open ? state.value().query.trim() : "",
    }));
    const run = yield* FiberSet.makeRuntime();

    yield* Effect.forkScoped(
      paletteOpenRequests.changes().pipe(
        Stream.drop(1),
        Stream.runForEach(() => Effect.sync(() => state.send.Toggle())),
      ),
    );

    const navigateTarget = (target: PaletteTarget) => {
      switch (target.kind) {
        case "static":
          void run(router.navigate(target.route));
          break;
        case "album":
          void run(router.navigate(albumRoute, { params: { albumId: target.albumId } }));
          break;
        case "artist":
          void run(router.navigate(artistRoute, { params: { artistId: target.artistId } }));
          break;
      }
    };

    const sections = computed<ReadonlyArray<PaletteSection>>(() => {
      const result = searchResult();
      const matched = AsyncResult.isSuccess(result) ? result.value : noResults;
      const query = state.value().query;

      const actionItems = actionsList(playingAlbumId());
      const destinations = goToDestinations.flatMap((destination) => {
        const route = goRouteForKey(destination.key);
        if (route === undefined) return [];
        const item: PaletteRouteItem = {
          kind: "route",
          id: `go-${destination.key}`,
          label: t(destination.place),
          icon: goToIcons[destination.key] ?? homeIcon,
          hint: `g ${destination.key}`,
          target: { kind: "static", route },
        };
        return [{ item, keywords: (destination.keywords ?? []).map((keyword) => t(keyword)) }];
      });
      const onlyContiguous = hasContiguousMatch(query, [
        ...actionItems.map((item) => item.label),
        ...destinations.flatMap((destination) => [destination.item.label, ...destination.keywords]),
        ...matched.tracks.map((track) => track.title),
        ...matched.albums.map((album) => album.title),
        ...matched.artists.map((artist) => artist.name),
      ]);
      const actions = rankByFuzzy({
        query,
        onlyContiguous,
        items: actionItems,
        texts: (item) => [item.label],
      });
      const routes = rankByFuzzy({
        query,
        onlyContiguous,
        items: destinations,
        texts: (destination) => [destination.item.label, ...destination.keywords],
      }).map((destination) => destination.item);
      const tracks: ReadonlyArray<PaletteTrackItem> = matched.tracks.map((track) => ({
        kind: "track",
        id: track.id,
        label: track.title,
        icon: trackIcon,
        hint: track.artists.map((artist) => artist.name).join(" · "),
        track,
      }));
      const albums: ReadonlyArray<PaletteRouteItem> = matched.albums.map((album) => ({
        kind: "route",
        id: `album-${album.id}`,
        label: album.title,
        icon: albumIcon,
        hint:
          album.year === null
            ? t("palette.hint.album")
            : `${t("palette.hint.album")} · ${album.year}`,
        target: { kind: "album", albumId: album.id },
      }));
      const artists: ReadonlyArray<PaletteRouteItem> = matched.artists.map((artist) => ({
        kind: "route",
        id: `artist-${artist.id}`,
        label: artist.name,
        icon: artistIcon,
        hint: t("palette.hint.artist"),
        target: { kind: "artist", artistId: artist.id },
      }));

      const built: Array<PaletteSection> = [
        { id: "actions", title: t("palette.section.actions"), items: actions },
        { id: "goTo", title: t("palette.section.goTo"), items: routes },
        { id: "tracks", title: t("palette.section.tracks"), items: tracks },
        { id: "albums", title: t("palette.section.albums"), items: albums },
        { id: "artists", title: t("palette.section.artists"), items: artists },
      ];
      return built.filter((section) => section.items.length > 0);
    });

    const flatRows = computed(() => sections().flatMap((section) => section.items));

    const pickRow = (index: number) => {
      const row = flatRows()[index];
      if (row === undefined) return;
      state.send.Close();
      switch (row.kind) {
        case "track":
          playQueue({ tracks: [row.track], start: 0 });
          break;
        case "action":
          if (row.actionKind === "player") {
            switch (row.playerAction) {
              case "togglePlay":
                togglePlay();
                break;
              case "next":
                next();
                break;
              case "shuffle":
                toggleShuffle();
                break;
            }
          } else {
            navigateTarget(row.target);
          }
          break;
        case "route":
          navigateTarget(row.target);
          break;
      }
    };

    let inputEl: HTMLInputElement | undefined;
    watch(() => {
      if (state.value().open && inputEl !== undefined) {
        inputEl.focus();
      }
    });

    const doc = globalThis.document;
    if (doc !== undefined) {
      let awaitingGoAt: number | null = null;

      const onKeyDown = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.isComposing) return;
        if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
          event.preventDefault();
          awaitingGoAt = null;
          state.send.Toggle();
          return;
        }
        if (state.value().open) {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (event.key === "Escape") {
            event.preventDefault();
            state.send.Close();
            return;
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const lastIndex = Math.max(0, flatRows().length - 1);
            const delta = event.key === "ArrowDown" ? 1 : -1;
            const nextIndex = Math.max(0, Math.min(lastIndex, state.value().selected + delta));
            state.send.SetSelected({ index: nextIndex });
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            pickRow(state.value().selected);
          }
          return;
        }
        if (event.repeat || hasOpenDialog() || isEditableTarget(event.target)) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;

        const now = Date.now();
        if (awaitingGoAt !== null && now - awaitingGoAt <= 700) {
          awaitingGoAt = null;
          const targetRoute = goRouteForKey(event.key.toLowerCase());
          if (targetRoute !== undefined) {
            event.preventDefault();
            void run(router.navigate(targetRoute));
            return;
          }
        } else {
          awaitingGoAt = null;
        }

        if (event.key.toLowerCase() === "g") {
          awaitingGoAt = now;
          return;
        }

        if (event.key === "/") {
          if (router.location().pathname === "/library") return;
          event.preventDefault();
          void run(
            router.navigate(libraryRoute).pipe(Effect.tap(() => Effect.sync(focusLibraryInput))),
          );
        }
      };

      doc.addEventListener("keydown", onKeyDown);
      onCleanup(() => {
        doc.removeEventListener("keydown", onKeyDown);
      });
    }

    return h.div(
      { class: "palette-root" },
      Show({
        when: () => state.value().open,
        children: () =>
          h.div(
            { class: "portal-dialog" },
            h.div({
              class: `palette-backdrop ${styles.backdrop}`,
              onClick: () => state.send.Close(),
            }),
            h.div(
              { class: `palette-viewport ${styles.viewport}`, role: "presentation" },
              h.div(
                {
                  class: `palette ${styles.palette}`,
                  role: "region",
                  "aria-label": t("palette.label"),
                },
                h.input({
                  class: styles.input,
                  "aria-label": t("nav.search"),
                  placeholder: t("palette.placeholder"),
                  value: () => state.value().query,
                  ref: (el) => {
                    inputEl = el;
                    el.focus();
                  },
                  onInput: (event) => {
                    state.send.SetQuery({ query: event.currentTarget.value });
                  },
                }),
                h.div({ class: `palette-list ${styles.list}` }, () => {
                  const currentSections = sections();
                  const query = state.value().query.trim();
                  if (currentSections.length === 0 && query.length > 0) {
                    return h.p(
                      { class: `palette-empty ${styles.empty}` },
                      t("palette.empty", { query }),
                    );
                  }
                  let cursor = 0;
                  return currentSections.map((section) =>
                    h.div(
                      { class: `palette-group ${styles.group}` },
                      h.div({ class: `palette-group-label ${styles.groupLabel}` }, section.title),
                      ...section.items.map((row) => {
                        const index = cursor;
                        cursor += 1;
                        return h.button(
                          {
                            type: "button",
                            class: [
                              `palette-row ${styles.row}`,
                              () => index === state.value().selected && "selected",
                            ],
                            "data-selected": () =>
                              index === state.value().selected ? "true" : undefined,
                            onPointerEnter: () => state.send.SetSelected({ index }),
                            onClick: () => pickRow(index),
                          },
                          h.span({ class: styles.rowIcon }, SvgIcon(row.icon)),
                          h.span(
                            { class: `palette-label ${styles.rowLabel}` },
                            ...highlightLabel(row.label, query),
                          ),
                          h.span({ class: `mono muted ${styles.hint}` }, () =>
                            rowHint(row, shortcuts()),
                          ),
                        );
                      }),
                    ),
                  );
                }),
              ),
            ),
          ),
      }),
    );
  }),
);
