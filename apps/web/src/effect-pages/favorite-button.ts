import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { Query } from "sigil/query";
import type { Accessor } from "sigil/signal";
import { api } from "../lib/client.ts";
import { buttonStyles } from "./player-controls.ts";
import { ApiFailure, fetchFailure, sonarKeys } from "./queries.ts";
import { t } from "../lib/locale.ts";

const decodeFavorite = Schema.decodeUnknownEffect(Schema.Boolean);

export const TrackFavoriteQuery = Query.make({
  name: "player/TrackFavorite",
  arg: Schema.Struct({ userId: Schema.String, trackId: Schema.String }),
  lookup: (key) =>
    fetchFailure(() => api.library.track(key.trackId)).pipe(
      Effect.flatMap((track) => decodeFavorite(track.favorite)),
      Effect.catchTag("SchemaError", (error) =>
        Effect.fail(new ApiFailure({ code: "invalid_response", detail: error.message, status: 0 })),
      ),
    ),
  keys: () => [sonarKeys("library")],
  staleTime: 300_000,
});

const HEART_PATH =
  "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 1 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8Z";

export const FavoriteButton = (props: {
  readonly favorite: Accessor<boolean>;
  readonly saving: Accessor<boolean>;
  readonly onToggle: (favorite: boolean) => void;
}) =>
  h.button(
    {
      type: "button",
      class: [`player-btn ${buttonStyles.base}`, () => props.favorite() && "active"],
      "aria-label": t("player.favorite"),
      "aria-pressed": () => (props.favorite() ? "true" : "false"),
      "aria-busy": () => (props.saving() ? "true" : undefined),
      "aria-disabled": () => (props.saving() ? "true" : undefined),
      title: t("player.favorite"),
      disabled: props.saving,
      onClick: () => props.onToggle(!props.favorite()),
    },
    h.el(
      "svg",
      {
        class: "icon",
        "aria-hidden": "true",
        viewBox: "0 0 24 24",
        fill: () => (props.favorite() ? "currentColor" : "none"),
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      },
      h.el("path", { d: HEART_PATH }),
    ),
  );
