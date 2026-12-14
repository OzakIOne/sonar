import { Command, Component, Mount, Query, Router, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlKeyboard, HtmlSubscription } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Predicate, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { next, player, playQueue, togglePlay, toggleShuffle } from "../lib/player.ts";
import {
  StoredPlayerShortcuts,
  playerChord,
  playerShortcutPreferences,
  shortcutCaps,
  type ShortcutOverrides,
} from "../lib/player-shortcuts.ts";
import { goShortcuts, hasOpenDialog, isApple } from "../lib/shortcuts.ts";
import { makeState } from "../lib/state.ts";
import { confirmNavigation } from "./navigation-guard.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";

const t = createTranslator("fr");

const paletteOpenRequests = makeState(0);

export const requestOpenCommandPalette = (): void => {
  paletteOpenRequests.update((count) => count + 1);
};

const SearchResults = Schema.Struct({
  tracks: Schema.Array(Track),
  albums: Schema.Array(
    Schema.Struct({ id: Schema.String, title: Schema.String, year: Schema.NullOr(Schema.Number) }),
  ),
  artists: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

const noResults = { tracks: [], albums: [], artists: [] };

class SearchLibrary extends Query.Service<SearchLibrary>()("commandPalette/SearchLibrary", {
  args: { q: Schema.String },
  success: SearchResults,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ q }) =>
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
  );
}

type PlayerActionId = "togglePlay" | "next" | "shuffle";

type PaletteActionItem =
  | {
      readonly kind: "action";
      readonly actionKind: "player";
      readonly id: string;
      readonly label: string;
      readonly playerAction: PlayerActionId;
    }
  | {
      readonly kind: "action";
      readonly actionKind: "route";
      readonly id: string;
      readonly label: string;
      readonly hint: string;
      readonly route: typeof AppRoute.Type;
    };

interface PaletteRouteItem {
  readonly kind: "route";
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly route: typeof AppRoute.Type;
}

interface PaletteTrackItem {
  readonly kind: "track";
  readonly id: string;
  readonly label: string;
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
      label: t("palette.action.togglePlay"),
      playerAction: "togglePlay",
    },
    {
      kind: "action",
      actionKind: "player",
      id: "next-track",
      label: t("palette.action.next"),
      playerAction: "next",
    },
    {
      kind: "action",
      actionKind: "player",
      id: "toggle-shuffle",
      label: t("palette.action.shuffle"),
      playerAction: "shuffle",
    },
  ];
  if (playingAlbumId !== null) {
    items.push({
      kind: "action",
      actionKind: "route",
      id: "open-playing-album",
      label: t("palette.action.openPlayingAlbum"),
      hint: "",
      route: AppRoute.Album({ params: { albumId: playingAlbumId } }),
    });
  }
  items.push(
    {
      kind: "action",
      actionKind: "route",
      id: "new-playlist",
      label: t("palette.action.newPlaylist"),
      hint: "g p",
      route: AppRoute.Playlists(),
    },
    {
      kind: "action",
      actionKind: "route",
      id: "go-queue",
      label: t("palette.action.queue"),
      hint: "g f",
      route: AppRoute.Queue(),
    },
    {
      kind: "action",
      actionKind: "route",
      id: "go-imports",
      label: t("palette.action.imports"),
      hint: "g i",
      route: AppRoute.Imports(),
    },
    {
      kind: "action",
      actionKind: "route",
      id: "go-plugins",
      label: t("palette.action.plugins"),
      hint: "g x",
      route: AppRoute.Plugins(),
    },
    {
      kind: "action",
      actionKind: "route",
      id: "go-settings",
      label: t("palette.action.settings"),
      hint: "g s",
      route: AppRoute.Settings(),
    },
  );
  return items;
};

const goToDestinations = goShortcuts.filter((shortcut) => shortcut.paletteGoTo);

export const CommandPaletteMessage = UiSchema.TaggedEnum({
  PressedPaletteToggle: {},
  PressedEscape: {},
  PressedNavigationShortcut: { route: AppRoute },
  PressedGlobalSearch: {},
  NavigatedLibrarySearch: {},
  ChangedPlayingAlbum: { albumId: Schema.NullOr(Schema.String) },
  ChangedShortcuts: { shortcuts: Schema.toType(StoredPlayerShortcuts) },
  RequestedOpenPalette: { triggerId: Schema.NullOr(Schema.String) },
  RequestedClosePalette: { reason: Schema.NullOr(Schema.String) },
  MovedSelection: { delta: Schema.Number },
  UpdatedQuery: { query: Schema.String },
  HoveredRow: { index: Schema.Number },
  PickedRow: { index: Schema.Number },
  BlockedNavigation: { href: Schema.String },
});

