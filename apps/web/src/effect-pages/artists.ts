import { Command, Component, Query, Router, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { countLabel } from "../lib/format.ts";
import { hasInteractiveFocus, hasOpenDialog } from "../lib/shortcuts.ts";
import { ArtistTile } from "./album-tile.ts";
import { EmptyState, LinkButton, LoadError, PageHead, SkeletonTiles } from "./page-kit.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";

const t = createTranslator("fr");

const ArtistSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  sortName: Schema.String,
  mbid: Schema.NullOr(Schema.String),
  imageId: Schema.NullOr(Schema.String),
  trackCount: Schema.Number,
  albumCount: Schema.Number,
  addedAt: Schema.String,
});

type Artist = typeof ArtistSchema.Type;

const ArtistPage = Schema.Struct({ items: Schema.Array(ArtistSchema) });

const artistsArgs = { limit: 200, sort: "name" };

class ListArtists extends Query.Service<ListArtists>()("catalogue/ListArtists", {
  args: { limit: Schema.Number, sort: Schema.String },
  success: ArtistPage,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ limit, sort }) =>
    fetchFailure(() => api.library.artists({ limit, sort })).pipe(
      Effect.flatMap((page) => Schema.decodeUnknownEffect(ArtistPage)({ items: page.items })),
      Effect.mapError((error) =>
        error instanceof ApiFailure
          ? error
          : new ApiFailure({ code: "invalid_response", detail: error.message, status: 0 }),
      ),
    ),
  );
}

class RetryArtists extends Command.Service<RetryArtists>()("catalogue/RetryArtists", {
  args: {},
  invalidates: () => [ListArtists.entry(artistsArgs)],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const ArtistsPageMessage = UiSchema.TaggedEnum({
  PressedNext: {},
  PressedPrevious: {},
  FocusedTile: { index: Schema.Number },
  CompletedFocusTile: {},
  PressedOpenSelected: {},
  ClickedRetry: {},
});

const ArtistsPageModel = Schema.Struct({
  selected: Schema.Number,
  focusRequested: Schema.Boolean,
});

const artistsOf = (
  result: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<Artist> }, ApiFailure>,
) => (AsyncResult.isSuccess(result) ? result.value.items : []);

const ArtistsPageNoDeps = Html.component({
  name: "ArtistsPage",
  restore: (model) => ({ ...model, focusRequested: false }),
  model: ArtistsPageModel,
  message: ArtistsPageMessage,
  queries: {
    artists: { query: ListArtists, args: () => artistsArgs },
  },
}).make({
  init: () => ({ selected: -1, focusRequested: false }),
  update: {
    PressedNext: ($) => {
      const total = artistsOf($.queries.artists).length;
      if (total === 0) return $.model;
      const selected = $.model.selected < 0 ? 0 : Math.min(total - 1, $.model.selected + 1);
      return $.evolve({ selected, focusRequested: true });
    },
    PressedPrevious: ($) => {
      const total = artistsOf($.queries.artists).length;
      if (total === 0) return $.model;
      const selected = $.model.selected < 0 ? total - 1 : Math.max(0, $.model.selected - 1);
      return $.evolve({ selected, focusRequested: true });
    },
    FocusedTile: ($, { index }) => $.evolve({ selected: index }),
    CompletedFocusTile: ($) => $.evolve({ focusRequested: false }),
    PressedOpenSelected: ($) => {
      const artist = artistsOf($.queries.artists)[$.model.selected];
      if (artist === undefined) return $.model;
      return $.run(
        Router.push(AppRoute, AppRoute.Artist({ params: { artistId: artist.id } })).pipe(
          Command.asNoop,
        ),
      );
    },
    ClickedRetry: ($) => $.run(RetryArtists.make({})),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onDocument(
      "keydown",
      ({ key, defaultPrevented, modal, editable, alt, ctrl, meta, repeat }) => {
        if (defaultPrevented || modal || editable || alt || ctrl || meta || repeat)
          return undefined;
        if (hasOpenDialog()) return undefined;
        if (key === "j" || key === "ArrowDown") return ArtistsPageMessage.PressedNext();
        if (key === "k" || key === "ArrowUp") return ArtistsPageMessage.PressedPrevious();
        if (key === "Enter" && model.selected >= 0 && !hasInteractiveFocus()) {
          return ArtistsPageMessage.PressedOpenSelected();
        }
        return undefined;
      },
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const result = h.queries.artists;
    const artists = artistsOf(result);
    return h.section(
      PageHead(h, {
        title: t("artists.title"),
        meta:
          artists.length > 0 ? countLabel({ count: artists.length, noun: "artists" }) : undefined,
      }),
      AsyncResult.match(result, {
        onInitial: () => SkeletonTiles(h),
        onFailure: () =>
          LoadError(h, {
            message: t("artists.loadFailed"),
            retry: ArtistsPageMessage.ClickedRetry(),
          }),
        onSuccess: () =>
          artists.length === 0
            ? EmptyState(h, {
                title: t("artists.empty.title"),
                text: t("artists.empty.text"),
                action: LinkButton(h, { href: "/discover", label: t("artists.empty.cta") }),
              })
            : h.div.class("grid artist-grid").children(
                artists.map((artist, position) =>
                  ArtistTile(h, {
                    artist,
                    index: position,
                    selected: position === model.selected,
                    focus: model.focusRequested && position === model.selected,
                    onFocus: ArtistsPageMessage.FocusedTile({ index: position }),
                    onFocusDone: ArtistsPageMessage.CompletedFocusTile(),
                  }),
                ),
              ),
      }),
    );
  },
});

export const ArtistsPage = ArtistsPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(ListArtists.layer, RetryArtists.layer)),
);
