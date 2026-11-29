import { Command, Component, Mount, Query, Router, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";
import { Track } from "./schemas.ts";

const t = createTranslator("fr");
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

const entries = [
  { route: AppRoute.Library(), label: t("nav.library"), key: "l" },
  { route: AppRoute.Albums(), label: t("nav.albums"), key: "a" },
  { route: AppRoute.Artists(), label: t("nav.artists"), key: "r" },
  { route: AppRoute.Tags(), label: t("nav.tags"), key: "t" },
  { route: AppRoute.Playlists(), label: t("nav.playlists"), key: "p" },
  { route: AppRoute.Discover(), label: t("nav.discover"), key: "d" },
  { route: AppRoute.Query(), label: t("nav.query"), key: "q" },
  { route: AppRoute.Queue(), label: t("nav.queue"), key: "f" },
  { route: AppRoute.Offline(), label: t("nav.offline"), key: "o" },
  { route: AppRoute.Settings(), label: t("nav.settings"), key: "s" },
];

const Message = UiSchema.TaggedEnum({
  PressedToggle: {},
  PressedEscape: {},
  MovedSelection: { delta: Schema.Number },
  UpdatedQuery: { query: Schema.String },
  HoveredRow: { index: Schema.Number },
  PickedRow: { index: Schema.Number },
  PickedRoute: { route: AppRoute },
});

const closed = () => ({ open: false, query: "", selected: 0 });
const FocusPalette = Mount.make("FocusPalette", {}, (input: HTMLInputElement) =>
  Effect.sync(() => input.focus()).pipe(Effect.as(Component.noop)),
);
const PlayTrack = Command.make("PlayPaletteTrack", { args: { track: Track } }, ({ track }) =>
  Effect.sync(() => playQueue([track], 0)).pipe(Effect.as(Component.noop)),
);

const rowsOf = (
  query: string,
  result: AsyncResult.AsyncResult<typeof SearchResults.Type, ApiFailure>,
) => {
  const matched = AsyncResult.isSuccess(result) ? result.value : noResults;
  const needle = query.trim().toLowerCase();
  return [
    ...entries
      .filter((row) => row.label.toLowerCase().includes(needle))
      .map((row) => ({
        kind: "route" as const,
        id: row.key,
        label: row.label,
        hint: `g ${row.key}`,
        route: row.route,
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

export const CommandPalette = Html.component({
  name: "CommandPalette",
  model: Schema.Struct({ open: Schema.Boolean, query: Schema.String, selected: Schema.Number }),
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
      PressedToggle: ($) => ($.model.open ? closed() : $.evolve({ open: true })),
      PressedEscape: closed,
      UpdatedQuery: ($, { query }) => $.evolve({ query, selected: 0 }),
      HoveredRow: ($, { index }) => $.evolve({ selected: index }),
      MovedSelection: ($, { delta }) => {
        const lastIndex = Math.max(0, rowsOf($.model.query, $.queries.results).length - 1);
        return $.evolve({ selected: Math.max(0, Math.min(lastIndex, $.model.selected + delta)) });
      },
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
          if ((key.ctrl || key.meta) && key.key.toLowerCase() === "k")
            return Message.PressedToggle();
          if (!model.open || key.defaultPrevented) return undefined;
          if (key.key === "Escape") return Message.PressedEscape();
          if (key.key === "ArrowDown") return Message.MovedSelection({ delta: 1 });
          if (key.key === "ArrowUp") return Message.MovedSelection({ delta: -1 });
          if (key.key === "Enter") return Message.PickedRow({ index: model.selected });
          return undefined;
        },
        { preventDefault: true },
      ),
    ],
    view: (h, model) =>
      !model.open
        ? h.span.attr("hidden", "")
        : h.div.class("palette-backdrop").children(
            h.button
              .class("palette-dismiss")
              .attr("type", "button")
              .attr("aria-label", "Fermer la palette")
              .on("click", Message.PressedEscape()),
            h.section
              .class("palette")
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
                      .children(h.span(row.label), h.span.class("mono muted").children(row.hint)),
                  ),
                ),
              ),
          ),
  })
  .pipe(Component.provide(SearchLibrary.layer));