const closed = () => ({ open: false, query: "", selected: 0 });
const opened = () => ({ open: true, query: "", selected: 0 });

const navigationSequences = goShortcuts.flatMap((shortcut) => {
  const message = CommandPaletteMessage.PressedNavigationShortcut({ route: shortcut.route() });
  return ["g", "G"].flatMap((prefix) =>
    [shortcut.key, shortcut.key.toUpperCase()].map<
      HtmlKeyboard.Sequence<typeof CommandPaletteMessage.Type>
    >((key) => ({ keys: [prefix, key], message })),
  );
});

const currentPlayingAlbumId = (): string | null => {
  const track = player.current();
  return track !== null && track.albumId.length > 0 ? track.albumId : null;
};

const playingAlbumFeed = (): Stream.Stream<typeof CommandPaletteMessage.Type> =>
  player.changes().pipe(
    Stream.map((state) => {
      const track = state.queue[state.order[state.cursor] ?? -1];
      return track !== undefined && track.albumId.length > 0 ? track.albumId : null;
    }),
    Stream.changes,
    Stream.map((albumId) => CommandPaletteMessage.ChangedPlayingAlbum({ albumId })),
  );

export const FocusPalette = Mount.make("FocusPalette", {}, (input: HTMLInputElement) =>
  Effect.sync(() => input.focus()).pipe(Effect.as(Component.noop)),
);

export const FocusLibraryInput = Command.make("FocusLibraryInput", {}, () =>
  Effect.sync(() => {
    if (typeof document === "undefined") return Component.noop;
    const focus = (): void => {
      const input = document.querySelector(".library-search");
      if (input instanceof HTMLInputElement) input.focus();
    };
    if (Predicate.isFunction(globalThis.requestAnimationFrame)) requestAnimationFrame(focus);
    else focus();
    return Component.noop;
  }),
);

const PlayTrack = Command.make("PlayPaletteTrack", { args: { track: Track } }, ({ track }) =>
  Effect.sync(() => playQueue({ tracks: [track], start: 0 })).pipe(Effect.as(Component.noop)),
);

export const RunPlayerAction = Command.make(
  "RunPalettePlayerAction",
  { args: { action: Schema.Literals(["togglePlay", "next", "shuffle"]) } },
  ({ action }) =>
    Effect.sync(() => {
      switch (action) {
        case "togglePlay":
          togglePlay();
          break;
        case "next":
          next();
          break;
        case "shuffle":
          toggleShuffle();
          break;
        default: {
          const _exhaustive: never = action;
          return _exhaustive;
        }
      }
      return Component.noop;
    }),
);

export const ConfirmBlockedNavigation = Command.make(
  "ConfirmBlockedNavigation",
  { args: { href: Schema.String } },
  ({ href }) => confirmNavigation(href).pipe(Effect.as(Component.noop)),
);

const sectionsOf = ({
  query,
  result,
  playingAlbumId,
}: {
  readonly query: string;
  readonly result: AsyncResult.AsyncResult<typeof SearchResults.Type, ApiFailure>;
  readonly playingAlbumId: string | null;
}): ReadonlyArray<PaletteSection> => {
  const matched = AsyncResult.isSuccess(result) ? result.value : noResults;
  const needle = query.trim().toLowerCase();

  const actions = actionsList(playingAlbumId).filter((item) =>
    item.label.toLowerCase().includes(needle),
  );
  const routes: ReadonlyArray<PaletteRouteItem> = goToDestinations
    .filter(
      (destination) =>
        t(destination.place).toLowerCase().includes(needle) ||
        (destination.keywords ?? []).some((keyword) => t(keyword).toLowerCase().includes(needle)),
    )
    .map((destination) => ({
      kind: "route",
      id: `go-${destination.key}`,
      label: t(destination.place),
      hint: `g ${destination.key}`,
      route: destination.route(),
    }));
  const tracks: ReadonlyArray<PaletteTrackItem> = matched.tracks.map((track) => ({
    kind: "track",
    id: track.id,
    label: track.title,
    hint: track.artists.map((artist) => artist.name).join(" · "),
    track,
  }));
  const albums: ReadonlyArray<PaletteRouteItem> = matched.albums.map((album) => ({
    kind: "route",
    id: `album-${album.id}`,
    label: album.title,
    hint:
      album.year === null ? t("palette.hint.album") : `${t("palette.hint.album")} · ${album.year}`,
    route: AppRoute.Album({ params: { albumId: album.id } }),
  }));
  const artists: ReadonlyArray<PaletteRouteItem> = matched.artists.map((artist) => ({
    kind: "route",
    id: `artist-${artist.id}`,
    label: artist.name,
    hint: t("palette.hint.artist"),
    route: AppRoute.Artist({ params: { artistId: artist.id } }),
  }));

  const sections: Array<PaletteSection> = [
    { id: "actions", title: t("palette.section.actions"), items: actions },
    { id: "goTo", title: t("palette.section.goTo"), items: routes },
    { id: "tracks", title: t("palette.section.tracks"), items: tracks },
    { id: "albums", title: t("palette.section.albums"), items: albums },
    { id: "artists", title: t("palette.section.artists"), items: artists },
  ];

  return sections.filter((section) => section.items.length > 0);
};

