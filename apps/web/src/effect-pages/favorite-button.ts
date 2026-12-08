import { Component, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";

const t = createTranslator("fr");
export const FavoriteKey = { userId: Schema.String, trackId: Schema.String };
export const FavoriteChange = { ...FavoriteKey, favorite: Schema.Boolean };
const decodeFavorite = Schema.decodeUnknownEffect(Schema.Boolean);

export class TrackFavorite extends Query.Service<TrackFavorite>()("player/TrackFavorite", {
  args: FavoriteKey,
  success: Schema.Boolean,
  error: ApiFailure,
  staleTime: "5 minutes",
}) {
  static readonly layer = this.toLayer((key) =>
    fetchFailure(() => api.library.track(key.trackId)).pipe(
      Effect.flatMap((track) => decodeFavorite(track.favorite)),
      Effect.catchTag("SchemaError", (error) =>
        Effect.fail(new ApiFailure({ code: "invalid_response", detail: error.message, status: 0 })),
      ),
    ),
  );
}

const FavoriteButtonMessage = UiSchema.TaggedEnum({
  ClickedFavorite: {},
});

const FavoriteButtonEvents = UiSchema.TaggedEnum({ Toggled: FavoriteChange });

export const FavoriteButton = Html.component({
  name: "FavoriteButton",
  props: Schema.Struct({
    ...FavoriteKey,
    saving: Schema.Boolean,
    optimistic: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({}),
  message: FavoriteButtonMessage,
  events: FavoriteButtonEvents,
  restore: false,
  queries: {
    favorite: {
      query: TrackFavorite,
      args: ({ props: { userId, trackId } }) => ({ userId, trackId }),
    },
  },
})
  .make({
    init: () => ({}),
    update: {
      ClickedFavorite: ($) => {
        const result = $.queries.favorite;
        if (!AsyncResult.isSuccess(result) || result.waiting || $.props.saving) return $.model;
        const { userId, trackId } = $.props;
        return $.emit(FavoriteButtonEvents.Toggled({ userId, trackId, favorite: !result.value }));
      },
    },
    view: (h) => {
      const result = h.queries.favorite;
      const loaded = AsyncResult.isSuccess(result) ? result.value : undefined;
      const pressed = h.props.optimistic ?? loaded;
      const busy = result.waiting || h.props.saving;
      const disabled = loaded === undefined || busy;
      const unavailable = result._tag === "Failure" ? t("player.favoriteUnavailable") : undefined;
      const label = t("player.favorite");
      return h.button
        .attr("type", "button")
        .class("player-btn", pressed === true && "active")
        .attr("aria-label", label)
        .attr("aria-pressed", pressed === undefined ? undefined : pressed ? "true" : "false")
        .attr("aria-busy", busy ? "true" : undefined)
        .attr("aria-disabled", disabled ? "true" : undefined)
        .attr("aria-description", unavailable)
        .attr("title", unavailable ?? label)
        .on("click", () => (disabled ? undefined : FavoriteButtonMessage.ClickedFavorite()))
        .children(
          h.svg
            .class("icon")
            .attrs({
              "aria-hidden": "true",
              viewBox: "0 0 24 24",
              fill: pressed === true ? "currentColor" : "none",
              stroke: "currentColor",
              "stroke-width": "2",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
            })
            .children(
              h.path.attr(
                "d",
                "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 1 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8Z",
              ),
            ),
        );
    },
  })
  .pipe(Component.provide(TrackFavorite.layer));
