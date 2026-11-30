import { Command, Component, Mount, Query, Router, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Dialog } from "@effect/ui-kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";

const t = createTranslator("fr");
const SequenceWindow = "700 millis";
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

const destinations = [
  { key: "l", route: () => AppRoute.Library(), label: () => t("nav.library") },
  { key: "a", route: () => AppRoute.Albums(), label: () => t("nav.albums") },
  { key: "r", route: () => AppRoute.Artists(), label: () => t("nav.artists") },
  { key: "t", route: () => AppRoute.Tags(), label: () => t("nav.tags") },
  { key: "p", route: () => AppRoute.Playlists(), label: () => t("nav.playlists") },
  { key: "d", route: () => AppRoute.Discover(), label: () => t("nav.discover") },
  { key: "q", route: () => AppRoute.Query(), label: () => t("nav.query") },
  { key: "f", route: () => AppRoute.Queue(), label: () => t("nav.queue") },
  { key: "o", route: () => AppRoute.Offline(), label: () => t("nav.offline") },
  { key: "s", route: () => AppRoute.Settings(), label: () => t("nav.settings") },
] as const;

const destinationOf = (key: string) => destinations.find((destination) => destination.key === key);

const Message = UiSchema.TaggedEnum({
  PressedPaletteToggle: {},
  PressedEscape: {},
  PressedSequenceStart: {},
  PressedSequenceStep: { key: Schema.String, armed: Schema.Boolean },
  RequestedOpenPalette: { triggerId: Schema.NullOr(Schema.String) },
  RequestedClosePalette: { reason: Schema.NullOr(Schema.String) },
  SettledPalette: {},
  MovedSelection: { delta: Schema.Number },
  UpdatedQuery: { query: Schema.String },
  HoveredRow: { index: Schema.Number },
  PickedRow: { index: Schema.Number },
  PickedRoute: { route: AppRoute },
});

const closed = () => ({ open: false, query: "", selected: 0, pendingPrefix: false });
const FocusPalette = Mount.make("FocusPalette", {}, (input: HTMLInputElement) =>
  Effect.sync(() => input.focus()).pipe(Effect.as(Component.noop)),
);
const PlayTrack = Command.make("PlayPaletteTrack", { args: { track: Track } }, ({ track }) =>
  Effect.sync(() => playQueue([track], 0)).pipe(Effect.as(Component.noop)),
);
const EndSequenceWindow = Command.make("EndSequenceWindow", {}, () =>
  Effect.sleep(SequenceWindow).pipe(
    Effect.as(Message.SettledPalette()),
    Effect.ensuring(Effect.void),
  ),
);

const rowsOf = (
  query: string,
  result: AsyncResult.AsyncResult<typeof SearchResults.Type, ApiFailure>,
) => {
  const matched = AsyncResult.isSuccess(result) ? result.value : noResults;
  const needle = query.trim().toLowerCase();
  return [
    ...destinations
      .filter((destination) => destination.label().toLowerCase().includes(needle))
      .map((destination) => ({
        kind: "route" as const,
        id: destination.key,
        label: destination.label(),
        hint: `g ${destination.key}`,
        route: destination.route(),
      })),
    ...matched.tracks.map((track) => ({
      kind: "track" as const,
      id: track.id,
      label: track.title,
      hint: track.artists.map((artist) => artist.name).join(" · "),
      track,
    })),
    ...matched.albums.map((album) => ({
      kind: "route" as const,
      id: album.id,
      label: album.title,
      hint: `album · ${album.year ?? ""}`,
      route: AppRoute.Album({ params: { albumId: album.id } }),
    })),
    ...matched.artists.map((artist) => ({
      kind: "route" as const,
      id: artist.id,
      label: artist.name,
      hint: "artiste",
      route: AppRoute.Artist({ params: { artistId: artist.id } }),
    })),
  ];
};

const routeCommand = (route: typeof AppRoute.Type) =>
  Router.push(AppRoute, route).pipe(Command.asNoop);

const isGoKey = (key: {
  key: string;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}) => key.key.toLowerCase() === "g" && !key.ctrl && !key.meta && !key.alt;

const isPlainKey = (key: { ctrl: boolean; meta: boolean; alt: boolean }) =>
  !key.ctrl && !key.meta && !key.alt;