const flatRowsOf = (sections: ReadonlyArray<PaletteSection>): ReadonlyArray<PaletteRow> =>
  sections.flatMap((section) => section.items);

const routeCommand = (route: typeof AppRoute.Type) =>
  Router.push(AppRoute, route).pipe(
    Command.map((outcome) =>
      outcome === "blocked"
        ? CommandPaletteMessage.BlockedNavigation({ href: AppRoute.printPath(route) })
        : Component.noop,
    ),
  );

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

const isPlainKey = (key: { ctrl: boolean; meta: boolean; alt: boolean }) =>
  !key.ctrl && !key.meta && !key.alt;

export const CommandPalette = Html.component({
  name: "CommandPalette",
  model: Schema.Struct({
    open: Schema.Boolean,
    query: Schema.String,
    selected: Schema.Number,
    playingAlbumId: Schema.NullOr(Schema.String),
    shortcuts: Schema.toType(StoredPlayerShortcuts),
  }),
  message: CommandPaletteMessage,
  restore: false,
  queries: {
    results: {
      query: SearchLibrary,
      debounce: "180 millis",
      dropPrevious: true,
      args: ({ model }) => ({ q: model.open ? model.query.trim() : "" }),
    },
  },
})
  .make({
    init: () => ({
      ...closed(),
      playingAlbumId: currentPlayingAlbumId(),
      shortcuts: playerShortcutPreferences.get(),
    }),
    update: {
      PressedPaletteToggle: ($) => $.evolve($.model.open ? closed() : opened()),
      PressedEscape: ($) => ($.model.open ? $.evolve(closed()) : $.model),
      PressedNavigationShortcut: ($, { route }) => $.run(routeCommand(route)),
      PressedGlobalSearch: ($) =>
        $.evolve(closed()).run(
          Router.push(AppRoute, AppRoute.Library()).pipe(
            Command.map((outcome) =>
              outcome === "blocked"
                ? CommandPaletteMessage.BlockedNavigation({ href: "/library" })
                : CommandPaletteMessage.NavigatedLibrarySearch(),
            ),
          ),
        ),
      NavigatedLibrarySearch: ($) => $.run(FocusLibraryInput.make()),
      ChangedPlayingAlbum: ($, { albumId }) => $.evolve({ playingAlbumId: albumId }),
      ChangedShortcuts: ($, { shortcuts }) => $.evolve({ shortcuts }),
      RequestedOpenPalette: ($) => $.evolve(opened()),
      RequestedClosePalette: ($) => $.evolve(closed()),
      MovedSelection: ($, { delta }) => {
        const rows = flatRowsOf(
          sectionsOf({
            query: $.model.query,
            result: $.queries.results,
            playingAlbumId: $.model.playingAlbumId,
          }),
        );
        const lastIndex = Math.max(0, rows.length - 1);
        return $.evolve({ selected: Math.max(0, Math.min(lastIndex, $.model.selected + delta)) });
      },
      UpdatedQuery: ($, { query }) => $.evolve({ query, selected: 0 }),
      HoveredRow: ($, { index }) => $.evolve({ selected: index }),
      PickedRow: ($, { index }) => {
        const row = flatRowsOf(
          sectionsOf({
            query: $.model.query,
            result: $.queries.results,
            playingAlbumId: $.model.playingAlbumId,
          }),
        )[index];
        if (row === undefined) return $.model;
        const finish = $.evolve(closed());
        switch (row.kind) {
          case "track":
            return finish.run(PlayTrack.make({ track: row.track }));
          case "action":
            switch (row.actionKind) {
              case "player":
                return finish.run(RunPlayerAction.make({ action: row.playerAction }));
              case "route":
                return finish.run(routeCommand(row.route));
              default: {
                const _exhaustive: never = row;
                return _exhaustive;
              }
            }
          case "route":
            return finish.run(routeCommand(row.route));
          default: {
            const _exhaustive: never = row;
            return _exhaustive;
          }
        }
      },
      BlockedNavigation: ($, { href }) => $.run(ConfirmBlockedNavigation.make({ href })),
    },
    subscriptions: ({ model }) => [
      Subscription.make("palette-player", playingAlbumFeed()),
      Subscription.make(
        "palette-shortcuts",
        playerShortcutPreferences.changes.pipe(
          Stream.map((shortcuts) => CommandPaletteMessage.ChangedShortcuts({ shortcuts })),
        ),
      ),
      Subscription.make(
        "palette-open-request",
        paletteOpenRequests.changes().pipe(
          Stream.drop(1),
          Stream.map(() => CommandPaletteMessage.PressedPaletteToggle()),
        ),
      ),
      !model.open &&
        HtmlSubscription.keySequences(navigationSequences, {
          capture: true,
          timeout: "700 millis",
        }),
      HtmlSubscription.onDocument(
        "keydown",
        (key) => {
          if (key.defaultPrevented || key.composing) return undefined;
          if ((key.ctrl || key.meta) && !key.alt && key.key.toLowerCase() === "k") {
            return CommandPaletteMessage.PressedPaletteToggle();
          }
          if (model.open) {
            if (key.ctrl || key.meta || key.alt) return undefined;
            if (key.key === "Escape") return CommandPaletteMessage.PressedEscape();
            if (key.key === "ArrowDown") return CommandPaletteMessage.MovedSelection({ delta: 1 });
            if (key.key === "ArrowUp") return CommandPaletteMessage.MovedSelection({ delta: -1 });
            if (key.key === "Enter")
              return CommandPaletteMessage.PickedRow({ index: model.selected });
            return undefined;
          }
          if (key.editable || key.repeat || key.modal || hasOpenDialog()) return undefined;
          if (!isPlainKey(key)) return undefined;
          if (key.key === "/") {
            return globalThis.location?.pathname === "/library"
              ? undefined
              : CommandPaletteMessage.PressedGlobalSearch();
          }
          return undefined;
        },
        { preventDefault: true },
      ),
    ],
    view: (h, model) => {
      const sections = sectionsOf({
        query: model.query,
        result: h.queries.results,
        playingAlbumId: model.playingAlbumId,
      });
      let cursor = 0;

      const dialog = Dialog(h, {
        props: { open: model.open },
        onEmit: {
          RequestedOpen: ({ triggerId }) =>
            CommandPaletteMessage.RequestedOpenPalette({ triggerId }),
          RequestedClose: ({ reason }) => CommandPaletteMessage.RequestedClosePalette({ reason }),
          Settled: () => undefined,
        },
        view: (paletteDialog) => {
          const portal = paletteDialog.portal(h.div.class("portal-dialog"));
          if (portal === undefined) return h.span.attr("hidden", "");
          const backdrop = paletteDialog.backdrop(h.div.class("palette-backdrop"));
          return portal.children(
            backdrop?.on("click", CommandPaletteMessage.PressedEscape()),
            paletteDialog
              .viewport(h.div.class("palette-viewport").attr("role", "presentation"))
              .children(
                paletteDialog
                  .popup(h.div.class("palette"))
                  .attr("role", "region")
                  .attr("aria-label", t("palette.label"))
                  .children(
                    h.input
                      .attr("aria-label", t("nav.search"))
                      .onMount(FocusPalette())
                      .attr("placeholder", t("palette.placeholder"))
                      .value(model.query)
                      .on("input", ({ value }) =>
                        CommandPaletteMessage.UpdatedQuery({ query: value }),
                      ),
                    h.div.class("palette-list").children(
                      sections.length === 0 && model.query.trim().length > 0
                        ? h.p
                            .class("palette-empty")
                            .children(t("palette.empty", { query: model.query.trim() }))
                        : sections.map((section) =>
                            h.div
                              .key(section.id)
                              .class("palette-group")
                              .children(
                                h.div.class("palette-group-label").children(section.title),
                                section.items.map((row) => {
                                  const index = cursor;
                                  cursor += 1;
                                  return h.button
                                    .key(`${row.kind}:${row.id}`)
                                    .attr("type", "button")
                                    .class("palette-row", index === model.selected && "selected")
                                    .on("pointerenter", CommandPaletteMessage.HoveredRow({ index }))
                                    .on("click", CommandPaletteMessage.PickedRow({ index }))
                                    .children(
                                      h.span(row.label),
                                      h.span
                                        .class("mono muted")
                                        .children(rowHint(row, model.shortcuts)),
                                    );
                                }),
                              ),
                          ),
                    ),
                  ),
              ),
          );
        },
      });
      return h.div.class("palette-root").children(dialog);
    },
  })
  .pipe(Component.provide(SearchLibrary.layer));
