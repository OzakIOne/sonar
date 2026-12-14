import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component } from "sigil/render";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { ApiFailure, fetchFailure, sonarKeys } from "./queries.ts";

const t = createTranslator("fr");

export const FavoriteKey = { userId: Schema.String, trackId: Schema.String };
export const FavoriteChange = { ...FavoriteKey, favorite: Schema.Boolean };

const decodeFavorite = Schema.decodeUnknownEffect(Schema.Boolean);

export const TrackFavoriteQuery = Query.make({
  name: "player/TrackFavorite",
  arg: Schema.Struct(FavoriteKey),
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

export const TrackFavorite = TrackFavoriteQuery;

export interface FavoriteButtonProps {
  readonly trackId: string;
  readonly favorited: boolean;
  readonly saving?: boolean | undefined;
  readonly optimistic?: boolean | undefined;
  readonly onToggled?: ((favorited: boolean) => void) | undefined;
  readonly onFailed?: (() => void) | undefined;
  readonly onToggle?: ((favorited: boolean) => void) | undefined;
}

const FavState = State({
  Idle: { favorited: Schema.Boolean, failed: Schema.Boolean },
  Saving: { favorited: Schema.Boolean, previous: Schema.Boolean },
});

const FavEvent = Event({
  Toggle: {},
  $Saved: { favorited: Schema.Boolean },
  $Failed: {},
});

const styles = {
  btn: css.class({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "controlSm",
    height: "controlSm",
    padding: "0",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fgMuted",
    cursor: "pointer",
    _hover: { color: "fg", backgroundColor: "surface2" },
    _disabled: { opacity: 0.5, cursor: "not-allowed" },
  }),
  active: css.class({
    color: "accent",
    _hover: { color: "accentHover" },
  }),
  icon: css.class({
    width: "iconMd",
    height: "iconMd",
    flexShrink: 0,
  }),
};

const HEART_PATH =
  "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 1 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8Z";

export const FavoriteButton = component((props: FavoriteButtonProps) =>
  Effect.gen(function* () {
    const machine = Machine.make({
      name: "favorite-button",
      state: FavState,
      event: FavEvent,
      initial: () => FavState.Idle({ favorited: props.favorited, failed: false }),
    })
      .on(FavState.Idle, FavEvent.Toggle, ({ state }) =>
        props.saving === true
          ? state
          : FavState.Saving({ favorited: !state.favorited, previous: state.favorited }),
      )
      .task(FavState.Saving, ({ state }) =>
        fetchFailure(() =>
          api.library.setFavorite({ trackId: props.trackId, favorite: state.favorited }),
        ).pipe(
          Effect.match({
            onSuccess: () => {
              props.onToggled?.(state.favorited);
              return FavEvent.$Saved({ favorited: state.favorited });
            },
            onFailure: () => {
              props.onFailed?.();
              return FavEvent.$Failed;
            },
          }),
        ),
      )
      .on(FavState.Saving, FavEvent.$Saved, ({ event }) =>
        FavState.Idle({ favorited: event.favorited, failed: false }),
      )
      .on(FavState.Saving, FavEvent.$Failed, ({ state }) =>
        FavState.Idle({ favorited: state.previous, failed: true }),
      );

    const handle = yield* useMachine(machine);
    const pressed = handle.select((state) => state.favorited);
    const shown = () => props.optimistic ?? pressed();
    const busy = () => handle.matches("Saving") || props.saving === true;
    const failed = handle.select((state) => state._tag === "Idle" && state.failed);
    const label = t("player.favorite");

    return h.button(
      {
        type: "button",
        class: ["player-btn", styles.btn, () => shown() && `active ${styles.active}`],
        "aria-label": label,
        "aria-pressed": () => (shown() ? "true" : "false"),
        "aria-busy": () => (busy() ? "true" : undefined),
        "aria-disabled": () => (busy() ? "true" : undefined),
        "aria-description": () => (failed() ? t("player.favoriteUnavailable") : undefined),
        title: () => (failed() ? t("player.favoriteUnavailable") : label),
        disabled: busy,
        onClick: () => {
          if (busy()) return;
          if (props.onToggle !== undefined) props.onToggle(!shown());
          else handle.send.Toggle();
        },
      },
      h.el(
        "svg",
        {
          class: `icon ${styles.icon}`,
          "aria-hidden": "true",
          viewBox: "0 0 24 24",
          fill: () => (shown() ? "currentColor" : "none"),
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
        h.el("path", { d: HEART_PATH }),
      ),
    );
  }),
);