export const CommandPalette = Html.component({
  name: "CommandPalette",
  model: Schema.Struct({
    open: Schema.Boolean,
    query: Schema.String,
    selected: Schema.Number,
    pendingPrefix: Schema.Boolean,
  }),
  message: Message,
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
    init: closed,
    update: {
      PressedPaletteToggle: ($) => $.evolve($.model.open ? closed() : { open: true }),
      PressedEscape: ($) => ($.model.open ? $.evolve(closed()) : $.model),
      PressedSequenceStart: ($) =>
        $.evolve({ pendingPrefix: true }).run(EndSequenceWindow.make({})),
      PressedSequenceStep: ($, { key, armed }) => {
        const destination = armed ? destinationOf(key) : undefined;
        return destination === undefined
          ? $.evolve({ pendingPrefix: false })
          : $.evolve(closed()).run(routeCommand(destination.route()));
      },
      RequestedOpenPalette: ($) => $.evolve({ open: true }),
      RequestedClosePalette: () => closed(),
      SettledPalette: ($) => $.evolve({ pendingPrefix: false }),
      MovedSelection: ($, { delta }) => {
        const lastIndex = Math.max(0, rowsOf($.model.query, $.queries.results).length - 1);
        return $.evolve({ selected: Math.max(0, Math.min(lastIndex, $.model.selected + delta)) });
      },
      UpdatedQuery: ($, { query }) => $.evolve({ query, selected: 0 }),
      HoveredRow: ($, { index }) => $.evolve({ selected: index }),
      PickedRow: ($, { index }) => {
        const row = rowsOf($.model.query, $.queries.results)[index];
        if (!row) return $.model;
        const finish = $.evolve(closed());
        return row.kind === "track"
          ? finish.run(PlayTrack.make({ track: row.track }))
          : finish.run(routeCommand(row.route));
      },
      PickedRoute: ($, { route }) => $.evolve(closed()).run(routeCommand(route)),
    },
    subscriptions: ({ model }) => [
      HtmlSubscription.onDocument(
        "keydown",
        (key) => {
          if (key.defaultPrevented || key.composing) return undefined;
          if ((key.ctrl || key.meta) && !key.alt && key.key.toLowerCase() === "k") {
            return Message.PressedPaletteToggle();
          }
          if (model.open) {
            if (key.ctrl || key.meta || key.alt) return undefined;
            if (key.key === "Escape") return Message.PressedEscape();
            if (key.key === "ArrowDown") return Message.MovedSelection({ delta: 1 });
            if (key.key === "ArrowUp") return Message.MovedSelection({ delta: -1 });
            if (key.key === "Enter") return Message.PickedRow({ index: model.selected });
            return undefined;
          }
          if (key.editable || key.repeat) return undefined;
          if (!isPlainKey(key)) return undefined;
          if (model.pendingPrefix) {
            return isGoKey(key)
              ? Message.PressedSequenceStep({ key: "g", armed: false })
              : Message.PressedSequenceStep({ key: key.key.toLowerCase(), armed: true });
          }
          return isGoKey(key) ? Message.PressedSequenceStart() : undefined;
        },
        { preventDefault: true },
      ),
    ],
    view: (h, model) => {
      const dialog = Dialog(h, {
        props: { open: model.open },
        onEmit: {
          RequestedOpen: ({ triggerId }) => Message.RequestedOpenPalette({ triggerId }),
          RequestedClose: ({ reason }) => Message.RequestedClosePalette({ reason }),
          Settled: () => Message.SettledPalette(),
        },
        view: (paletteDialog) => {
          const portal = paletteDialog.portal(h.dialog);
          if (portal === undefined) return h.span.attr("hidden", "");
          const backdrop = paletteDialog.backdrop(h.div.class("palette-backdrop"));
          return portal.children(
            backdrop?.on("click", Message.PressedEscape()),
            paletteDialog
              .viewport(h.div.class("palette-viewport").attr("role", "presentation"))
              .children(
                paletteDialog
                  .popup(h.div.class("palette"))
                  .attr("role", "region")
                  .attr("aria-label", "Palette de commandes")
                  .children(
                    h.input
                      .attr("aria-label", t("nav.search"))
                      .onMount(FocusPalette())
                      .attr("placeholder", "Aller à… ou chercher un titre, un album, un artiste")
                      .value(model.query)
                      .on("input", ({ value }) => Message.UpdatedQuery({ query: value })),
                    h.div.class("palette-list").children(
                      rowsOf(model.query, h.queries.results).map((row, index) =>
                        h.button
                          .key(`${row.kind}:${row.id}`)
                          .attr("type", "button")
                          .class("palette-row", index === model.selected && "selected")
                          .on("mouseenter", Message.HoveredRow({ index }))
                          .on("click", Message.PickedRow({ index }))
                          .children(
                            h.span(row.label),
                            h.span.class("mono muted").children(row.hint),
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
