import { Command, Component, Query, Router, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";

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

const artistHref = (artistId: string): string => `/artists/${artistId}`;

const decodeArtists = (items: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Schema.Array(ArtistSchema))(items);

export class ListArtists extends Query.Service<ListArtists>()("catalogue/ListArtists", {
  args: { limit: Schema.Number, sort: Schema.String },
  success: Schema.Struct({ items: Schema.Array(ArtistSchema) }),
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ limit, sort }) =>
    Effect.promise(() => api.library.artists({ limit, sort })).pipe(
      Effect.flatMap((page) => decodeArtists(page.items)),
      Effect.map((items) => ({ items })),
      Effect.orDie,
    ),
  );
}

export const ArtistsPageMessage = UiSchema.TaggedEnum({
  LoadedArtists: {},
  PressedNext: {},
  PressedPrevious: {},
  PressedOpenSelected: {},
});

export const ArtistsPageModel = Schema.Struct({
  selected: Schema.Number,
  failed: Schema.Boolean,
  message: Schema.String,
});

const artistsOf = (
  result: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<Artist> }, never>,
) => (AsyncResult.isSuccess(result) ? result.value.items : []);

const ArtistsPageNoDeps = Html.component({
  name: "ArtistsPage",
  restore: false,
  model: ArtistsPageModel,
  message: ArtistsPageMessage,
  queries: {
    artists: { query: ListArtists, args: () => ({ limit: 200, sort: "name" }) },
  },
}).make({
  init: () => ({ selected: -1, failed: false, message: "" }),
  update: {
    LoadedArtists: ($) =>
      AsyncResult.isFailure($.queries.artists)
        ? $.evolve({ failed: true, message: "Connecte-toi pour voir les artistes." })
        : $.evolve({ failed: false, message: "" }),
    PressedNext: ($) =>
      $.evolve({
        selected: Math.min(
          Math.max(0, artistsOf($.queries.artists).length - 1),
          $.model.selected + 1,
        ),
      }),
    PressedPrevious: ($) => $.evolve({ selected: Math.max(0, $.model.selected - 1) }),
    PressedOpenSelected: ($) => {
      const artist = artistsOf($.queries.artists)[$.model.selected];
      if (artist === undefined) return $.model;
      return $.run(
        Router.push(AppRoute, AppRoute.Artist({ params: { artistId: artist.id } })).pipe(
          Command.asNoop,
        ),
      );
    },
  },
  subscriptions: () => [
    Subscription.make("artists", Stream.make(ArtistsPageMessage.LoadedArtists())),
    HtmlSubscription.onDocument(
      "keydown",
      ({ key, editable, alt, ctrl, meta, repeat }) => {
        if (editable || alt || ctrl || meta || repeat) return undefined;
        if (key === "j" || key === "ArrowDown") return ArtistsPageMessage.PressedNext();
        if (key === "k" || key === "ArrowUp") return ArtistsPageMessage.PressedPrevious();
        if (key === "Enter") return ArtistsPageMessage.PressedOpenSelected();
        return undefined;
      },
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const artists = artistsOf(h.queries.artists);
    return h.section(
      h.h1("Artistes"),
      h.p.class("sub").children("Compteurs calculés côté serveur, pas des estimations locales."),
      model.message.length > 0 && h.p.class("muted").children(model.message),
      h.div.class("grid").children(
        artists.map((artist, position) =>
          h.a
            .attr("href", artistHref(artist.id))
            .class("card", position === model.selected && "selected")
            .children(
              h.div
                .class("cover", "placeholder")
                .attr("aria-hidden", "true")
                .children(artist.name.slice(0, 1)),
              h.span.class("card-title").children(artist.name),
              h.small(`${artist.albumCount} albums · ${artist.trackCount} pistes`),
            ),
        ),
      ),
      artists.length === 0 &&
        model.message.length === 0 &&
        h.p.class("muted").children("Aucun artiste."),
    );
  },
});

export const ArtistsPage = ArtistsPageNoDeps.pipe(Component.provide(ListArtists.layer));
