import type { AnnotationTargetType } from "@sonar/api-client";
import { Effect, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, Show } from "sigil/render";
import { computed, watch } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import { showToast } from "../lib/toast.ts";
import { AccountScope } from "./account-scope.ts";
import { FavoriteButton } from "./favorite-button.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { Annotation } from "./schemas.ts";

const STAR_PATH =
  "M12 2.5 14.9 8.4l6.5.9-4.7 4.6 1.1 6.5L12 17.3 6.2 20.4l1.1-6.5L2.6 9.3l6.5-.9L12 2.5Z";

const styles = {
  root: css.class({ display: "inline-flex", alignItems: "center", gap: "2" }),
  stars: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.5",
    flexShrink: "0",
    "&:hover button:not(:disabled)": { color: { hoverFine: "warning" } },
    "&:hover button:not(:disabled) svg": { fill: { hoverFine: "currentColor" } },
    "&:hover button:hover ~ button": { color: { hoverFine: "fgSubtle" } },
    "&:hover button:hover ~ button svg": { fill: { hoverFine: "none" } },
  }),
  star: css.class({
    display: "inline-grid",
    placeItems: "center",
    width: "24px",
    height: "24px",
    padding: "0",
    borderWidth: "0",
    borderRadius: "xs",
    backgroundColor: "transparent",
    color: "fgSubtle",
    cursor: "pointer",
    transition: "color var(--dur-hover) ease, transform var(--dur-press) var(--ease-out)",
    "& svg": { width: "16px", height: "16px", fill: "none" },
    '&[data-filled="true"]': { color: "warning" },
    '&[data-filled="true"] svg': { fill: "currentColor" },
    "&:active:not(:disabled)": { transform: { motionSafe: "scale(0.92)" } },
    "&:disabled": { opacity: 0.4, cursor: "not-allowed" },
    coarse: { width: "controlSm", height: "controlSm" },
  }),
};

const ratings = [1, 2, 3, 4, 5] as const;

const AnnotationQuery = Query.make({
  name: "sonar/Annotation",
  arg: Schema.Struct({
    userId: Schema.String,
    targetType: Schema.Literals(["track", "album", "artist"]),
    targetId: Schema.String,
  }),
  lookup: ({ targetType, targetId }) =>
    fetchFailure(() => api.library.annotation({ targetType, targetId })).pipe(
      Effect.flatMap(decodeInto(Annotation)),
    ),
  keys: () => [sonarKeys("annotations")],
  staleTime: 0,
});

const Change = Schema.Struct({
  favorite: Schema.optionalKey(Schema.Boolean),
  rating: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});

const AnnotationState = State({
  Idle: { saved: Schema.NullOr(Annotation) },
  Saving: { shown: Annotation, previous: Annotation, change: Change },
});

const AnnotationEvent = Event({
  Changed: { current: Annotation, change: Change },
  Refreshed: {},
  $Saved: { annotation: Annotation },
  $Failed: {},
});

const annotationMachine = Machine.make({
  name: "annotation",
  state: AnnotationState,
  event: AnnotationEvent,
  initial: () => AnnotationState.Idle({ saved: null }),
})
  .on(AnnotationState.Idle, AnnotationEvent.Changed, ({ event }) =>
    AnnotationState.Saving({
      shown: { ...event.current, ...event.change },
      previous: event.current,
      change: event.change,
    }),
  )
  .on(AnnotationState.Idle, AnnotationEvent.Refreshed, () => AnnotationState.Idle({ saved: null }))
  .on(AnnotationState.Saving, AnnotationEvent.$Saved, ({ event }) =>
    AnnotationState.Idle({ saved: event.annotation }),
  )
  .on(AnnotationState.Saving, AnnotationEvent.$Failed, ({ state }) =>
    AnnotationState.Idle({ saved: state.previous }),
  )
  .task(AnnotationState.Saving, ({ state }) =>
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity;
      const { targetType, targetId } = state.shown;
      return yield* fetchFailure(() =>
        api.library.annotate({ targetType, targetId, change: state.change }),
      ).pipe(
        Effect.flatMap(decodeInto(Annotation)),
        Effect.matchEffect({
          onSuccess: (annotation) =>
            reactivity
              .invalidate([sonarKeys("annotations")])
              .pipe(Effect.as(AnnotationEvent.$Saved({ annotation }))),
          onFailure: () =>
            showToast({ message: t("annotation.failed"), tone: "danger" }).pipe(
              Effect.as(AnnotationEvent.$Failed),
            ),
        }),
      );
    }),
  );

interface AnnotationControlsProps {
  readonly targetType: AnnotationTargetType;
  readonly targetId: string;
  readonly withFavorite: boolean;
}

const AccountAnnotationControls = component(
  (props: AnnotationControlsProps & { readonly userId: string }) =>
    Effect.gen(function* () {
      const result = yield* AnnotationQuery.use(() => ({
        userId: props.userId,
        targetType: props.targetType,
        targetId: props.targetId,
      }));
      const handle = yield* useMachine(annotationMachine);

      watch(() => {
        const current = result();
        if (AsyncResult.isSuccess(current) && !current.waiting) handle.send.Refreshed();
      });

      const shown = computed(() => {
        const state = handle.state();
        if (state._tag === "Saving") return state.shown;
        if (state.saved !== null) return state.saved;
        const current = result();
        return AsyncResult.isSuccess(current) ? current.value : null;
      });
      const saving = () => handle.matches("Saving");
      const currentRating = () => shown()?.rating ?? 0;
      const change = (next: typeof Change.Type) => {
        const current = shown();
        if (current !== null) handle.send.Changed({ current, change: next });
      };

      return Show({
        when: () => shown() !== null,
        children: () =>
          h.span(
            { class: `annotation-controls ${styles.root}` },
            props.withFavorite
              ? FavoriteButton({
                  favorite: () => shown()?.favorite === true,
                  saving,
                  onToggle: (favorite) => change({ favorite }),
                })
              : null,
            h.span(
              {
                role: "group",
                class: `annotation-stars ${styles.stars}`,
                "aria-label": t("annotation.rating"),
                "aria-busy": () => (saving() ? "true" : undefined),
              },
              ...ratings.map((value) =>
                h.button(
                  {
                    type: "button",
                    class: styles.star,
                    "aria-label": t("annotation.stars", { rating: value }),
                    "aria-pressed": () => (currentRating() === value ? "true" : "false"),
                    "data-filled": () => (currentRating() >= value ? "true" : "false"),
                    title: t("annotation.stars", { rating: value }),
                    disabled: saving,
                    onClick: () => change({ rating: currentRating() === value ? null : value }),
                  },
                  h.el(
                    "svg",
                    {
                      "aria-hidden": "true",
                      viewBox: "0 0 24 24",
                      stroke: "currentColor",
                      "stroke-width": "1.8",
                      "stroke-linecap": "round",
                      "stroke-linejoin": "round",
                    },
                    h.el("path", { d: STAR_PATH }),
                  ),
                ),
              ),
            ),
          ),
      });
    }),
);

export const AnnotationControls = (props: AnnotationControlsProps) =>
  AccountScope({ children: (userId) => AccountAnnotationControls({ ...props, userId }) });
